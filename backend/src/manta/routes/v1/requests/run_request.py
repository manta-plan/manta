# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from typing import Annotated
from uuid import UUID

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints

MAX_RUN_NAME_LENGTH = 128


def _check_no_nul(name: str) -> str:
    """Refuses a name with a U+0000 in it, which Postgres cannot store in a text column."""
    if "\x00" in name:
        raise ValueError("name holds a U+0000 character, which cannot be stored")
    return name


RunName = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_RUN_NAME_LENGTH),
    AfterValidator(_check_no_nul),
]
"""The name a user gives a run: 1 to `MAX_RUN_NAME_LENGTH` characters once the whitespace
around it is trimmed, without U+0000."""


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
    """The settings of the steps that the run sets, by step path: the id of the step
    after the ids of the nested playbook steps that contain it, joined with `/`, e.g.
    `dispatch` or `plan/expansion_myopic`. The settings of a step are merged into its
    `with`. A setting replaces a value that `with` writes out. A value that `with` sets through an
    expression follows an input, so the run sets that input instead.

    The inputs and the settings are checked before anything is dispatched, and a run
    the playbook cannot do with them is refused with a 422 listing every issue (see
    PlaybookIssueResult).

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

    scenario: str | None = None
    """The name of the scenario reference of that store the revision is the current one
    of, which the run records as its scenario. Omitted for a run that starts from a
    revision no scenario is picked for. Must be a scenario of the store that points to
    `revision_uuid`."""


class CreateRunRequest(BaseModel):
    project_uuid: UUID
    playbook: PlaybookRequest
    data_record: DataRecordRequest


class UpdateRunRequest(BaseModel):
    name: RunName
    """The run's new name. A rename cannot clear it: a null or blank name is refused."""


class GetRunLogsRequest(BaseModel):
    step: str | None = None
    """A step name from `GET /v1/runs/{run_uuid}/steps`, to read the log of that step's
    block run. Omitted means the log of the playbook's own flow run, which holds none
    of its steps' lines."""

    offset: int = Field(default=0, ge=0)
    """How many lines to leave out from the start of the log: the number the caller
    already has, to read the lines after them."""
