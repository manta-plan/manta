# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from fastapi import APIRouter, Depends, HTTPException, Request, Response, Security, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
from starlette.types import Receive, Scope, Send

from manta.config.ai_changes_config import ai_changes_enabled
from manta.config.mcp_config import mcp_enabled
from manta.services.auth_service import authenticated_user
from manta.services.mcp_service import McpService
from manta.services.personal_token_service import PersonalTokenService
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.mcp_result import GetMcpStatusResult, McpCaller

router = APIRouter(prefix="/mcp", tags=["mcp"])

_personal_token = HTTPBearer(
    scheme_name="PersonalToken", description="A personal token, from the Access tokens page."
)


def require_mcp_enabled() -> None:
    if not mcp_enabled():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="MCP is disabled.")


def mcp_caller(
    credentials: HTTPAuthorizationCredentials = Depends(_personal_token),
    service: PersonalTokenService = Depends(),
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
    return GetMcpStatusResult(enabled=mcp_enabled(), changes_enabled=ai_changes_enabled())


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
    that shows a personal token."""
    request.state.mcp_caller = caller
    request.state.mcp_service = service
    return _McpResponse(request.app.state.mcp_transport)
