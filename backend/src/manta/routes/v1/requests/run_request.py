# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from uuid import UUID

from pydantic import BaseModel, Field


class PlaybookRequest(BaseModel):
    name: str
    """A library playbook's own name (playbook_library.playbooks.library_playbooks()
    keys by this), not a file path or deployment name."""

    config: dict | None = None
    """The settings of the playbook: its input values under `inputs`, and the settings
    of each step under its id. The settings of a step are merged into its `with`, and
    cannot change a setting that the `with` sets. Omitted means the library's own
    default_config is used. Either way it is checked before anything is dispatched,
    and a config the playbook cannot run with is refused with a 422 listing every
    issue (see PlaybookIssueResult).

    TODO: accepted fresh on every request for now. Once playbooks/configs are
    persisted in the database, a run should reference a stored, versioned
    config instead of the caller resupplying one inline each time.
    """


class DataRecordRequest(BaseModel):
    store_url: str
    """The datarecord store the run starts from and writes its revisions into, e.g.
    s3://<bucket>/<project uuid>/<store>. Must be within the project's own storage."""

    revision_uuid: UUID
    """The revision of that store the run starts from. Must exist."""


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
