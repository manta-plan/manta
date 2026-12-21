# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Plan the steps a playbook runs with given input values, without reading any data.

`plan` resolves the inputs, skipping each input whose `if` is false, removes each step
whose `if` is false, evaluates every expression in `with` and `select`, and expands each
nested playbook into a group of its own steps. `expression_inputs` lists the inputs that
each expression in a `with` reads, without any input values.

`find_playbook_issues`, `execute_playbook`, and any caller that lists the steps of a
run all call `plan`. The steps that are checked are therefore the steps that run.
"""

from collections.abc import Iterator, Mapping
from dataclasses import dataclass, field
from typing import Any

from playbook.blocks import BlockSpec, Selection
from playbook.playbooks.expressions import (
    ExpressionError,
    Node,
    evaluate,
    expressions_in,
    input_names,
    is_expression,
    parse,
    substitute,
)
from playbook.playbooks.inputs import CheckedInputs, check_inputs, collect_inputs, inherited_inputs
from playbook.playbooks.issues import PlaybookHasIssuesError, PlaybookIssue
from playbook.playbooks.playbook import BlockStep, Playbook, PlaybookStep, Step
from playbook.playbooks.settings import leaves
from playbook.playbooks.syntax import InputSpec

Scope = Mapping[str, Any]


@dataclass(frozen=True)
class PlannedBlock:
    """A block that runs, with its settings evaluated."""

    path: tuple[str, ...]
    block: BlockSpec
    settings: dict
    select: Selection = field(default_factory=dict)
    """The member of each dimension that the block runs on, evaluated."""


@dataclass(frozen=True)
class PlannedGroup:
    """The steps of a nested playbook, or of the whole playbook, in the order they run."""

    path: tuple[str, ...]
    steps: tuple["Planned", ...]
    initial_dims: frozenset[str] = frozenset()
    """The dimensions that `initial_data` states for the playbook of these steps."""
    select: Selection = field(default_factory=dict)
    """The member of each dimension that these steps run on, evaluated."""
    skipped_inputs: tuple[str, ...] = ()
    """The sorted names of the inputs of the playbook of these steps whose `if` is false."""


Planned = PlannedBlock | PlannedGroup


def walk_planned(planned: Planned) -> Iterator[Planned]:
    """Yield `planned` and every step inside it, in the order they run."""
    yield planned
    if isinstance(planned, PlannedGroup):
        for step in planned.steps:
            yield from walk_planned(step)


def plan(playbook: Playbook, inputs: Mapping[str, object]) -> PlannedGroup:
    """Return the steps that `playbook` runs with `inputs`.

    Raises:
        PlaybookHasIssuesError: With every issue that `plan_with_issues` finds.
    """
    planned, issues = plan_with_issues(playbook, inputs)
    if issues:
        raise PlaybookHasIssuesError(issues)
    return planned


def plan_with_issues(
    playbook: Playbook, inputs: Mapping[str, object]
) -> tuple[PlannedGroup, list[PlaybookIssue]]:
    """Return the steps that `playbook` runs with `inputs`, and every issue found on the way.

    An issue is an input value that does not fit, for `playbook` or for a nested
    playbook whose inputs a step sets, an `if`, `with` or `select` of a step that cannot
    be evaluated with the input values, a member in `select` that is neither text nor a
    whole number, or a step that runs and reads a skipped input. An input with an issue
    takes its default where it has one. A step that reads an input with an issue and no
    default, or that has an issue of its own, is left out of the steps.
    """
    issues: list[PlaybookIssue] = []
    steps, skipped = _plan_playbook(playbook, inputs, (), issues)
    group = PlannedGroup((), steps, playbook.initial_dims, skipped_inputs=skipped)
    return group, issues


def _plan_playbook(
    playbook: Playbook,
    given: Mapping[str, object],
    path: tuple[str, ...],
    issues: list[PlaybookIssue],
) -> tuple[tuple[Planned, ...], tuple[str, ...]]:
    specs, found = collect_inputs(playbook)
    checked = check_inputs(specs, given)
    issues.extend(
        issue.model_copy(update={"step_path": (*path, *issue.step_path)})
        for issue in [*found, *checked.issues]
    )
    scope = {"inputs": checked.values}
    planned = []
    for step in playbook.steps:
        step_path = (*path, step.id)
        if _needs(step, specs) & checked.unresolved:
            continue
        try:
            if not _runs(step, scope):
                continue
            skipped_reads = sorted(_reads(step) & checked.skipped)
            if skipped_reads:
                issues.extend(_skipped_read_issue(step_path, name) for name in skipped_reads)
                continue
            planned.append(_plan_step(step, checked, step_path, issues))
        except ExpressionError as exc:
            issue = PlaybookIssue(
                code="inputs.unevaluatable", message=str(exc), step_path=step_path
            )
            issues.append(issue)
    return tuple(planned), tuple(sorted(checked.skipped))


def _skipped_read_issue(step_path: tuple[str, ...], name: str) -> PlaybookIssue:
    message = (
        f"runs and reads input {name!r}, but the `if` of {name!r} skips it with these input "
        f"values. Give the step an `if` that is false whenever {name!r} is skipped, or "
        f"change the `if` of {name!r}"
    )
    return PlaybookIssue(
        code="structure.skipped_input_read",
        message=message,
        step_path=step_path,
        input_path=(name,),
    )


def step_expressions(step: Step) -> list[Node]:
    """Return each expression in the `if`, `with`, and `select` of `step`, parsed."""
    nodes = [] if step.if_ is None else [parse(step.if_)]
    nodes.extend(expressions_in(step.with_))
    nodes.extend(expressions_in(step.select))
    return nodes


def _reads(step: Step) -> frozenset[str]:
    return input_names(step_expressions(step))


def _needs(step: Step, specs: Mapping[str, InputSpec]) -> set[str]:
    """Return the inputs that `step` reads, and those it passes on to a nested playbook."""
    inherited = set(inherited_inputs(step)) if isinstance(step, PlaybookStep) else set()
    return (_reads(step) | inherited) & specs.keys()


def _runs(step: Step, scope: Scope) -> bool:
    return step.if_ is None or bool(evaluate(parse(step.if_), scope))


def _plan_step(
    step: Step, checked: CheckedInputs, path: tuple[str, ...], issues: list[PlaybookIssue]
) -> Planned:
    scope = {"inputs": checked.values}
    select = _selection(substitute(step.select, scope))
    match step:
        case BlockStep():
            return PlannedBlock(path, step.block, substitute(step.with_, scope), select)
        case PlaybookStep():
            given = substitute(step.with_, scope)
            passed = inherited_inputs(step).keys() - checked.skipped
            inherited = {name: checked.values[name] for name in passed}
            steps, skipped = _plan_playbook(step.playbook, {**inherited, **given}, path, issues)
            return PlannedGroup(path, steps, step.playbook.initial_dims, select, skipped)


def _selection(select: Mapping[str, object]) -> Selection:
    """Each member of `select` as given, refusing one that is neither text nor a whole number."""
    selection: Selection = {}
    for dim, member in select.items():
        if isinstance(member, bool) or not isinstance(member, str | int):
            raise ExpressionError(
                f"selects {member!r} of {dim!r}, but a member is text or a whole number"
            )
        selection[dim] = member
    return selection


def expression_inputs(playbook: Playbook) -> dict[str, dict[str, list[str]]]:
    """Return the inputs that each expression in the `with` of a block step reads.

    The answer has each block step that sets a setting through an expression, by its
    path joined with `/`, and each such setting, by its path joined with `.`, such as
    `aggregation.snapshot`. A setting maps to the sorted names of the inputs of
    `playbook` that its expressions read. In a nested playbook, an input of the nested
    playbook stands for the inputs of `playbook` that the `with` of its step reads, or
    for the input of `playbook` that it is inherited as. It reads no input values, so
    it gives the same answer for any values a run gives.
    """
    found: dict[str, dict[str, list[str]]] = {}
    names = collect_inputs(playbook)[0]
    _collect_expression_inputs(playbook, (), {name: frozenset({name}) for name in names}, found)
    return found


def _outer_reads(value: object, outer: Mapping[str, frozenset[str]]) -> frozenset[str]:
    names = input_names(expressions_in(value))
    return frozenset().union(*(outer.get(name, frozenset()) for name in names))


def _collect_expression_inputs(
    playbook: Playbook,
    path: tuple[str, ...],
    outer: Mapping[str, frozenset[str]],
    found: dict[str, dict[str, list[str]]],
) -> None:
    for step in playbook.steps:
        step_path = (*path, step.id)
        match step:
            case BlockStep():
                settings = {
                    ".".join(map(str, where)): sorted(_outer_reads(leaf, outer))
                    for where, leaf in leaves(step.with_, ())
                    if is_expression(leaf)
                }
                if settings:
                    found["/".join(step_path)] = settings
            case PlaybookStep():
                inner = {name: _outer_reads(value, outer) for name, value in step.with_.items()}
                inherited = inherited_inputs(step)
                inner.update({name: outer.get(name, frozenset()) for name in inherited})
                _collect_expression_inputs(step.playbook, step_path, inner, found)
