# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from typing import Any

from playbook.playbooks import PlaybookIssueKind
from pydantic import BaseModel


class PlaybookStepSummaryResult(BaseModel):
    name: str
    """The step's own name within its playbook, e.g. `dispatch`. Settings are filed
    under this name in a run's config, since the same block can be used by more than
    one step."""

    block: str | None
    """The name of the block this step runs, e.g. `rolling_horizon_dispatch`. None
    for a step that runs a nested playbook instead of a block."""


class PlaybookSummaryResult(BaseModel):
    name: str
    """The playbook's own name — what a run is created with (see
    CreateRunRequest.playbook)."""

    steps: list[PlaybookStepSummaryResult]


class ListPlaybooksResult(BaseModel):
    items: list[PlaybookSummaryResult]
    total: int


class PlaybookStepConditionResult(BaseModel):
    """A step only runs when the config value at `config` (a dotted path, e.g.
    `inputs.expansion_mode`) equals `equals`."""

    config: str
    equals: Any


class PlaybookStepResult(BaseModel):
    name: str
    """The step's own name within its playbook — see PlaybookStepSummaryResult.name."""

    block: str | None
    """The name of the block this step runs — see PlaybookStepSummaryResult.block."""

    block_summary: str | None
    """The block's one-line description (the first line of its docstring)."""

    block_config_schema: dict | None
    """The block's settings, as a JSON schema. The values themselves go in a run's
    config under this step's `name`."""

    when: PlaybookStepConditionResult | None
    """None means the step always runs."""

    inputs: dict[str, str]
    """Always empty. The key stays so that the answer has the shape the web app reads."""


class GetPlaybookResult(BaseModel):
    name: str
    default_config: dict
    """The config a run uses when it is created without one. It has the default of each
    input of the playbook that is not required under `inputs`, and the default settings
    of each step under its name. The settings that the `with` of a step sets are not in
    it, since a run cannot change them."""

    steps: list[PlaybookStepResult]


class PlaybookIssueResult(BaseModel):
    """One reason a playbook cannot run with a particular config (see
    playbook.playbooks.PlaybookIssue)."""

    kind: PlaybookIssueKind
    """What sort of problem it is: `structure`, `reference` (an expression reads an
    input that does not exist), `inputs` (a value under `inputs` does not fit, or an
    expression cannot be evaluated with the values), `dims` (a dimension a step needs
    is missing), `config`, or `environment`."""

    message: str

    step_path: list[str]
    """The step this is about, as step names from the outermost playbook inwards:
    `["dispatch"]` is the step `dispatch` (see PlaybookStepResult.name). Empty for a
    problem with the playbook as a whole, such as config for a step that does not
    exist."""

    config_path: list[str | int] | None
    """Where in the config the problem is, as keys (and list indexes) from its top,
    e.g. `["dispatch", "optimize_config", "horizon_hours"]`. None for a problem that is not
    about one setting, such as a missing dimension."""

    input: str | None
    """Always None. The key stays so that the answer has the shape the web app reads."""


class ValidatePlaybookConfigResult(BaseModel):
    valid: bool
    """Whether a run of this playbook with this config would be accepted by
    POST /v1/runs."""

    issues: list[PlaybookIssueResult]
    """Every reason it would be refused; empty when `valid`."""
