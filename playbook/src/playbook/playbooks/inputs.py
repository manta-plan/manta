# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Check the values a run gives for the inputs of a playbook, and fill in the defaults."""

from collections.abc import Mapping
from dataclasses import dataclass
from graphlib import TopologicalSorter

from playbook.playbooks.expressions import ExpressionError, evaluate, parse
from playbook.playbooks.issues import PlaybookHasIssuesError, PlaybookIssue, PlaybookIssueCode
from playbook.playbooks.playbook import Playbook, PlaybookStep
from playbook.playbooks.syntax import DictInput, InputSpec, if_reads, value_problems


def _issue(path: tuple[str, ...], code: PlaybookIssueCode, message: str) -> PlaybookIssue:
    return PlaybookIssue(code=code, message=message, input_path=path)


def _null_problem(spec: InputSpec) -> tuple[PlaybookIssueCode, str] | None:
    if spec.required:
        return "inputs.required", "is required and has no value. Give it a value that is not null"
    if spec.default is not None:
        return (
            "inputs.null",
            f"cannot be null. Give it a value, or leave it out to use the default {spec.default!r}",
        )
    return None


def _resolve(
    spec: InputSpec, path: tuple[str, ...], value: object, issues: list[PlaybookIssue]
) -> object:
    """Return `value` as `spec` passes it on: as given, a dict per entry."""
    if value is None:
        problem = _null_problem(spec)
        if problem is not None:
            issues.append(_issue(path, *problem))
        return None
    if isinstance(spec, DictInput):
        if isinstance(value, Mapping):
            return _resolve_each(spec.properties, path, value, issues)
        entries = ", ".join(map(repr, spec.properties))
        message = f"{value!r} is not a dict. Give a dict with one or more of the entries {entries}"
        issues.append(_issue(path, "inputs.not_a_dict", message))
        return value
    problems = value_problems(spec, value)
    issues.extend(
        _issue((*path, *entry), "inputs.invalid_value", problem) for entry, problem in problems
    )
    return value


def _unknown(
    specs: Mapping[str, InputSpec], path: tuple[str, ...], given: Mapping[str, object]
) -> list[PlaybookIssue]:
    listed = ", ".join(map(repr, specs))
    instead = f"Give only {listed}" if specs else "The playbook declares no inputs, so leave it out"
    message = f"is not an input. {instead}"
    return [_issue((*path, name), "inputs.unknown", message) for name in given if name not in specs]


def _resolve_each(
    specs: Mapping[str, InputSpec],
    path: tuple[str, ...],
    given: Mapping[str, object],
    issues: list[PlaybookIssue],
) -> dict:
    issues.extend(_unknown(specs, path, given))
    return {
        name: _resolve(spec, (*path, name), given.get(name, spec.default), issues)
        for name, spec in specs.items()
    }


@dataclass(frozen=True)
class CheckedInputs:
    """The value of each input of a run, and every issue with the values given."""

    values: dict[str, object]
    """The value of each input. A skipped input is null. An input with an issue takes its
    default if it is optional and has one, and keeps the value given if it is in
    `unresolved`."""
    skipped: frozenset[str]
    """The inputs whose `if` is false, which have no value."""
    unresolved: frozenset[str]
    """The inputs with an issue and no default to take instead."""
    issues: list[PlaybookIssue]


def check_inputs(specs: Mapping[str, InputSpec], given: Mapping[str, object]) -> CheckedInputs:
    """Return the value of each input, and an issue for each value that does not fit.

    Each input is resolved after the inputs that its `if` reads. An input whose `if` is
    false is skipped: its value is null, it takes no default, and a value that the run
    gives it is dropped. An input whose `if` reads an input with an issue is not
    skipped. An input with an issue takes its default, if it is optional and has one.
    """
    order = TopologicalSorter({name: if_reads(spec) for name, spec in specs.items()})
    found: dict[str, list[PlaybookIssue]] = {name: [] for name in specs}
    values: dict[str, object] = {}
    skipped: set[str] = set()
    for name in order.static_order():
        spec = specs[name]
        reads_faulty = any(found[read] for read in if_reads(spec))
        if not reads_faulty and _skips(spec, (name,), values, found[name]):
            skipped.add(name)
            values[name] = None
            continue
        values[name] = _resolve(spec, (name,), given.get(name, spec.default), found[name])
    faulty = {name for name in specs if found[name] and name not in skipped}
    unresolved = {name for name in faulty if specs[name].required or specs[name].default is None}
    for name in faulty - unresolved:
        values[name] = specs[name].default
    issues = _unknown(specs, (), given)
    issues.extend(issue for name in specs for issue in found[name])
    return CheckedInputs(
        {name: values[name] for name in specs}, frozenset(skipped), frozenset(unresolved), issues
    )


def _skips(
    spec: InputSpec,
    path: tuple[str, ...],
    values: Mapping[str, object],
    issues: list[PlaybookIssue],
) -> bool:
    if spec.if_ is None:
        return False
    try:
        return not evaluate(parse(spec.if_), {"inputs": values})
    except ExpressionError as exc:
        issues.append(_issue(path, "inputs.if_unevaluatable", str(exc)))
        return False


def resolve_inputs(specs: Mapping[str, InputSpec], given: Mapping[str, object]) -> dict:
    """Return the value of each declared input: the given value, or the default.

    A required input needs a value that is not null. An optional input with a default
    takes the default when the run leaves it out, and cannot be null. An optional input
    without a default is null when the run leaves it out. Each entry of a `dict` input
    follows the same rules. An input whose `if` is false is null (see `check_inputs`).

    Raises:
        PlaybookHasIssuesError: With one `inputs` issue for each value that does not fit.
    """
    checked = check_inputs(specs, given)
    if checked.issues:
        raise PlaybookHasIssuesError(checked.issues)
    return checked.values


def collect_inputs(playbook: Playbook) -> tuple[dict[str, InputSpec], list[PlaybookIssue]]:
    """Return the inputs of `playbook`, and an issue for each inherited input that does not fit.

    An inherited input cannot take a name that the playbook already has. It loses its
    `if` when that reads an input that the step sets in `with`, which is an issue of the
    step. The issues cover `playbook` alone. A problem inside a nested playbook is an
    issue of that nested playbook.
    """
    collected = dict(playbook.inputs)
    issues = []
    for step in playbook.steps:
        if not isinstance(step, PlaybookStep):
            continue
        inherited = inherited_inputs(step)
        for name, spec in inherited.items():
            if name in collected:
                message = (
                    f"inherits input {name!r}, which the playbook already has. Set {name!r} "
                    f"in the `with` of this step, or rename the input of the playbook"
                )
                issues.append(_step_issue(step, name, "structure.inherited_input_taken", message))
                continue
            unpassed = ", ".join(repr(read) for read in sorted(if_reads(spec) - inherited.keys()))
            if unpassed:
                message = (
                    f"inherits input {name!r}, whose `if` reads {unpassed}, which this step "
                    f"sets in `with`. Set {name!r} in `with` as well, or leave {unpassed} out "
                    f"of it"
                )
                issues.append(_step_issue(step, name, "structure.inherited_input_if", message))
                spec = spec.model_copy(update={"if_": None})
            collected[name] = spec
    return collected, issues


def inherited_inputs(step: PlaybookStep) -> dict[str, InputSpec]:
    """Return the inputs that `step` inherits from its playbook: those it leaves out of `with`."""
    if not step.inherit:
        return {}
    nested = collect_inputs(step.playbook)[0]
    return {name: spec for name, spec in nested.items() if name not in step.with_}


def _step_issue(
    step: PlaybookStep, name: str, code: PlaybookIssueCode, message: str
) -> PlaybookIssue:
    return PlaybookIssue(code=code, message=message, step_path=(step.id,), input_path=(name,))


def effective_inputs(playbook: Playbook) -> dict[str, InputSpec]:
    """Return the inputs of `playbook`: its own, and those its `inputs: inherit` steps leave unset.

    Raises:
        PlaybookHasIssuesError: With one `structure` issue for each inherited input that
            cannot be inherited.
    """
    collected, issues = collect_inputs(playbook)
    if issues:
        raise PlaybookHasIssuesError(issues)
    return collected
