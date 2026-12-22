# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Everything that can be checked about a playbook before running it.

Some checks need no input values, such as two steps with the same id, or an expression
that reads an input that does not exist. The other checks need the input values,
because the input values decide which steps run and with which settings. Every check
reports a list of issues. Each issue has the step and, where it applies, the input or
the setting, so that a user interface can mark the right field.

Most of this works for a block that cannot be imported here, since its description in
a catalogue says enough. What cannot travel is a rule a block expresses in code, such
as "exactly one of these two settings": where the block cannot be imported, that is
only enforced once the block runs.
"""

from collections.abc import Iterator, Mapping

from jsonschema import Draft202012Validator
from jsonschema.exceptions import ValidationError as SchemaError
from jsonschema.exceptions import best_match
from jsonschema.protocols import Validator
from jsonschema.validators import extend
from pydantic import ValidationError

from playbook.blocks import (
    BlockDims,
    BlockSpec,
    ConfigSchema,
    EnvironmentSpec,
    RecordContents,
    Selection,
    record_schema,
)
from playbook.blocks.record_refs import created_properties
from playbook.playbooks.expressions import Ref, expressions_in, refs
from playbook.playbooks.inputs import collect_inputs
from playbook.playbooks.issues import (
    PlaybookHasIssuesError,
    PlaybookIssue,
    PlaybookIssueCode,
    SettingPath,
)
from playbook.playbooks.planner import (
    PlannedBlock,
    PlannedGroup,
    plan,
    plan_with_issues,
    step_expressions,
    walk_planned,
)
from playbook.playbooks.playbook import Playbook, PlaybookStep
from playbook.playbooks.syntax import CoordinateItem, DictInput, InputSpec

_BLOCKING = frozenset({"structure", "reference"})


def find_playbook_issues(
    playbook: Playbook,
    inputs: dict | None = None,
    record: RecordContents | None = None,
    selection: Selection | None = None,
) -> list[PlaybookIssue]:
    """Every problem with `playbook`, returned rather than raised.

    Without `inputs`, only the checks that need no input values run. With `inputs`,
    the input values are checked, and then the selections, the dimensions, and the
    settings of every step that runs with them. An input value with an issue is replaced
    by its default, and a step that needs an input with an issue and no default is left
    out (see `plan_with_issues`), so that one wrong input hides no other issue. With
    `record` as well, settings that name part of the record have to name something the
    record, or an earlier step, provides. `selection` is the selection of the revision
    the playbook will run on, which no step can select another member of.
    """
    circular = _circular_nesting_issues(playbook, frozenset())
    if circular:
        return circular
    issues = _static_issues(playbook, ())
    if inputs is None or any(issue.kind in _BLOCKING for issue in issues):
        return issues
    planned, found = plan_with_issues(playbook, inputs)
    issues.extend(found)
    blocks = [step for step in walk_planned(planned) if isinstance(step, PlannedBlock)]
    records = {} if record is None else _records_by_path(planned, record)
    selection = selection or {}
    return [
        *issues,
        *_select_issues(planned, selection),
        *_dims_issues(planned, selection)[1],
        *_config_issues(blocks, records),
        *_environment_issues(blocks),
    ]


def raise_for_playbook_issues(
    playbook: Playbook,
    inputs: dict | None = None,
    record: RecordContents | None = None,
    selection: Selection | None = None,
) -> None:
    """Raise `PlaybookHasIssuesError` if `find_playbook_issues` finds anything."""
    issues = find_playbook_issues(playbook, inputs, record, selection)
    if issues:
        raise PlaybookHasIssuesError(issues)


def records_by_step(
    playbook: Playbook, inputs: dict, record: RecordContents
) -> dict[tuple[str, ...], RecordContents]:
    """Get the record contents each step that runs will see with the given input values.

    A step sees the input record plus the properties added by earlier steps that run
    (e.g., a time aggregation created by a time partition step), less the coordinates and
    properties of each dimension that an earlier step removes.

    Args:
        playbook (Playbook): playbook whose steps to walk, nested playbooks included.
        inputs (dict): input values, which set the steps that run and the properties they add.
        record (RecordContents): names in the input record.

    Returns:
        dict[tuple[str, ...], RecordContents]:
            record contents per step path, for every step that runs with `inputs`.

    Raises:
        PlaybookHasIssuesError: If the playbook cannot be planned with `inputs`.
    """
    return _records_by_path(plan(playbook, inputs), record)


def _records_by_path(
    group: PlannedGroup, record: RecordContents
) -> dict[tuple[str, ...], RecordContents]:
    records = {}
    selected: dict[tuple[str, ...], frozenset[str]] = {}
    for step in walk_planned(group):
        if step is group:
            continue
        selected[step.path] = selected.get(step.path[:-1], frozenset()) | step.select.keys()
        received = record
        for dim in selected[step.path]:
            received = received.without_dim(dim)
        records[step.path] = received
        if isinstance(step, PlannedBlock):
            for dim in step.block.dims.removes:
                record = record.without_dim(dim)
            for dim, name in created_properties(step.block.config_schema, step.settings):
                record = record.with_property(dim, name)
    return records


def _static_issues(playbook: Playbook, prefix: tuple[str, ...]) -> list[PlaybookIssue]:
    """Return the issues of a playbook that hold for any input values, nested playbooks included."""
    specs, issues = collect_inputs(playbook)
    issues = [
        issue.model_copy(update={"step_path": (*prefix, *issue.step_path)}) for issue in issues
    ]
    issues.extend(_id_issues(playbook, prefix))
    issues.extend(_reference_issues(playbook, specs, prefix))
    issues.extend(_coordinate_dim_issues(playbook, specs, prefix))
    for step in playbook.steps:
        if isinstance(step, PlaybookStep):
            issues.extend(_static_issues(step.playbook, (*prefix, step.id)))
    return issues


def _id_issues(playbook: Playbook, prefix: tuple[str, ...]) -> list[PlaybookIssue]:
    """Return an issue for each step whose id an earlier step of the playbook has."""
    seen: set[str] = set()
    issues = []
    for step in playbook.steps:
        if step.id in seen:
            message = f"an earlier step has the id {step.id!r} too. Give each step its own id"
            issues.append(
                PlaybookIssue(
                    code="structure.duplicate_step_id",
                    message=message,
                    step_path=(*prefix, step.id),
                )
            )
        seen.add(step.id)
    return issues


def _circular_nesting_issues(
    playbook: Playbook, further_out: frozenset[int]
) -> list[PlaybookIssue]:
    """A playbook cannot contain itself, however deeply nested."""
    issues = []
    chain = further_out | {id(playbook)}
    for step in playbook.steps:
        if not isinstance(step, PlaybookStep):
            continue
        if id(step.playbook) in chain:
            message = (
                f"nests playbook {step.playbook.name!r}, which this step is already inside, "
                f"so running it would never finish. Nest a playbook that does not contain this "
                f"step, or remove the step"
            )
            issue = PlaybookIssue(
                code="structure.circular_nesting", message=message, step_path=(step.id,)
            )
            issues.append(issue)
            continue
        inner = _circular_nesting_issues(step.playbook, chain)
        issues.extend(
            issue.model_copy(update={"step_path": (step.id, *issue.step_path)}) for issue in inner
        )
    return issues


def _spec_at(path: tuple[str, ...], specs: Mapping[str, InputSpec]) -> InputSpec | None:
    """The input at `path`: a top-level input, or one entry of a `dict` input."""
    name, *rest = path
    spec = specs.get(name)
    if not rest:
        return spec
    if isinstance(spec, DictInput) and len(rest) == 1:
        return spec.properties.get(rest[0])
    return None


def _reference_problem(
    ref: Ref, specs: Mapping[str, InputSpec]
) -> tuple[PlaybookIssueCode, str] | None:
    if not ref.path:
        return (
            "reference.whole_inputs",
            f"reads {ref} as a whole. Read one input, such as {ref}.name",
        )
    name = ref.path[0]
    if name not in specs:
        instead = f"Read one of {', '.join(map(repr, specs))}"
        if not specs:
            instead = f"The playbook declares no inputs, so declare {name!r} under `inputs`"
        return "reference.unknown_input", f"reads {ref}, but there is no input {name!r}. {instead}"
    if _spec_at(ref.path, specs) is not None:
        return None
    spec = specs[name]
    instead = f"It has no entries, so read inputs.{name}"
    if isinstance(spec, DictInput):
        instead = f"Read one of {', '.join(f'inputs.{name}.{entry}' for entry in spec.properties)}"
    return "reference.unknown_entry", f"reads {ref}, which input {name!r} does not have. {instead}"


def _reference_issues(
    playbook: Playbook, specs: Mapping[str, InputSpec], prefix: tuple[str, ...]
) -> list[PlaybookIssue]:
    """Return an issue for each expression that reads an input that does not exist."""
    issues = []
    for step in playbook.steps:
        path = (*prefix, step.id)
        nodes = step_expressions(step)
        for ref in sorted({ref for node in nodes for ref in refs(node)}, key=str):
            problem = _reference_problem(ref, specs)
            if problem is not None:
                code, message = problem
                issues.append(PlaybookIssue(code=code, message=message, step_path=path))
        if isinstance(step, PlaybookStep):
            accepted = collect_inputs(step.playbook)[0]
            issues.extend(
                PlaybookIssue(
                    code="reference.nested_input_unknown",
                    message=f"playbook {step.playbook.name!r} has no input {name!r}. "
                    f"Remove it from `with`",
                    step_path=path,
                    input_path=(name,),
                )
                for name in step.with_
                if name not in accepted
            )
    return issues


def _coordinate(path: tuple[str, ...], specs: Mapping[str, InputSpec]) -> CoordinateItem | None:
    spec = _spec_at(path, specs)
    return spec if isinstance(spec, CoordinateItem) else None


def _coordinate_dim_issues(
    playbook: Playbook, specs: Mapping[str, InputSpec], prefix: tuple[str, ...]
) -> list[PlaybookIssue]:
    """Return an issue for each select that reads a `coordinate` input of another dimension."""
    issues = []
    for step in playbook.steps:
        for dim, member in step.select.items():
            read = sorted(
                {ref.path for node in expressions_in(member) for ref in refs(node) if ref.path}
            )
            for path in read:
                spec = _coordinate(path, specs)
                if spec is None or spec.dim == dim:
                    continue
                message = (
                    f"selects inputs.{'.'.join(path)} of {dim!r}, but input {path[-1]!r} is a "
                    f"member of {spec.dim!r}: give it `dim: {dim}`"
                )
                issues.append(
                    PlaybookIssue(
                        code="dims.coordinate_dim_mismatch",
                        message=message,
                        step_path=(*prefix, step.id),
                        input_path=path,
                    )
                )
    return issues


def _dims_issues(group: PlannedGroup, outer: Selection) -> tuple[BlockDims, list[PlaybookIssue]]:
    """Return the effect of `group` on the dimensions, and an issue for each step that lacks one.

    `outer` is the selection the data `group` runs on is already cut to, whose
    dimensions `group` starts without. A step may select a dimension of `outer` again,
    as `RevisionRef.select` allows at run time; `_select_issues` reports one that
    selects another member.

    A step's `select` needs each dimension it names, and removes it from what the step
    receives: its block, or every step of its nested playbook, runs without it. The
    dimension is back once the step ends. A block requires its `requires` in what it
    receives, and refuses its `excludes` there. The outer playbook treats a nested
    playbook as one step, which requires the dimensions that its `initial_data` states.
    The steps of the nested playbook are checked against those dimensions. The nested
    step removes each dimension that one of its steps removes and no later step adds
    back, including dimensions that its `initial_data` does not state.
    """
    initial = group.initial_dims - group.select.keys() - outer.keys()
    dims = initial
    removed: frozenset[str] = frozenset()
    removed_by: dict[str, tuple[str, ...]] = {}
    issues = []
    for step in group.steps:
        if isinstance(step, PlannedBlock):
            effect = step.block.dims
        else:
            effect, inner = _dims_issues(step, {**outer, **step.select})
            issues.extend(inner)
        selected = step.select.keys() & dims
        received = dims - selected
        problems: list[tuple[PlaybookIssueCode, str]] = []
        for dim in sorted(((step.select.keys() - outer.keys()) | effect.requires) - dims):
            listed = ", ".join(map(repr, sorted(dims)))
            held = f"The data has {listed}" if dims else "The data has no dimension"
            message = (
                f"needs the {dim!r} dimension, which the data does not have at this point. {held}"
            )
            if dim in removed_by:
                message += f", because step {'/'.join(removed_by[dim])!r} removed {dim!r}"
            problems.append(("dims.dim_missing", message))
        problems.extend(
            (
                "dims.dim_selected_away",
                f"needs the {dim!r} dimension, which its own select removes. "
                f"Leave {dim!r} out of the select of this step",
            )
            for dim in sorted(effect.requires & selected)
        )
        problems.extend(
            (
                "dims.dim_excluded",
                f"cannot run on data with the {dim!r} dimension. "
                f"Select one member of {dim!r} on this step",
            )
            for dim in sorted(effect.excludes & received)
        )
        issues.extend(
            PlaybookIssue(code=code, message=message, step_path=step.path)
            for code, message in problems
        )
        for dim in effect.removes & received:
            removed_by[dim] = step.path
        dims = effect.apply(received) | selected
        removed = (removed | effect.removes) - effect.adds
    return BlockDims(requires=initial, adds=dims - initial, removes=removed), issues


def _select_issues(group: PlannedGroup, outer: Selection) -> list[PlaybookIssue]:
    """Return an issue for each step that selects another member than `outer` or a step around it.

    `outer` starts as the selection of the revision the playbook runs on. A block that
    is not selectable runs inside no selection at all.
    """
    issues = []
    for step in group.steps:
        for dim, member in step.select.items():
            if outer.get(dim, member) != member:
                message = (
                    f"selects {member!r} of {dim!r}, but it runs inside a selection of "
                    f"{outer[dim]!r}. Select {outer[dim]!r}, or leave {dim!r} out"
                )
                issue = PlaybookIssue(
                    code="dims.member_conflict", message=message, step_path=step.path
                )
                issues.append(issue)
        within = {**outer, **step.select}
        if isinstance(step, PlannedGroup):
            issues.extend(_select_issues(step, within))
        elif within and not step.block.dims.selectable:
            listed = ", ".join(map(repr, sorted(within)))
            message = (
                f"writes dimensions or properties, so it cannot run inside a selection of "
                f"{listed}. Run it on a step without a select"
            )
            issue = PlaybookIssue(code="dims.not_selectable", message=message, step_path=step.path)
            issues.append(issue)
    return issues


def _config_issues(
    blocks: list[PlannedBlock], records: Mapping[tuple[str, ...], RecordContents]
) -> list[PlaybookIssue]:
    """Return an issue for each setting that does not fit what its block accepts."""
    return [
        PlaybookIssue(code=code, message=message, step_path=step.path, setting_path=where)
        for step in blocks
        for where, code, message in _block_settings_problems(
            step.block, step.settings, records.get(step.path)
        )
    ]


SettingProblem = tuple[SettingPath, PlaybookIssueCode, str]
_REQUIRED = "this setting is required. Give it a value"


def _unknown_setting(name: object) -> str:
    return f"there is no setting called {name!r}. Check its spelling, or remove it"


def _block_settings_problems(
    block: BlockSpec, values: dict, record: RecordContents | None
) -> list[SettingProblem]:
    """Return each place where `values` do not fit what `block` accepts, and the reason.

    Where the block can be imported, its own settings model does the checking and
    catches everything. Where it cannot - because it belongs to another environment -
    the description of its settings is used instead, which catches wrong types,
    missing and unknown settings, but not rules the block expresses in code. Either
    way, a setting naming part of `record` has to name something in it.
    """
    model = block.config_model()
    if model is not None:
        return _settings_model_problems(model, values, record)
    schema = block.config_schema
    return _settings_schema_problems(
        schema if record is None else record_schema(schema, record), values
    )


def _settings_model_problems(
    model: type[ConfigSchema], values: dict, record: RecordContents | None
) -> list[SettingProblem]:
    try:
        model.model_validate(values, context=None if record is None else {"record": record})
    except ValidationError as exc:
        problems = []
        for error in exc.errors():
            where = tuple(error["loc"])
            if error["type"] == "missing":
                problems.append((where, "settings.required", _REQUIRED))
            elif error["type"] == "extra_forbidden":
                problems.append((where, "settings.unknown_key", _unknown_setting(where[-1])))
            else:
                problems.append((where, "settings.invalid", error["msg"]))
        return problems
    return []


def _described_all_of(
    validator: Validator, all_of: list[dict], instance: object, schema: dict
) -> Iterator[SchemaError]:
    """Yield the errors from `allOf`, but only one for each rule that has a `description`.

    The description is then the message of that error."""
    for index, rule in enumerate(all_of):
        errors = validator.descend(instance, rule, schema_path=index)
        if "description" not in rule:
            yield from errors
            continue
        error = next(errors, None)
        if error is not None:
            error.message = rule["description"]
            error.validator = "allOf"
            error.context = []
            yield error


_SettingsValidator = extend(Draft202012Validator, {"allOf": _described_all_of})


def _settings_schema_problems(schema: dict, values: dict) -> list[SettingProblem]:
    if not schema:
        return []
    problems: list[SettingProblem] = []
    for error in _SettingsValidator(schema).iter_errors(values):
        error = best_match([error])
        where = tuple(error.absolute_path)
        if error.validator == "required":
            problems.extend(
                ((*where, name), "settings.required", _REQUIRED)
                for name in error.validator_value
                if name not in error.instance
            )
        elif error.validator == "additionalProperties" and error.validator_value is False:
            accepted = error.schema.get("properties", {})
            problems.extend(
                ((*where, name), "settings.unknown_key", _unknown_setting(name))
                for name in error.instance
                if name not in accepted
            )
        else:
            problems.append((where, "settings.invalid", error.message))
    return list(dict.fromkeys(problems))


def _environment_issues(blocks: list[PlannedBlock]) -> list[PlaybookIssue]:
    """Return an issue for each block that describes an environment unlike an earlier block."""
    issues = []
    first_described: dict[str, EnvironmentSpec] = {}
    for step in blocks:
        environment = step.block.environment()
        described = first_described.setdefault(environment.name, environment)
        if described != environment:
            message = (
                f"describes environment {environment.name!r} unlike an earlier step. "
                f"Give both blocks the same description of {environment.name!r}"
            )
            issue = PlaybookIssue(code="environment.conflict", message=message, step_path=step.path)
            issues.append(issue)
    return issues
