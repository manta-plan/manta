# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from fastapi import APIRouter, Depends, HTTPException, Request, Response, Security, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
from starlette.types import Receive, Scope, Send

from manta.config.mcp_config import mcp_enabled, mcp_oauth_resource_url
from manta.services.auth_service import authenticated_user
from manta.services.mcp_auth_service import McpAuthService, mcp_challenge
from manta.services.mcp_service import McpService
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.mcp_result import (
    GetMcpProtectedResourceResult,
    GetMcpStatusResult,
    McpCaller,
)

router = APIRouter(prefix="/mcp", tags=["mcp"])


class _McpBearer(HTTPBearer):
    """Answers a request without a bearer token with the same challenge as one whose token
    is refused, since an assistant's first request is how it learns where to sign in."""

    def make_authenticate_headers(self) -> dict[str, str]:
        return mcp_challenge(mcp_oauth_resource_url())


_mcp_token = _McpBearer(
    scheme_name="PersonalToken",
    description="A personal token, from the Access tokens page, or an access token of a user "
    "who signed in to MCP through Keycloak, on an instance that offers it.",
)


def require_mcp_enabled() -> None:
    if not mcp_enabled():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="MCP is disabled.")


def mcp_caller(
    credentials: HTTPAuthorizationCredentials = Depends(_mcp_token),
    service: McpAuthService = Depends(),
) -> McpCaller:
    return service.authenticate(credentials.credentials)


class _McpResponse(Response):
    """Leaves the request, body included, to the MCP library, which also writes the
    answer."""

    def __init__(self, transport: StreamableHTTPSessionManager) -> None:
        super().__init__()
        self.transport = transport

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        await self.transport.asgi_app(scope, receive, send)


@router.get("/status", response_model=GetMcpStatusResult)
def get_mcp_status(
    _: AuthenticatedUserResult = Security(authenticated_user),
) -> GetMcpStatusResult:
    return GetMcpStatusResult(enabled=mcp_enabled())


@router.get(
    "/oauth-protected-resource",
    response_model=GetMcpProtectedResourceResult,
    responses={404: {"description": "MCP, or signing in to it through Keycloak, is disabled."}},
    dependencies=[Depends(require_mcp_enabled)],
)
def get_mcp_protected_resource(
    service: McpAuthService = Depends(),
) -> GetMcpProtectedResourceResult:
    """Tells an assistant where its user signs in. Public, since the assistant asks before
    it has a token."""
    return service.protected_resource()


@router.post(
    "",
    response_class=Response,
    responses={404: {"description": "MCP is disabled."}},
    dependencies=[Depends(require_mcp_enabled)],
)
def answer_mcp_request(
    request: Request,
    caller: McpCaller = Depends(mcp_caller),
    service: McpService = Depends(),
) -> Response:
    """Answers one message of the Model Context Protocol, for an outside AI assistant
    that shows a personal token or the access token of a signed-in user."""
    request.state.mcp_caller = caller
    request.state.mcp_service = service
    return _McpResponse(request.app.state.mcp_transport)
