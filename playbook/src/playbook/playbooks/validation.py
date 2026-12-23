# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Everything that can be checked about a playbook before running it.

Some checks need no input values, such as two steps with the same id, or an expression
that reads an input that does not exist. The other checks need the input values,
because the input values decide which steps run and with which settings. Every check
reports a list of issues. Each issue has the step and, where it applies, the input or
the setting, so that a user interface can mark the right field.

This also works for a block that cannot be imported here, since its description in a
catalogue includes the rules between its settings. Only what a block checks in the data
itself, once it runs, cannot be reported here.
"""

from collections.abc import Iterator, Mapping, Set
from datetime import datetime

from jsonschema.exceptions import best_match
from pydantic_core import to_jsonable_python

from playbook.blocks import (
    BlockDims,
    BlockSpec,
    EnvironmentSpec,
    RecordContents,
    Selection,
    record_schema,
)
from playbook.blocks.core import Label
from playbook.blocks.record_refs import (
    SHOWN_OPTIONS,
    RecordLabel,
    created_properties,
    referenced_dims,
    some_of,
)
from playbook.blocks.settings_rules import SettingsValidator
from playbook.playbooks.expressions import Ref, expressions_in, refs
from playbook.playbooks.inputs import check_inputs, collect_inputs
from playbook.playbooks.issues import (
    PlaybookHasIssuesError,
    PlaybookIssue,
    PlaybookIssueCode,
    SettingProblem,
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
from playbook.playbooks.syntax import CoordinateItem, DictInput, InputSpec, ListInput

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
    `record` as well, the steps start with the dimensions that the record has data for,
    and not those of `initial_data`. Each selected label, each `coordinate` input, and
    each setting that names part of the record then has to name something the record, or
    an earlier step, provides. `record` needs the coordinates of each dimension that
    `coordinate_dims` returns. `selection` is the selection of the revision
    the playbook will run on, which no step can select another member of.
    """
    return check_playbook(playbook, inputs, record, selection)[1]


def check_playbook(
    playbook: Playbook,
    inputs: dict | None = None,
    record: RecordContents | None = None,
    selection: Selection | None = None,
) -> tuple[PlannedGroup | None, list[PlaybookIssue]]:
    """Return the steps that `playbook` runs, and every issue (see `find_playbook_issues`).

    The steps are None without `inputs`, or if a check that needs no input values fails.
    """
    circular = _circular_nesting_issues(playbook, frozenset())
    if circular:
        return None, circular
    issues = _static_issues(playbook, ())
    if inputs is None or any(issue.kind in _BLOCKING for issue in issues):
        return None, issues
    planned, found = plan_with_issues(playbook, inputs)
    issues.extend(found)
    blocks = [step for step in walk_planned(planned) if isinstance(step, PlannedBlock)]
    records = {} if record is None else _records_by_path(planned, record)
    selection = selection or {}
    return planned, [
        *issues,
        *([] if record is None else _label_issues(playbook, inputs, planned, record)),
        *_select_issues(planned, selection),
        *_dims_issues(planned, selection, None if record is None else record.dims.keys())[1],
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


def coordinate_dims(playbook: Playbook) -> frozenset[str]:
    """Return the dimensions whose coordinates `find_playbook_issues` compares with `record`.

    Those are the dimensions that a `select`, a `coordinate` input, or a setting names, in
    `playbook` and every playbook nested in it. Pass them to `record_contents`.
    """
    specs = collect_inputs(playbook)[0]
    dims = {dim for spec in specs.values() for dim in _input_dims(spec)}
    for step in playbook.steps:
        dims |= step.select.keys()
        if isinstance(step, PlaybookStep):
            dims |= coordinate_dims(step.playbook)
        else:
            dims |= referenced_dims(step.block.config_schema, "coordinate")
    return frozenset(dims)


def _input_dims(spec: InputSpec) -> Iterator[str]:
    match spec:
        case CoordinateItem():
            yield spec.dim
        case ListInput(items=CoordinateItem() as item):
            yield item.dim
        case DictInput():
            for entry in spec.properties.values():
                yield from _input_dims(entry)


def _input_labels(
    spec: InputSpec, path: tuple[str, ...], value: object
) -> Iterator[tuple[tuple[str, ...], str, Label]]:
    """Yield the path, the dimension, and the label of each coordinate in an input value."""
    match spec:
        case _ if value is None:
            return
        case CoordinateItem():
            yield path, spec.dim, value
        case ListInput(items=CoordinateItem() as item):
            for index, label in enumerate(value):
                yield (*path, str(index)), item.dim, label
        case DictInput():
            for name, entry in spec.properties.items():
                yield from _input_labels(entry, (*path, name), value[name])


def _label_issues(
    playbook: Playbook, inputs: dict, planned: PlannedGroup, record: RecordContents
) -> list[PlaybookIssue]:
    """Return an issue for each label of an input or a `select` that `record` does not have.

    A label that an input of `playbook` gives is an issue of that input alone, not of each
    step that selects it. A dimension without data in `record`, or that an earlier step
    removes, has no labels to compare with, so `_dims_issues` reports it instead.
    """
    specs = collect_inputs(playbook)[0]
    checked = check_inputs(specs, inputs)
    issues = []
    reported = set()
    for name in specs.keys() - checked.unresolved:
        for path, dim, label in _input_labels(specs[name], (name,), checked.values[name]):
            problem = _label_problem(dim, label, record)
            if problem is not None:
                reported.add((dim, label))
                code, message = problem
                issues.append(PlaybookIssue(code=code, message=message, input_path=path))
    for step in walk_planned(planned):
        for dim, label in step.select.items():
            problem = _label_problem(dim, label, record)
            if problem is not None and (dim, label) not in reported:
                code, message = problem
                issues.append(PlaybookIssue(code=code, message=message, step_path=step.path))
        if isinstance(step, PlannedBlock):
            for dim in step.block.dims.removes:
                record = record.without_dim(dim)
    return issues


_LABEL_KINDS = {
    "bigint": "whole numbers, such as 2030 without quotes",
    "double": "numbers, such as 0.5 without quotes",
    "timestamp": "dates written as text, such as '2030-01-31T18:00:00'",
    "varchar": "text",
    "enum": "text",
}
"""What the labels of a dimension of each type are, for a message."""


def _label_problem(
    dim: str, label: Label, record: RecordContents
) -> tuple[PlaybookIssueCode, str] | None:
    """Return why `label` names nothing on `dim` of `record`, if it does not."""
    if dim not in record.dims:
        return None
    multi = record.multi_dimension_problem(dim)
    if multi is not None:
        return "dims.multi_dimension", multi
    dtype = record.dims[dim]
    comparable = _comparable(label, dtype)
    if comparable is None:
        return (
            "dims.member_type",
            f"names {label!r} of {dim!r}, but the labels of {dim!r} are {_LABEL_KINDS[dtype]}",
        )
    labels = record.coordinates[dim]
    if comparable in labels:
        return None
    return (
        "dims.member_missing",
        f"names {label!r}, which {dim!r} does not have in the data. "
        f"Choose from {some_of(sorted(labels))}",
    )


def _comparable(label: Label, dtype: str) -> RecordLabel | None:
    """Return `label` as `RecordContents` has the labels of `dtype`, or None if it is not one."""
    if dtype in ("bigint", "double"):
        return label if isinstance(label, int) else None
    if not isinstance(label, str):
        return None
    if dtype != "timestamp":
        return label
    try:
        return datetime.fromisoformat(label).isoformat()
    except ValueError:
        return None


def _dims_issues(
    group: PlannedGroup, outer: Selection, held: Set[str] | None = None
) -> tuple[BlockDims, list[PlaybookIssue]]:
    """Return the effect of `group` on the dimensions, and an issue for each step that lacks one.

    `group` starts with the dimensions `held`, or with those its `initial_data` states if
    `held` is None because the data is not known.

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
    starting = group.initial_dims if held is None else frozenset(held)
    initial = starting - group.select.keys() - outer.keys()
    dims = initial
    removed: frozenset[str] = frozenset()
    removed_by: dict[str, tuple[str, ...]] = {}
    issues = []
    for step in group.steps:
        selected = step.select.keys() & dims
        received = dims - selected
        if isinstance(step, PlannedBlock):
            effect = step.block.dims
        else:
            nested_held = None if held is None else received
            effect, inner = _dims_issues(step, {**outer, **step.select}, nested_held)
            issues.extend(inner)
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


_REQUIRED = "this setting is required. Give it a value"


def _unknown_setting(name: object) -> str:
    return f"there is no setting called {name!r}. Check its spelling, or remove it"


def _block_settings_problems(
    block: BlockSpec, values: dict, record: RecordContents | None
) -> list[SettingProblem]:
    """Return each place where `values` do not fit what `block` accepts, and the reason.

    The JSON schema of the settings also has the rules between them (see
    `playbook.blocks.settings_rules`), so a block that cannot be imported here gets the
    same check. The values are checked as the JSON they are written as, so a tuple, a date,
    or a settings object fits where its JSON does. A value that JSON cannot hold is checked
    as its text. A setting naming part of `record` has to name something in it.
    """
    schema = block.config_schema
    return _settings_schema_problems(
        schema if record is None else record_schema(schema, record),
        to_jsonable_python(values, serialize_unknown=True),
    )


def _settings_schema_problems(schema: dict, values: dict) -> list[SettingProblem]:
    if not schema:
        return []
    problems: list[SettingProblem] = []
    for error in SettingsValidator(schema).iter_errors(values):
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
        elif error.validator == "enum" and len(error.validator_value) > SHOWN_OPTIONS:
            message = f"{error.instance!r} is not one of {some_of(error.validator_value)}"
            problems.append((where, "settings.invalid", message))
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
