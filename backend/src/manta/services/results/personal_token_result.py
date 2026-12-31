# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel


class PersonalTokenResult(BaseModel):
    uuid: UUID
    name: str
    token_end: str
    can_propose: bool
    """Whether an assistant with this token may propose changes for the user to accept."""

    created_at: datetime
    expires_at: datetime
    last_used_at: datetime | None


class ListPersonalTokensResult(BaseModel):
    items: list[PersonalTokenResult]


class CreatePersonalTokenResult(PersonalTokenResult):
    token: str
    """The token itself. No other answer has it."""
