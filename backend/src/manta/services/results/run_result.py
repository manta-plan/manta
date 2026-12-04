# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel


class DataRecordResult(BaseModel):
    store_url: str
    revision_uuid: UUID


class CreateRunResult(BaseModel):
    uuid: UUID
    project_uuid: UUID
    playbook: str
    created_at: datetime


class GetRunResult(BaseModel):
    uuid: UUID
    project_uuid: UUID
    playbook: str
    config: dict
    """The config this run was started with: the value of each input under `inputs`,
    with the defaults filled in, and the settings of each step under its id, with the
    `with` of the playbook included. A step that ran has every expression evaluated,
    and a step that did not run has its `with` as written. The settings come
    from the caller's own config, or from the playbook's default_config when none was
    given (see GET /v1/playbooks/{name} for those defaults). This is the resolved
    config, so it cannot be posted as the config of a new run as it is: the settings
    the playbook writes in `with` are refused there."""

    data_record: DataRecordResult
    """The record this run started from, exactly as dispatched."""

    status: str
    created_at: datetime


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
    name: str
    """The step's own name within its playbook, e.g. `dispatch` (see
    PlaybookStepResult.name)."""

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
    run_status: str
