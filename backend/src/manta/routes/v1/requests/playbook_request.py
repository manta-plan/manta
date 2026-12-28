# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from manta.routes.v1.requests.run_request import RevisionRequest


class ValidatePlaybookConfigRequest(BaseModel):
    """The inputs and settings to check, and the data record to check them against, exactly
    as they would be sent to POST /v1/runs (see CreateRunRequest)."""

    # A key this request does not have is refused, so that a caller who still sends
    # the `config` of the old request gets a 422, not a check of the defaults.
    model_config = ConfigDict(extra="forbid")

    project_uuid: UUID
    data_record: RevisionRequest
    inputs: dict = Field(default_factory=dict)
    settings: dict[str, dict] = Field(default_factory=dict)
