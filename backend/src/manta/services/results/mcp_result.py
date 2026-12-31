# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from dataclasses import dataclass
from uuid import UUID

from pydantic import BaseModel

from manta.services.results.authenticated_user_result import AuthenticatedUserResult


class GetMcpStatusResult(BaseModel):
    enabled: bool
    changes_enabled: bool
    """Whether an AI may propose changes on this instance. A token must allow it too."""


@dataclass(frozen=True)
class McpCaller:
    """Who an outside assistant acts as, and the token it showed."""

    user: AuthenticatedUserResult
    token_uuid: UUID
    token_name: str | None = None
    can_propose: bool = False
