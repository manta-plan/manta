# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Apply the values that an instance fixes, and the settings a run gives, to a playbook.

A run gives settings by step id, and they are merged into the `with` of each step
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
from playbook.playbooks.expressions import input_names, is_expression, parse
from playbook.playbooks.issues import (
    PlaybookHasIssuesError,
    PlaybookIssue,
    PlaybookIssueCode,
    SettingPath,
)
from playbook.playbooks.playbook import BlockStep, Playbook, PlaybookStep, Step

Problems = list[tuple[SettingPath, PlaybookIssueCode, str]]
Fixed = Mapping[tuple[str, ...], object]


def apply_settings(
    playbook: Playbook, settings: Mapping[str, object], fixed: Fixed | None = None
) -> Playbook:
    """Return a copy of `playbook` with `fixed` and `settings` merged into the `with` of its steps.

    `fixed` has the values that the instance fixes, by setting path, such as
    `("optimize_config", "solver_options", "threads")`. Each is merged into the `with`
    of every block step whose block has that setting, in `playbook` and in its nested
    playbooks.

    `settings` maps a step id to the settings of that step. For a block step, these are
    merged into its `with`, nested mappings key by key. For a nested playbook step,
    these are the settings of the nested playbook, by its own step ids. A setting cannot
    replace a value that `with` sets, or that `fixed` sets.

    Raises:
        PlaybookHasIssuesError: With one `settings` issue for each entry of `settings`
            that names no step, is not a mapping, replaces a value that `with` or
            `fixed` sets, or contains an expression, and for each value of `fixed` that
            `with` sets.
    """
    applied, issues = _apply(playbook.model_copy(deep=True), settings, dict(fixed or {}), ())
    if issues:
        raise PlaybookHasIssuesError(issues)
    return applied


def _issue(
    step_path: tuple[str, ...], setting_path: SettingPath, code: PlaybookIssueCode, message: str
) -> PlaybookIssue:
    return PlaybookIssue(code=code, message=message, step_path=step_path, setting_path=setting_path)


def _apply(
    playbook: Playbook, settings: Mapping[str, object], fixed: Fixed, path: tuple[str, ...]
) -> tuple[Playbook, list[PlaybookIssue]]:
    ids = [step.id for step in playbook.steps]
    listed = ", ".join(map(repr, ids))
    issues = [
        PlaybookIssue(
            code="settings.unknown_step",
            message=f"there is no step called {key!r}. Use one of {listed}",
            step_path=(*path, key),
        )
        for key in settings
        if key not in ids
    ]
    steps = []
    for step in playbook.steps:
        applied, found = _apply_to_step(step, settings.get(step.id, {}), fixed, (*path, step.id))
        steps.append(applied)
        issues.extend(found)
    return playbook.model_copy(update={"steps": steps}), issues


def _apply_to_step(
    step: Step, entry: object, fixed: Fixed, path: tuple[str, ...]
) -> tuple[Step, list[PlaybookIssue]]:
    if not isinstance(entry, Mapping):
        message = (
            "the settings of a step are a mapping of setting name to value. Write them as a mapping"
        )
        return step, [_issue(path, (), "settings.not_a_mapping", message)]
    match step:
        case BlockStep():
            held = [where for where in fixed if has_setting(step.block, where)]
            written, problems = _fix(step.with_, {where: fixed[where] for where in held})
            merged, found = _merge(written, entry, (), frozenset(held))
            issues = [_issue(path, *problem) for problem in [*problems, *found]]
            return step.model_copy(update={"with_": merged}), issues
        case PlaybookStep():
            nested, issues = _apply(step.playbook, entry, fixed, path)
            return step.model_copy(update={"playbook": nested}), issues


def has_setting(block: BlockSpec, path: tuple[str, ...]) -> bool:
    """Return whether the configuration of `block` describes a setting at `path`."""
    root = block.config_schema
    schema: Mapping = root
    for name in path:
        found = _properties(schema, root).get(name)
        if found is None:
            return False
        schema = found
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


def _fix(written: Mapping[str, object], fixed: Fixed) -> tuple[dict[str, object], Problems]:
    """Return `written` with each value of `fixed` placed at its path, and each conflict."""
    merged = deepcopy(dict(written))
    problems: Problems = []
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
        level[name] = deepcopy(value)
    return merged, problems


def _merge(
    written: Mapping[str, object],
    given: Mapping[str, object],
    where: SettingPath,
    fixed: frozenset[tuple[str, ...]],
) -> tuple[dict[str, object], Problems]:
    merged = dict(written)
    problems: Problems = []
    for key, value in given.items():
        path = (*where, key)
        held = written.get(key)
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
        expressions = [leaf for _, leaf in leaves(held, path) if is_expression(leaf)]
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
        merged[key] = deepcopy(value)
        problems.extend(_expression_problems(value, path))
    return merged, problems


def _follows_inputs(expressions: list[str]) -> str:
    """Return why a run cannot replace a value that contains `expressions`, and what to set."""
    names = sorted(input_names(map(parse, expressions)))
    noun = "inputs" if len(names) > 1 else "input"
    listed = ", ".join(repr(name) for name in names)
    instead = f"Set the {noun} {listed} instead" if names else "Leave it out of the settings"
    return (
        f"the playbook sets this setting through an expression, so a run cannot set it. {instead}"
    )


def leaves(value: object, where: SettingPath) -> Iterator[tuple[SettingPath, object]]:
    """Yield each value in `value` that is not a mapping or a list, with its path below `where`."""
    if isinstance(value, Mapping):
        for key, item in value.items():
            yield from leaves(item, (*where, key))
    elif isinstance(value, list):
        for index, item in enumerate(value):
            yield from leaves(item, (*where, index))
    else:
        yield where, value


def _expression_problems(value: object, where: SettingPath) -> Problems:
    return [
        (
            path,
            "settings.expression_given",
            "the value contains an expression, but a run gives values as written. Write the value",
        )
        for path, leaf in leaves(value, where)
        if is_expression(leaf)
    ]
