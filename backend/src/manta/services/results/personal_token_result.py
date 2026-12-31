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
    created_at: datetime
    expires_at: datetime
    last_used_at: datetime | None


class ListPersonalTokensResult(BaseModel):
    items: list[PersonalTokenResult]


class CreatePersonalTokenResult(PersonalTokenResult):
    token: str
    """The token itself. No other answer has it."""
