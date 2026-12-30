# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from datetime import datetime
from enum import StrEnum
from uuid import UUID

from playbook.blocks import Selection
from pydantic import BaseModel


class DataRecordResult(BaseModel):
    store_url: str
    revision_uuid: UUID
    selection: Selection
    """The member of each dimension the revision is narrowed to, empty for the whole revision."""


class GetResultSelectionResult(BaseModel):
    selection: Selection | None


class CreateRunResult(BaseModel):
    uuid: UUID
    project_uuid: UUID
    playbook: str
    """The id of the library playbook the run was created with, e.g.
    `capacity-expansion` (see PlaybookSummaryResult.id)."""
    created_at: datetime


class RunStatus(StrEnum):
    """The states a run is in: the types of a Prefect state, `TIMED_OUT` for a run that
    exceeded its timeout, and `UNKNOWN` for a run Prefect reports no state for."""

    SCHEDULED = "SCHEDULED"
    PENDING = "PENDING"
    RUNNING = "RUNNING"
    PAUSED = "PAUSED"
    CANCELLING = "CANCELLING"
    CANCELLED = "CANCELLED"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"
    CRASHED = "CRASHED"
    TIMED_OUT = "TIMED_OUT"
    UNKNOWN = "UNKNOWN"


class GetRunResult(BaseModel):
    uuid: UUID
    project_uuid: UUID
    name: str | None = None
    """The name its user gave the run (see `PATCH /v1/runs/{run_uuid}`). None for a run
    that was never renamed."""

    playbook: str
    """The id of the library playbook the run was created with, e.g.
    `capacity-expansion` (see PlaybookSummaryResult.id)."""
    inputs: dict
    """The input values this run was created with, as the caller sent them. An input
    that is not in it took its default (see GetPlaybookResult.inputs)."""

    settings: dict[str, dict]
    """The settings this run was created with, by step path, as the caller sent them
    (see PlaybookRequest.settings). They can be posted as the settings of a new run."""

    data_record: DataRecordResult
    """The record this run started from, exactly as dispatched."""

    status: RunStatus
    created_at: datetime
    """When the run was requested. It can wait in the queue before it starts."""

    start_time: datetime | None = None
    """When the run started to execute. None while it is queued, and for a run that
    ended without having started, such as one stopped while queued."""

    end_time: datetime | None = None
    """When the run reached its final status. None until then."""

    scenario: str | None = None
    """The name of the scenario reference the run started from, in the store of its
    `data_record`: the one it was created with (see `DataRecordRequest.scenario`), or for
    a run created without one, the scenario that points to its revision now. None when
    there is no such scenario."""

    number: int | None = None
    """1 for the first run of the scenario in the project, then up in the order the runs
    were created. It counts the runs the project has now, so deleting a run renumbers
    the runs after it. None when `scenario` is."""

    result_revision_uuid: UUID | None = None
    """The revision of the record the run wrote: the one its last published result
    reference points to (see `POST /v1/projects/{project_uuid}/runs/{run_uuid}/results`).
    None until the results are published, and for a run that has none. A snapshot run's is
    the revision its last step wrote."""


class RenameRunResult(BaseModel):
    uuid: UUID
    name: str
    """The run's name as stored: the one sent, without the whitespace around it."""


class GetRunSummaryResult(BaseModel):
    total: int
    statuses: dict[str, int]


class ListRunsResult(BaseModel):
    items: list[GetRunResult]
    total: int
    limit: int
    offset: int
    summary: GetRunSummaryResult


class UserRunResult(BaseModel):
    """A run as listed across all of a user's projects. Leaves out the config and the
    data record, which GetRunResult has."""

    uuid: UUID
    project_uuid: UUID
    project_name: str
    name: str | None = None
    """As GetRunResult.name."""

    playbook: str
    """The id of the library playbook the run was created with, e.g.
    `capacity-expansion` (see PlaybookSummaryResult.id)."""
    status: str
    created_at: datetime
    start_time: datetime | None = None
    """As GetRunResult.start_time."""

    end_time: datetime | None = None
    """As GetRunResult.end_time."""

    scenario: str | None = None
    """As GetRunResult.scenario. None also when the runs were listed without the
    store service."""

    scenario_label: str | None = None
    """The label of that scenario reference in the store, such as "Base case", as the
    web app names the run. None when `scenario` is."""

    number: int | None = None
    """As GetRunResult.number, counting every run of the project, not only the listed
    ones. None when `scenario` is."""


class ListUserRunsResult(BaseModel):
    items: list[UserRunResult]
    """Newest first."""


class CachedFromResult(BaseModel):
    """The run and step that computed the output a cached step reused."""

    run_uuid: UUID
    step: str
    """The name of the step in that run, which may differ from the cached step's own."""


class RunStepResult(BaseModel):
    name: str
    """The step's own id within its playbook, e.g. `dispatch` (see
    PlaybookStepSummaryResult.id)."""

    block: str | None
    """The name of the block this step runs, e.g. `rolling_horizon_dispatch`. None
    for a step that runs a nested playbook instead of a block."""

    status: str
    """Prefect's own state for the step's block run (COMPLETED, RUNNING, FAILED, ...),
    or, for a step with no block run:

    - SKIPPED: its `if` is false for this run's inputs, so it never runs.
    - NOT_STARTED: it should run, but hasn't started yet — or never will, if an
      earlier step failed.
    - UNKNOWN: it runs a nested playbook, whose own steps aren't tracked here yet.
    """

    cached: bool
    """Whether the step's block run COMPLETED without running its block, because it
    reused the output of an earlier run with the same block, settings and input. False
    for a step with no block run, and for a snapshot run recorded without it."""

    cached_from: CachedFromResult | None
    """The run and step that computed the output a cached step reused. None for a step
    that is not cached, and for a cached step whose source run is gone or is not a run
    of the same project."""

    start_time: datetime | None
    end_time: datetime | None

    message: str | None
    """Prefect's message for the step's block run, e.g. the exception a failed block
    raised. None for a step with no block run, or one that completed."""

    output: DataRecordResult | None
    """The revision the step wrote into the run's store. None until the step's block
    run has COMPLETED. The run's final record is the output of its last step that
    ran."""


class GetRunStepsResult(BaseModel):
    uuid: UUID
    steps: list[RunStepResult]
    """Every step of the run's playbook, in playbook order."""

    run_status: str


class GetRunLogsResult(BaseModel):
    uuid: UUID
    logs: list[str]
    """One page of log lines, oldest first, starting after the `offset` the request
    asked for. An empty page means the caller has every line there is so far.

    Each line starts with the time it was logged at, in UTC, such as
    `[2026-12-09 08:07:59 UTC] Solving the model`. The lines of the example run are
    the exception: its log was recorded without times."""

    run_status: str
    """The status of the whole run, also when the lines are those of one step. The log
    can still grow until this is a final status."""


class PublishedRunResult(BaseModel):
    """A reference of the store that points to the output revision of one result step of a run."""

    name: str
    revision: UUID
    label: str
    base: str | None
    kind: str | None
    run: UUID | None
    step: str | None


class PublishRunResultsResult(BaseModel):
    results: list[PublishedRunResult]
    """Every result reference of the run after the call, the ones just added and the
    ones the store already had. Empty for a snapshot run."""
