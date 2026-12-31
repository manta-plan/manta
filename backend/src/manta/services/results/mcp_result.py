# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from dataclasses import dataclass
from uuid import UUID

from pydantic import BaseModel

from manta.services.results.authenticated_user_result import AuthenticatedUserResult


class GetMcpStatusResult(BaseModel):
    enabled: bool


class GetMcpProtectedResourceResult(BaseModel):
    """What an assistant needs to sign a user in, with the field names of RFC 9728."""

    resource: str
    authorization_servers: list[str]
    scopes_supported: list[str]
    bearer_methods_supported: list[str]


@dataclass(frozen=True)
class McpCaller:
    """Who an outside assistant acts as, and the personal token it showed: None for a user
    who signed in through Keycloak."""

    user: AuthenticatedUserResult
    token_uuid: UUID | None
