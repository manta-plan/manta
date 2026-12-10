# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Running a playbook.

Each step receives the revision of the last step above it that ran. Each block writes
its result into the store of the revision it receives, so the engine never decides
where a result goes.

How a single block actually runs is behind `BlockRunner`. The default runner executes
blocks in this process, which is what tests and plain local use want. An orchestrator
(Manta) plugs in a runner that hands each block to whatever isolated environment it
manages - a container, a cluster job - and this package never learns which
orchestration tool that is.

The `select` of a step narrows the revision to one member of each dimension it names,
for that step and every step inside it. A block receives the revision without those
dimensions, and what it writes lands at the selected members (see `blocks.run`). Once a
step ends, the engine narrows its result back to the selection of the revision the step
received, so the next step gets that selection.

`plan` decides once, before the first step, which steps run (see `planner`). No step
runs unless the playbook passes every check against its inputs (see `validation`). A
run that cannot work therefore stops before its first step.
"""

from dataclasses import replace
from typing import Protocol

from playbook.blocks import BlockSpec, RevisionRef
from playbook.playbooks.planner import Planned, PlannedBlock, plan
from playbook.playbooks.playbook import Playbook
from playbook.playbooks.validation import raise_for_playbook_issues


class BlockRunner(Protocol):
    """Runs one block, wherever blocks happen to run.

    `execute_playbook` walks the steps, so a runner never receives a playbook or a
    step. It receives one block at a time, with the settings of the block evaluated.
    `step_path` is a label only, which the runner can use to name the work in the
    system it drives.
    """

    def run_block(
        self,
        block: BlockSpec,
        *,
        step_path: tuple[str, ...],
        config: dict,
        revision: RevisionRef,
    ) -> RevisionRef:
        """Run `block` on `revision` and return the revision it produced."""
        ...


class LocalBlockRunner:
    """Runs each block in this process. The block must be importable here."""

    def run_block(
        self,
        block: BlockSpec,
        *,
        step_path: tuple[str, ...],
        config: dict,
        revision: RevisionRef,
    ) -> RevisionRef:
        # Imported here: only running a block in this process opens stores, which
        # needs the `playbook[run]` extra; driving one elsewhere does not.
        from playbook.blocks.run import run_block_on

        return run_block_on(block.block_class(), config, revision)


def execute_playbook(
    playbook: Playbook,
    revision: RevisionRef,
    inputs: dict,
    *,
    runner: BlockRunner | None = None,
) -> RevisionRef:
    """Run `playbook` with `inputs`, and return the revision of the last step.

    Raises:
        PlaybookHasIssuesError: If the playbook fails a check against `inputs`, or a
            step selects another member than `revision` is narrowed to. No step runs,
            and the error lists every issue.
    """
    raise_for_playbook_issues(playbook, inputs, selection=revision.selection)
    return _run(plan(playbook, inputs), revision, runner or LocalBlockRunner())


def _run(step: Planned, revision: RevisionRef, runner: BlockRunner) -> RevisionRef:
    result = revision
    for dim, member in step.select.items():
        result = result.select(dim, member)
    if isinstance(step, PlannedBlock):
        result = runner.run_block(
            step.block, step_path=step.path, config=step.settings, revision=result
        )
    else:
        for inner in step.steps:
            result = _run(inner, result, runner)
    return replace(result, selection=revision.selection)
