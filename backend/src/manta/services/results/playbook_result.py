# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from typing import Literal

from playbook.blocks import Selection
from playbook.playbooks import InputSpec, PlaybookDoc, PlaybookIssueCode, PlaybookIssueKind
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

    doc: PlaybookDoc
    """The playbook as its author wrote it, with each nested playbook written out in
    place. The `if` and `with` of each step are as written, and no expression is
    evaluated. The one exception is a setting that this installation sets for every
    run: under a CPU limit on the block containers, the solver threads of a step."""

    blocks: dict[str, PlaybookBlockResult]
    """Each block that a step of this playbook or of its nested playbooks runs, by
    block name (see BlockStepDoc.block)."""

    expression_inputs: dict[str, dict[str, list[str]]]
    """The inputs that are read by each setting written as an expression, by step path
    and then by setting path joined with `.`, e.g.
    `{"dispatch": {"optimize_config.solver_name": ["solver_name"]}}`. To change such a
    setting, set those inputs in the run. The values of the inputs do not affect this
    mapping."""


class PlaybookIssueResult(BaseModel):
    """One reason a playbook cannot run with particular inputs and settings (see
    playbook.playbooks.PlaybookIssue)."""

    code: PlaybookIssueCode
    """The cause of the problem, written as `<kind>.<name>`, e.g.
    `settings.written_out`. It stays the same when the message changes."""

    kind: PlaybookIssueKind
    """The kind of problem, which is the part of `code` before the dot: `structure`,
    `reference` (an expression reads an input that does not exist), `inputs` (a value
    under `inputs` does not fit, or an expression cannot be evaluated with the values),
    `dims` (a dimension that a step needs is missing), `settings` (a setting does not
    fit the configuration of its block, or a run cannot set it), or `environment` (the
    same environment is defined differently in two blocks)."""

    message: str

    step_path: str | None
    """The path of the step with the problem: the step ids from the outermost playbook
    inwards, joined with `/`, e.g. `plan/expansion_myopic` (see
    PlaybookRequest.settings). None if the problem is with the playbook as a whole."""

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

    skipped_steps: list[str] | None
    """The path of each step that does not run with these inputs, because its `if` is
    false (see PlaybookIssueResult.step_path). If a nested playbook is skipped, the
    steps inside it are not listed. None if an issue of the kind `structure`,
    `reference`, or `inputs` prevents the run from being planned."""

    skipped_inputs: list[str] | None
    """The inputs that a run does not use, because their `if` is false with these
    inputs, sorted by name. A value given for one of them is dropped. None if an issue
    of the kind `structure` or `reference` prevents the inputs from being checked."""

    resolved_select: dict[str, Selection] | None
    """The selection that each step runs on, by step path, with every expression
    evaluated. A step that runs on the whole data record is not listed. None if
    `skipped_steps` is None."""

    resolved_settings: dict[str, dict] | None
    """The settings that each block step receives, by step path, with every expression
    evaluated. They combine the `with` of the step, the values that the instance fixes,
    and the settings of the run. A setting that cannot be applied is left out, and a
    skipped step is not listed. None if `skipped_steps` is None.

    These settings are for display only. Do not send them back as the settings of a run:
    they include the values that are set in `with`, and the backend refuses a run that
    sets one of those."""

    available_properties: dict[str, dict[str, list[str]]] | None
    """The names that a setting of each block step can take where it names a property of the
    data record (`x-record` in its schema), by step path and dimension, sorted. They
    include the properties that earlier steps create. None if `skipped_steps` is None."""
