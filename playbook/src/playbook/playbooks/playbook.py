# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""A playbook in memory: its inputs, and its steps with the block of each one resolved.

A step runs a block or a nested playbook, and receives the revision of the last step
above it that ran. A step keeps each expression as written. `plan` evaluates the
expressions (see `planner`), once the input values are known.

This module contains only the description of a playbook. `yaml_io` reads and writes
it, `validation` checks it, `planner` plans it, and `execution` runs it.
"""

from pathlib import Path
from typing import TYPE_CHECKING, Any

from pydantic import ConfigDict, Field

from playbook.blocks import BlockSpec, RevisionRef
from playbook.playbooks.syntax import InputSpec, Strict

if TYPE_CHECKING:
    from playbook.blocks import Catalogue, RecordContents
    from playbook.playbooks.execution import BlockRunner
    from playbook.playbooks.issues import PlaybookIssue
    from playbook.playbooks.syntax import PlaybookDoc


class _StepBase(Strict):
    model_config = ConfigDict(arbitrary_types_allowed=True)

    id: str
    if_: str | None = Field(None, alias="if")
    debug: bool | None = None
    """Whether this step runs in debug, over what its playbook says. None leaves it to
    the playbook."""


class BlockStep(_StepBase):
    """One block, used once, in a playbook."""

    block: BlockSpec
    with_: dict[str, Any] = Field(default_factory=dict, alias="with")


class PlaybookStep(_StepBase):
    """A whole playbook used as a single step in a longer one."""

    playbook: "Playbook"
    with_: dict[str, Any] = Field(default_factory=dict, alias="with")
    inherit: bool = False
    """Whether each input that this step leaves unset becomes an input of the outer playbook."""


Step = BlockStep | PlaybookStep


class Playbook(Strict):
    """Steps that run as one piece of work, with a value for each of its inputs."""

    model_config = ConfigDict(arbitrary_types_allowed=True)

    name: str
    initial_dims: frozenset[str] = frozenset()
    """The dimensions the data already has before the first step runs."""
    inputs: dict[str, InputSpec] = Field(default_factory=dict)
    steps: list[Step]
    debug: bool | None = None
    """Whether the steps of this playbook run in debug, over what the run or an enclosing
    playbook says. A step or a nested playbook that sets `debug` itself overrides it. None
    leaves it to the run or the enclosing playbook."""

    @classmethod
    def from_yaml(cls, path: str | Path, catalogue: "Catalogue | None" = None) -> "Playbook":
        """Read a playbook from a YAML file."""
        from playbook.playbooks.yaml_io import load_playbook

        return load_playbook(path, catalogue=catalogue)

    def find_issues(
        self, inputs: dict | None = None, record: "RecordContents | None" = None
    ) -> "list[PlaybookIssue]":
        """Everything wrong with this playbook, as a list (see `validation`)."""
        from playbook.playbooks.validation import find_playbook_issues

        return find_playbook_issues(self, inputs, record)

    def raise_for_issues(
        self, inputs: dict | None = None, record: "RecordContents | None" = None
    ) -> None:
        """Raise `PlaybookHasIssuesError` if anything is wrong with this playbook."""
        from playbook.playbooks.validation import raise_for_playbook_issues

        raise_for_playbook_issues(self, inputs, record)

    def to_doc(self) -> "PlaybookDoc":
        """This playbook as a document, ready to save as YAML or send to a browser."""
        from playbook.playbooks.yaml_io import playbook_to_doc

        return playbook_to_doc(self)

    def run(
        self,
        revision: RevisionRef,
        inputs: dict,
        runner: "BlockRunner | None" = None,
        debug: bool = False,
    ) -> RevisionRef:
        """Check this playbook against `inputs`, then run it.

        Without a `runner`, every block runs in this process. `debug` is whether a block
        runs in debug if neither its step nor any playbook around it sets `debug`.
        """
        from playbook.playbooks.execution import execute_playbook

        return execute_playbook(self, revision, inputs, runner=runner, debug=debug)


PlaybookStep.model_rebuild()
