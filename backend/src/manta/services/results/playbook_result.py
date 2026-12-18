# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from typing import Literal

from playbook.blocks import Selection
from playbook.playbooks import InputSpec, PlaybookDoc, PlaybookIssueKind
from pydantic import BaseModel


class PlaybookStepSummaryResult(BaseModel):
    id: str
    """The step's own id within its playbook, e.g. `dispatch`. The settings of a run
    are by step, not by block, since the same block can be used by more than one
    step (see PlaybookRequest.settings)."""

    kind: Literal["block", "playbook"]
    """Whether the step runs a block or a nested playbook."""

    block: str | None
    """The name of the block this step runs, e.g. `rolling_horizon_dispatch`. None
    for a step that runs a nested playbook instead of a block."""


class PlaybookSummaryResult(BaseModel):
    id: str
    """The stem of the playbook's filename in the library, e.g. `capacity-expansion`:
    what a run is created with (see PlaybookRequest.id) and what RunResult.playbook
    holds."""

    name: str
    """The name of the playbook to show people, e.g. `Long-term planning`."""

    description: str
    """One sentence on what the playbook does. Empty when the playbook has none."""

    steps: list[PlaybookStepSummaryResult]


class ListPlaybooksResult(BaseModel):
    items: list[PlaybookSummaryResult]
    total: int


class PlaybookBlockResult(BaseModel):
    summary: str
    """The block's one-line description (the first line of its docstring)."""

    config_schema: dict
    """The block's settings, as a JSON schema. The values themselves go in the
    settings of a run, under the path of a step that runs this block."""


class GetPlaybookResult(BaseModel):
    id: str
    """The stem of the playbook's filename in the library (see PlaybookSummaryResult.id)."""

    name: str
    """The name of the playbook to show people (see PlaybookSummaryResult.name)."""

    description: str
    """One sentence on what the playbook does. Empty when the playbook has none."""

    inputs: dict[str, InputSpec]
    """The inputs a run of this playbook takes, by name: the playbook's own, and those
    that its nested playbooks pass up with `inputs: inherit`. A run that leaves out an
    input uses its `default`, and must give each input that is `required`."""

    default_settings: dict
    """The settings every run of this playbook starts from, by step id. The settings
    of a run are merged over them (see PlaybookRequest.settings). The settings that
    the `with` of a step sets are not in it."""

    doc: PlaybookDoc
    """The playbook as its author wrote it, with each nested playbook written out in
    place. The `if` and `with` of each step are as written, and no expression is
    evaluated. The one exception is a setting that this installation sets for every
    run: under a CPU limit on the block containers, the solver threads of a step."""

    blocks: dict[str, PlaybookBlockResult]
    """Each block that a step of this playbook or of its nested playbooks runs, by
    block name (see BlockStepDoc.block)."""


class PlaybookIssueResult(BaseModel):
    """One reason a playbook cannot run with particular inputs and settings (see
    playbook.playbooks.PlaybookIssue)."""

    kind: PlaybookIssueKind
    """What sort of problem it is: `structure`, `reference` (an expression reads an
    input that does not exist), `inputs` (a value under `inputs` does not fit, or an
    expression cannot be evaluated with the values), `dims` (a dimension a step needs
    is missing), `config`, or `environment`."""

    message: str

    step_path: list[str]
    """The step this is about, as step ids from the outermost playbook inwards:
    `["dispatch"]` is the step `dispatch` (see PlaybookStepSummaryResult.id). Empty
    for a problem with the playbook as a whole, such as settings for a step that does
    not exist."""

    input_path: list[str] | None
    """The input with the problem, e.g. `["expansion_mode"]`. None for a problem that
    is not about an input."""

    setting_path: list[str | int] | None
    """Where in the settings of the step at `step_path` the problem is, as keys (and
    list indexes) from the top of those settings, e.g. `["optimize_config", "horizon_hours"]`.
    None for a problem that is not about one setting, such as a missing dimension."""


class ValidatePlaybookConfigResult(BaseModel):
    valid: bool
    """Whether a run of this playbook with these inputs and settings would be accepted
    by POST /v1/runs."""

    issues: list[PlaybookIssueResult]
    """Every reason it would be refused; empty when `valid`."""

    skipped_steps: list[list[str]] | None
    """The steps that a run with these inputs leaves out, because their `if` is false.
    Each is a path of step ids from the outermost playbook inwards, like
    PlaybookIssueResult.step_path. The steps inside a skipped nested playbook are not
    listed separately. None when not `valid`."""

    resolved_select: dict[str, Selection] | None

    resolved_settings: dict[str, dict] | None
    """The settings each block step of a run receives, by step path (see
    PlaybookRequest.settings): the default settings, the `with` of the step, and the
    settings of the run merged, with every expression evaluated. A skipped step has no
    entry. None when not `valid`.

    These settings are for display, and are not the settings to send with a run. They
    include the values that `with` sets through an expression, and a run that sets one
    of those is refused."""
