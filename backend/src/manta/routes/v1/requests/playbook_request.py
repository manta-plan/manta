# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from pydantic import BaseModel, ConfigDict, Field


class ValidatePlaybookConfigRequest(BaseModel):
    """The inputs and settings to check, exactly as they would be sent to POST /v1/runs
    (see PlaybookRequest)."""

    # A key this request does not have is refused, so that a caller who still sends
    # the `config` of the old request gets a 422, not a check of the defaults.
    model_config = ConfigDict(extra="forbid")

    inputs: dict = Field(default_factory=dict)
    settings: dict[str, dict] = Field(default_factory=dict)
