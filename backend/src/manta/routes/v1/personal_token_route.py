# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from uuid import UUID

from fastapi import APIRouter, Depends, Security, status

from manta.routes.v1.mcp_route import require_mcp_enabled
from manta.routes.v1.requests.personal_token_request import CreatePersonalTokenRequest
from manta.services.auth_service import authenticated_user
from manta.services.personal_token_service import PersonalTokenService
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.personal_token_result import (
    CreatePersonalTokenResult,
    ListPersonalTokensResult,
)

router = APIRouter(
    prefix="/personal-tokens",
    tags=["mcp"],
    dependencies=[Depends(require_mcp_enabled)],
    responses={404: {"description": "MCP is disabled, or there is no such token."}},
)


@router.get("", response_model=ListPersonalTokensResult)
def list_personal_tokens(
    service: PersonalTokenService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> ListPersonalTokensResult:
    return service.list_tokens(user=current_user)


@router.post(
    "",
    response_model=CreatePersonalTokenResult,
    status_code=status.HTTP_201_CREATED,
    responses={
        403: {"description": "Guests cannot create tokens."},
        409: {"description": "The user has the most tokens allowed."},
    },
)
def create_personal_token(
    request: CreatePersonalTokenRequest,
    service: PersonalTokenService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> CreatePersonalTokenResult:
    """Creates a token for an outside AI assistant. This answer is the only one that
    has the token itself."""
    return service.create_token(request.name, user=current_user, can_propose=request.can_propose)


@router.delete("/{token_uuid}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_personal_token(
    token_uuid: UUID,
    service: PersonalTokenService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> None:
    service.revoke_token(token_uuid, user=current_user)
