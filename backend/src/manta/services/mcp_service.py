# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The MCP server: how an outside AI assistant uses the tools that the chat uses.

It keeps no session, so any worker can answer any request. The route checks the token
and hands the caller and the service to the handlers through the request's state.
"""

import json
import logging
import math
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from importlib.metadata import version

from anyio import to_thread
from fastapi import Depends
from mcp.server.context import ServerRequestContext
from mcp.server.lowlevel.server import Server
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
from mcp.server.transport_security import TransportSecuritySettings
from mcp_types import (
    CallToolRequestParams,
    CallToolResult,
    ListToolsResult,
    PaginatedRequestParams,
    TextContent,
    ToolAnnotations,
)
from mcp_types import Tool as McpTool

from manta.config.chat_config import chat_enabled
from manta.config.mcp_config import get_mcp_limiter, get_mcp_slots
from manta.services.rate_limiter import RateLimiter
from manta.services.results.mcp_result import McpCaller
from manta.services.tool_service import RunArguments, Tool, ToolService, parameters
from manta.services.worker_state import Slots
from manta.usage import record_usage

logger = logging.getLogger(__name__)

_MAX_REQUEST_BYTES = 64 * 1024
_RUN_ID_DESCRIPTION = "The run's ID, from list_my_runs."
_MAY_NOT_PROPOSE = (
    "This access token may only read. To propose changes, the user has to create a token "
    "that may, on the Access tokens page in Manta."
)


class McpService:
    def __init__(
        self,
        tool_service: ToolService = Depends(),
        docs_indexed: bool = Depends(chat_enabled),
        limiter: RateLimiter = Depends(get_mcp_limiter),
        slots: Slots = Depends(get_mcp_slots),
    ) -> None:
        self.tool_service = tool_service
        self.limiter = limiter
        self.slots = slots
        self.tools = {
            tool.name: tool
            for tool in tool_service.tools.values()
            if docs_indexed or not tool.searches_docs
        }

    def list_tools(self, caller: McpCaller) -> ListToolsResult:
        return ListToolsResult(tools=[_to_mcp_tool(tool) for tool in self._offered(caller)])

    def call_tool(self, name: str, arguments: dict, caller: McpCaller) -> CallToolResult:
        """Runs one tool as the caller. A refusal is a result too, so that the assistant
        can read why and try again."""
        tool = self.tools.get(name)
        if tool is None:
            offered = ", ".join(tool.name for tool in self._offered(caller))
            return _refused(f"Unknown tool. The tools are: {offered}.")
        if tool.proposes and not caller.can_propose:
            return _refused(_MAY_NOT_PROPOSE)
        retry_after = self.limiter.hit(str(caller.user.uuid))
        if retry_after is not None:
            return _refused(f"Too many calls. Try again in {math.ceil(retry_after)} seconds.")
        if not self.slots.acquire(blocking=False):
            return _refused("Manta is busy with other calls. Try again in a few seconds.")
        try:
            result = self.tool_service.run_tool(
                name,
                json.dumps(arguments),
                user=caller.user,
                run_uuid=None,
                max_chars=tool.max_chars,
                source_name=caller.token_name,
            )
        finally:
            self.slots.release()
        logger.info(
            "MCP call tool=%s ok=%s user=%s token=%s",
            name,
            result.ok,
            caller.user.uuid,
            caller.token_uuid,
        )
        record_usage("mcp_tool_call", tool=name)
        return CallToolResult(
            content=[TextContent(type="text", text=result.content)], is_error=not result.ok
        )

    def _offered(self, caller: McpCaller) -> list[Tool]:
        """The tools the caller's token may use."""
        return [tool for tool in self.tools.values() if caller.can_propose or not tool.proposes]


def _to_mcp_tool(tool: Tool) -> McpTool:
    return McpTool(
        name=tool.name,
        description=tool.description,
        input_schema=_input_schema(tool),
        annotations=ToolAnnotations(read_only_hint=not tool.proposes, destructive_hint=False),
    )


def _input_schema(tool: Tool) -> dict:
    """The tool's arguments, with the run required: the chat falls back on the run on the
    user's screen, which an outside assistant does not have."""
    schema = parameters(tool.arguments)
    if not issubclass(tool.arguments, RunArguments):
        return schema
    run_id = {**schema["properties"]["run_id"], "description": _RUN_ID_DESCRIPTION}
    return {
        **schema,
        "properties": {**schema["properties"], "run_id": run_id},
        "required": ["run_id", *schema["required"]],
    }


def _refused(message: str) -> CallToolResult:
    return CallToolResult(content=[TextContent(type="text", text=message)], is_error=True)


async def _list_tools(
    context: ServerRequestContext, _: PaginatedRequestParams | None
) -> ListToolsResult:
    return context.request.state.mcp_service.list_tools(context.request.state.mcp_caller)


async def _call_tool(
    context: ServerRequestContext, params: CallToolRequestParams
) -> CallToolResult:
    state = context.request.state
    return await to_thread.run_sync(
        state.mcp_service.call_tool, params.name, params.arguments or {}, state.mcp_caller
    )


@asynccontextmanager
async def serve_mcp() -> AsyncIterator[StreamableHTTPSessionManager]:
    """The transport one worker answers MCP requests with, while the worker serves.

    It refuses a request with an `Origin` header, which only a browser sends, so no web
    page can use a token. Caddy answers for the `Host` header.
    """
    transport = StreamableHTTPSessionManager(
        Server(
            "manta", version=version("manta"), on_list_tools=_list_tools, on_call_tool=_call_tool
        ),
        json_response=True,
        stateless=True,
        security_settings=TransportSecuritySettings(validate_host=False),
        max_request_body_size=_MAX_REQUEST_BYTES,
    )
    async with transport.run():
        yield transport
