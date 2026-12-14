# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from uuid import UUID

from pydantic import BaseModel, Field


class ListRunsRequest(BaseModel):
    project_uuid: UUID
    limit: int = Field(default=10, ge=1, le=100)
    offset: int = Field(default=0, ge=0)
    statuses: list[str] | None = None
    scenario: str | None = None
    """Only the runs that started from the scenario of this name, oldest first by their
    `number`, instead of newest first."""
    search: str | None = Field(default=None, max_length=200)
    """Text a run must contain, whatever the case, in its UUID, its playbook, its scenario, the
    name of its data record or a member its data record is narrowed to."""
