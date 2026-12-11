# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from datetime import datetime
from uuid import UUID

from playbook.blocks import Selection
from pydantic import BaseModel


class DataRecordResult(BaseModel):
    store_url: str
    revision_uuid: UUID
    selection: Selection
    """The member of each dimension the revision is narrowed to, empty for the whole revision."""


class CreateRunResult(BaseModel):
    uuid: UUID
    project_uuid: UUID
    playbook: str
    created_at: datetime


class GetRunResult(BaseModel):
    uuid: UUID
    project_uuid: UUID
    playbook: str
    inputs: dict
    """The input values this run was created with, as the caller sent them. An input
    that is not in it took its default (see GetPlaybookResult.inputs)."""

    settings: dict[str, dict]
    """The settings this run was created with, by step path, as the caller sent them
    (see PlaybookRequest.settings). They can be posted as the settings of a new run."""

    data_record: DataRecordResult
    """The record this run started from, exactly as dispatched."""

    status: str
    created_at: datetime
    """When the run was requested. It can wait in the queue before it starts."""

    start_time: datetime | None = None
    """When the run started to execute. None while it is queued, and for a run that
    ended without having started, such as one stopped while queued."""

    end_time: datetime | None = None
    """When the run reached its final status. None until then."""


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
    playbook: str
    status: str
    created_at: datetime


class ListUserRunsResult(BaseModel):
    items: list[UserRunResult]
    """Newest first."""


class RunStepResult(BaseModel):
    path: list[str]
    """The id of the step after the ids of the nested playbook steps that contain it:
    `["dispatch"]` is the step `dispatch` (see PlaybookStepSummaryResult.id), and
    `["plan", "expansion_myopic"]` the step `expansion_myopic` of the playbook that
    the step `plan` runs."""

    block: str
    """The name of the block this step runs, e.g. `rolling_horizon_dispatch`."""

    status: str
    """Prefect's own state for the step's block run (COMPLETED, RUNNING, FAILED, ...),
    or, for a step with no block run:

    - SKIPPED: its `if`, or that of a nested playbook step that contains it, is
      false for this run's inputs, so it never runs.
    - NOT_STARTED: it should run, but hasn't started yet — or never will, if an
      earlier step failed.
    """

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
    """Every block step of the run's playbook and of its nested playbooks, in
    playbook order. A step that runs a nested playbook has no row of its own."""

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
