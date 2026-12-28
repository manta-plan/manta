# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class PlaybookRequest(BaseModel):
    # A key this request does not have is refused, so that a caller who still sends
    # the `config` of the old request gets a 422, not a run with the defaults.
    model_config = ConfigDict(extra="forbid")

    id: str
    """The id of a library playbook: the stem of its filename, such as
    `capacity-expansion` (see PlaybookSummaryResult.id)."""

    inputs: dict = Field(default_factory=dict)
    """The value of each input of the playbook that the run sets, by input name. An
    input that is left out takes its default (see GetPlaybookResult.inputs)."""

    settings: dict[str, dict] = Field(default_factory=dict)
    """The settings that the run sets, by step path. A step path is the id of the step
    after the ids of any nested playbook steps that contain it, joined with `/`, e.g.
    `dispatch` or `plan/expansion_myopic`. The settings of a step are merged into its
    `with`.

    A run cannot set a value that is already set in `with`. If the value is written out
    there, the issue is `settings.written_out`. If it is set by an expression, the issue
    is `settings.set_by_expression`, and the run can set the input that the expression
    reads instead. A run also cannot set a value that the instance fixes for every run
    (`settings.fixed_by_instance`).

    The backend checks the inputs and the settings before it dispatches anything. If the
    playbook cannot run with them, the backend refuses the run with a 422
    `run.has_issues` that lists every issue (see PlaybookIssueResult).

    TODO: accepted fresh on every request for now. Once playbooks/configs are persisted
    in the database, a run should reference a stored, versioned config instead of the
    caller resupplying one inline each time.
    """


class RevisionRequest(BaseModel):
    store_url: str
    """The datarecord store the run starts from and writes its revisions into, e.g.
    s3://<bucket>/<project uuid>/<store>. Must be within the project's own storage."""

    revision_uuid: UUID
    """The revision of that store the run starts from. Must exist."""


class DataRecordRequest(RevisionRequest):
    scenario: str | None = None
    """The name of the scenario reference of that store the revision is the current one
    of, which the run records as its scenario. Omitted for a run that starts from a
    revision no scenario is picked for. Must be a scenario of the store that points to
    `revision_uuid`."""


class CreateRunRequest(BaseModel):
    project_uuid: UUID
    playbook: PlaybookRequest
    data_record: DataRecordRequest


class GetRunLogsRequest(BaseModel):
    step: str | None = None
    """A step name from `GET /v1/runs/{run_uuid}/steps`, to read the log of that step's
    block run. Omitted means the log of the playbook's own flow run, which holds none
    of its steps' lines."""

    offset: int = Field(default=0, ge=0)
    """How many lines to leave out from the start of the log: the number the caller
    already has, to read the lines after them."""
