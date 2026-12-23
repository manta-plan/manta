# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Apply the values that an instance fixes, and the settings a run gives, to a playbook.

A run gives settings by step path, and they are merged into the `with` of each step
before the playbook is checked and run. A run can give a setting that `with` does not
set, but cannot replace a value that `with` sets. A value that `with` sets through an
expression follows an input, so a run sets that input instead.

An instance fixes some settings of every run, such as the solver threads under a CPU
limit. Their values are merged into the `with` of each block step that has the setting,
before the settings of the run, and neither a run nor a playbook can set them.
"""

from collections.abc import Iterator, Mapping
from copy import deepcopy

from playbook.blocks import BlockSpec
from playbook.playbooks.expressions import Node, expressions_in, input_names, is_expression
from playbook.playbooks.issues import PlaybookIssue, SettingPath, SettingProblem
from playbook.playbooks.playbook import BlockStep, Playbook, PlaybookStep, Step

Fixed = Mapping[tuple[str, ...], object]


def apply_settings(
    playbook: Playbook, settings: Mapping[str, Mapping[str, object]], fixed: Fixed | None = None
) -> tuple[Playbook, list[PlaybookIssue]]:
    """Return a copy of `playbook` with `fixed` and `settings` merged into the `with` of its steps.

    `fixed` has the values that the instance fixes, by setting path, such as
    `("optimize_config", "solver_options", "threads")`. Each is merged into the `with`
    of every block step whose block has that setting, in `playbook` and in its nested
    playbooks.

    `settings` maps the path of a block step to the settings of that step, which are
    merged into its `with`, nested mappings key by key. A path has the id of the step
    after the ids of the nested playbook steps that contain it, joined with `/`.

    Also return one `settings` issue for each value that is left out of the copy: an entry
    of `settings` that names no block step, replaces a value that `with` or `fixed` sets,
    or contains an expression, and a value of `fixed` that `with` sets.
    """
    applied, issues = _apply(playbook, settings, fixed or {}, ())
    paths = _block_step_paths(playbook)
    listed = ", ".join(map(repr, paths))
    unknown = [
        PlaybookIssue(
            code="settings.unknown_step",
            message=f"there is no block step with the path {path!r}. Use one of {listed}",
            step_path=tuple(path.split("/")),
        )
        for path in settings
        if path not in paths
    ]
    return applied, [*unknown, *issues]


def _block_step_paths(playbook: Playbook, outer: tuple[str, ...] = ()) -> list[str]:
    paths = []
    for step in playbook.steps:
        match step:
            case BlockStep():
                paths.append("/".join((*outer, step.id)))
            case PlaybookStep():
                paths.extend(_block_step_paths(step.playbook, (*outer, step.id)))
    return paths


def _apply(
    playbook: Playbook,
    settings: Mapping[str, Mapping[str, object]],
    fixed: Fixed,
    outer: tuple[str, ...],
) -> tuple[Playbook, list[PlaybookIssue]]:
    steps: list[Step] = []
    issues: list[PlaybookIssue] = []
    for step in playbook.steps:
        path = (*outer, step.id)
        match step:
            case BlockStep():
                held = {where: fixed[where] for where in fixed if _has_setting(step.block, where)}
                written, conflicts = _fix(step.with_, held)
                given = settings.get("/".join(path), {})
                merged, refused = _merge(written, given, (), frozenset(held))
                steps.append(step.model_copy(update={"with_": merged}))
                issues.extend(
                    PlaybookIssue(code=code, message=message, step_path=path, setting_path=where)
                    for where, code, message in [*conflicts, *refused]
                )
            case PlaybookStep():
                nested, found = _apply(step.playbook, settings, fixed, path)
                steps.append(step.model_copy(update={"playbook": nested}))
                issues.extend(found)
    return playbook.model_copy(update={"steps": steps}), issues


def _has_setting(block: BlockSpec, path: tuple[str, ...]) -> bool:
    """Return whether the configuration of `block` describes a setting at `path`."""
    root = block.config_schema
    schema: Mapping | None = root
    for name in path:
        schema = _properties(schema, root).get(name)
        if schema is None:
            return False
    return True


def _properties(schema: Mapping, root: Mapping) -> dict[str, Mapping]:
    """Return the settings that `schema` describes, through `$ref` and each `anyOf` branch."""
    ref = schema.get("$ref")
    if ref is not None:
        return _properties(root["$defs"][ref.removeprefix("#/$defs/")], root)
    properties = dict(schema.get("properties", {}))
    for branch in schema.get("anyOf", []):
        properties.update(_properties(branch, root))
    return properties


def _fix(
    written: Mapping[str, object], fixed: Fixed
) -> tuple[dict[str, object], list[SettingProblem]]:
    """Return `written` with each value of `fixed` placed at its path, and each conflict."""
    merged = deepcopy(dict(written))
    problems: list[SettingProblem] = []
    for where, value in fixed.items():
        *outer, name = where
        level: object = merged
        for key in outer:
            if not isinstance(level, dict):
                break
            level = level.setdefault(key, {})
        if not isinstance(level, dict) or name in level:
            message = (
                "the instance fixes this setting for every run, so a playbook cannot set it. "
                "Remove it from the `with` of the step"
            )
            problems.append((where, "settings.instance_conflict", message))
            continue
        level[name] = value
    return merged, problems


def _merge(
    written: Mapping[str, object],
    given: Mapping[str, object],
    where: SettingPath,
    fixed: frozenset[tuple[str, ...]],
) -> tuple[dict[str, object], list[SettingProblem]]:
    merged = dict(written)
    problems: list[SettingProblem] = []
    for key, value in given.items():
        path = (*where, key)
        held = written.get(key, {})
        if isinstance(held, Mapping) and isinstance(value, Mapping):
            merged[key], inner = _merge(held, value, path, fixed)
            problems.extend(inner)
            continue
        if any(each[: len(path)] == path for each in fixed):
            message = (
                "the instance fixes this setting for every run, so a run cannot set it. "
                "Leave it out of the settings"
            )
            problems.append((path, "settings.fixed_by_instance", message))
            continue
        expressions = expressions_in(held)
        if expressions:
            problems.append((path, "settings.set_by_expression", _follows_inputs(expressions)))
            continue
        if key in written:
            message = (
                "the playbook sets this setting, so a run cannot change it. "
                "Leave it out of the settings"
            )
            problems.append((path, "settings.written_out", message))
            continue
        given_expressions = _expression_problems(value, path)
        problems.extend(given_expressions)
        if not given_expressions:
            merged[key] = deepcopy(value)
    return merged, problems


def _follows_inputs(expressions: list[Node]) -> str:
    """Return why a run cannot replace a value that contains `expressions`, and what to set."""
    names = sorted(input_names(expressions))
    noun = "inputs" if len(names) > 1 else "input"
    listed = ", ".join(repr(name) for name in names)
    instead = f"Set the {noun} {listed} instead" if names else "Leave it out of the settings"
    return (
        f"the playbook sets this setting through an expression, so a run cannot set it. {instead}"
    )


def expression_leaves(value: object, where: SettingPath) -> Iterator[tuple[SettingPath, object]]:
    """Yield each text in `value` that contains an expression, with its path below `where`."""
    if isinstance(value, Mapping):
        for key, item in value.items():
            yield from expression_leaves(item, (*where, key))
    elif isinstance(value, list):
        for index, item in enumerate(value):
            yield from expression_leaves(item, (*where, index))
    elif is_expression(value):
        yield where, value


def _expression_problems(value: object, where: SettingPath) -> list[SettingProblem]:
    return [
        (
            path,
            "settings.expression_given",
            "the value contains an expression, but a run gives values as written. Write the value",
        )
        for path, _ in expression_leaves(value, where)
    ]
