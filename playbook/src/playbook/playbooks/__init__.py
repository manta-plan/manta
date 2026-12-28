# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Playbooks: blocks chained together into a piece of work that can be run."""

from playbook.playbooks.execution import BlockRunner, LocalBlockRunner, execute_playbook
from playbook.playbooks.expressions import ExpressionError
from playbook.playbooks.inputs import effective_inputs
from playbook.playbooks.issues import (
    PlaybookHasIssuesError,
    PlaybookIssue,
    PlaybookIssueCode,
    PlaybookIssueKind,
)
from playbook.playbooks.library import known_playbooks, library_playbooks
from playbook.playbooks.planner import (
    Planned,
    PlannedBlock,
    PlannedGroup,
    expression_inputs,
    plan,
    plan_with_issues,
    walk_planned,
)
from playbook.playbooks.playbook import BlockStep, Playbook, PlaybookStep, Step
from playbook.playbooks.settings import apply_settings
from playbook.playbooks.syntax import BlockStepDoc, InputSpec, PlaybookDoc, PlaybookStepDoc, StepDoc
from playbook.playbooks.validation import (
    check_playbook,
    coordinate_dims,
    find_playbook_issues,
    raise_for_playbook_issues,
    records_by_step,
)
from playbook.playbooks.yaml_io import (
    FilePlaybookLoader,
    LoadedPlaybook,
    PlaybookLoader,
    PlaybookLoadError,
    load_playbook,
    parse_doc,
    playbook_from_doc,
    playbook_to_doc,
)

__all__ = [
    "BlockRunner",
    "BlockStep",
    "BlockStepDoc",
    "ExpressionError",
    "FilePlaybookLoader",
    "InputSpec",
    "LoadedPlaybook",
    "LocalBlockRunner",
    "Planned",
    "PlannedBlock",
    "PlannedGroup",
    "Playbook",
    "PlaybookDoc",
    "PlaybookHasIssuesError",
    "PlaybookIssue",
    "PlaybookIssueCode",
    "PlaybookIssueKind",
    "PlaybookLoadError",
    "PlaybookLoader",
    "PlaybookStep",
    "PlaybookStepDoc",
    "Step",
    "StepDoc",
    "apply_settings",
    "effective_inputs",
    "execute_playbook",
    "expression_inputs",
    "check_playbook",
    "coordinate_dims",
    "find_playbook_issues",
    "known_playbooks",
    "library_playbooks",
    "load_playbook",
    "parse_doc",
    "plan",
    "plan_with_issues",
    "playbook_from_doc",
    "playbook_to_doc",
    "raise_for_playbook_issues",
    "records_by_step",
    "walk_planned",
]
