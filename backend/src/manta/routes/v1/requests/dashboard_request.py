# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from pydantic import BaseModel, Field

from manta.routes.v1.requests.document_request import Document


class SaveDashboardRequest(BaseModel):
    """Creates the dashboard when its uuid is new, ignoring `version`. Replaces it
    otherwise, when `version` is the stored one."""

    name: str = Field(min_length=1, max_length=256)
    content: Document
    version: int | None = Field(default=None, ge=1)
