# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Check the values a run gives for the inputs of a playbook, and fill in the defaults."""

import math
from collections.abc import Mapping

from playbook.playbooks.issues import PlaybookHasIssuesError, PlaybookIssue
from playbook.playbooks.playbook import Playbook, PlaybookStep
from playbook.playbooks.syntax import ChoiceInput, CoordinateInput, DictInput, InputSpec

_TYPES: dict[str, type | tuple[type, ...]] = {
    "string": str,
    "number": (int, float),
    "boolean": bool,
    "coordinate": (str, int),
    "list": list,
    "dict": Mapping,
}


def _issue(path: tuple[str, ...], message: str) -> PlaybookIssue:
    return PlaybookIssue(kind="inputs", message=message, input_path=path)


def _problem(spec: InputSpec, value: object) -> str | None:
    if value is None:
        return _null_problem(spec)
    if isinstance(spec, ChoiceInput):
        listed = value in spec.options and not isinstance(value, bool)
        return None if listed else f"{value!r} is not one of {spec.options}"
    wrong_bool = isinstance(value, bool) and spec.type in ("number", "coordinate")
    nan = isinstance(value, float) and math.isnan(value)
    if wrong_bool or nan or not isinstance(value, _TYPES[spec.type]):
        return f"{value!r} is not a {spec.type}"
    return None


def _null_problem(spec: InputSpec) -> str | None:
    if spec.required:
        return "is required and has no value. Give it a value that is not null"
    if spec.default is not None:
        return (
            f"cannot be null. Give it a value, or leave it out to use the default {spec.default!r}"
        )
    return None


def _resolve(
    spec: InputSpec, path: tuple[str, ...], value: object, issues: list[PlaybookIssue]
) -> object:
    """Return `value` as `spec` passes it on: a `coordinate` as text, a `dict` entry by entry."""
    if isinstance(spec, DictInput) and isinstance(value, Mapping):
        return _resolve_each(spec.properties, path, value, issues)
    problem = _problem(spec, value)
    if problem is not None:
        issues.append(_issue(path, problem))
    return str(value) if isinstance(spec, CoordinateInput) and value is not None else value


def _resolve_each(
    specs: Mapping[str, InputSpec],
    path: tuple[str, ...],
    given: Mapping[str, object],
    issues: list[PlaybookIssue],
) -> dict:
    issues.extend(_issue((*path, name), "is not an input") for name in given if name not in specs)
    return {
        name: _resolve(spec, (*path, name), given.get(name, spec.default), issues)
        for name, spec in specs.items()
    }


def resolve_inputs(specs: Mapping[str, InputSpec], given: Mapping[str, object]) -> dict:
    """Return the value of each declared input: the given value, or the default.

    A required input needs a value that is not null. An optional input with a default
    takes the default when the run leaves it out, and cannot be null. An optional input
    without a default is null when the run leaves it out. Each entry of a `dict` input
    follows the same rules.

    Raises:
        PlaybookHasIssuesError: With one `inputs` issue for each value that does not fit.
    """
    issues: list[PlaybookIssue] = []
    resolved = _resolve_each(specs, (), given, issues)
    if issues:
        raise PlaybookHasIssuesError(issues)
    return resolved


def collect_inputs(playbook: Playbook) -> tuple[dict[str, InputSpec], list[PlaybookIssue]]:
    """Return the inputs of `playbook`, and an issue for each inherited input whose name is taken.

    The issues cover `playbook` alone. A clash inside a nested playbook is an issue of
    that nested playbook.
    """
    collected = dict(playbook.inputs)
    issues = []
    for step in playbook.steps:
        if not (isinstance(step, PlaybookStep) and step.inherit):
            continue
        for name, spec in collect_inputs(step.playbook)[0].items():
            if name in step.with_:
                continue
            if name in collected:
                message = f"inherits input {name!r}, which the playbook already has"
                issue = PlaybookIssue(
                    kind="structure", message=message, step_path=(step.id,), input_path=(name,)
                )
                issues.append(issue)
                continue
            collected[name] = spec
    return collected, issues


def effective_inputs(playbook: Playbook) -> dict[str, InputSpec]:
    """Return the inputs of `playbook`: its own, and those its `inputs: inherit` steps leave unset.

    Raises:
        PlaybookHasIssuesError: With one `structure` issue for each inherited input whose
            name is taken.
    """
    collected, issues = collect_inputs(playbook)
    if issues:
        raise PlaybookHasIssuesError(issues)
    return collected
