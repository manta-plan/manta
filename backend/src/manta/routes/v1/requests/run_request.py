# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from typing import Annotated
from uuid import UUID

from pydantic import AfterValidator, BaseModel, ConfigDict, Field


def _valid_name(value: str) -> str:
    """A run's name stripped of the blanks around it. A name of only blanks is refused,
    as it would show as an empty title, and so is a name with U+0000 in it, which a
    database cannot store."""
    stripped = value.strip()
    if not stripped:
        raise ValueError(f"name {value!r} is blank: give a non-blank name of 1-128 characters")
    if "\x00" in stripped:
        raise ValueError(f"name {value!r} contains U+0000 (NUL): give a name without it")
    return stripped


RunName = Annotated[str, Field(min_length=1, max_length=128), AfterValidator(_valid_name)]
"""A run's own name, as the user wrote it apart from the blanks around it."""


class PlaybookRequest(BaseModel):
    # A key this request does not have is refused, so that a caller who still sends
    # the `config` of the old request gets a 422, not a run with the defaults.
    model_config = ConfigDict(extra="forbid")

    name: str
    """A library playbook's own name (playbook_library.playbooks.library_playbooks()
    keys by this), not a file path or deployment name."""

    inputs: dict = Field(default_factory=dict)
    """The value of each input of the playbook that the run sets, by input name. An
    input that is left out takes its default (see GetPlaybookResult.inputs)."""

    settings: dict[str, dict] = Field(default_factory=dict)
    """The settings of the steps that the run sets, by step path: the id of the step
    after the ids of the nested playbook steps that contain it, joined with `/`, e.g.
    `dispatch` or `plan/expansion_myopic`. The settings of a step are merged into its
    `with`, over the playbook's default_settings (see GetPlaybookResult). A setting
    replaces a value that `with` writes out. A value that `with` sets through an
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


class CreateRunRequest(BaseModel):
    project_uuid: UUID
    playbook: PlaybookRequest
    data_record: DataRecordRequest
    name: RunName | None = None
    """The user's own name for the run. Omitted, the run has none and shows under its
    playbook's name until it is renamed (see RenameRunRequest)."""


class RenameRunRequest(BaseModel):
    name: RunName
    """The run's new own name. It cannot be cleared: sending the playbook's name as the
    name is how a run goes back to showing under it."""


class GetRunLogsRequest(BaseModel):
    step: str | None = None
    """A step name from `GET /v1/runs/{run_uuid}/steps`, to read the log of that step's
    block run. Omitted means the log of the playbook's own flow run, which holds none
    of its steps' lines."""

    offset: int = Field(default=0, ge=0)
    """How many lines to leave out from the start of the log: the number the caller
    already has, to read the lines after them."""
