# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import json
from dataclasses import replace
from unittest.mock import MagicMock
from uuid import uuid4

import pytest
from pydantic import BaseModel

from manta.services.mcp_service import McpService
from manta.services.rate_limiter import RateLimiter
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.mcp_result import McpCaller
from manta.services.results.tool_result import ToolResult
from manta.services.tool_service import RunArguments, Tool, ToolService
from manta.services.worker_state import Slots


class _Query(BaseModel):
    query: str


_STATUS = Tool(
    name="get_run_status",
    label="Checking",
    description="Gets a run.",
    arguments=RunArguments,
    max_chars=6_000,
    failure_message="Unavailable",
    handler=MagicMock(),
)
_SEARCH = replace(_STATUS, name="search_docs", arguments=_Query, searches_docs=True)
_PROPOSE = replace(_STATUS, name="propose_run", arguments=_Query, proposes=True)
_CALLER = McpCaller(
    user=AuthenticatedUserResult(id=1, uuid=uuid4(), username="alice"),
    token_uuid=uuid4(),
    token_name="Laptop",  # noqa: S106 - not a password
    can_propose=False,
)
_PROPOSING_CALLER = replace(_CALLER, can_propose=True)


def _service(docs_indexed: bool = True, retry_after: float | None = None, free: bool = True):
    tool_service = MagicMock(spec=ToolService)
    tool_service.tools = {tool.name: tool for tool in (_STATUS, _SEARCH, _PROPOSE)}
    tool_service.run_tool.return_value = ToolResult(name=_STATUS.name, ok=True, content="answer")
    limiter = MagicMock(spec=RateLimiter)
    limiter.hit.return_value = retry_after
    slots = MagicMock(spec=Slots)
    slots.acquire.return_value = free
    return McpService(tool_service, docs_indexed, limiter, slots), tool_service, slots


def test_the_docs_searches_are_offered_only_with_a_docs_index() -> None:
    # When
    offered = {
        indexed: [tool.name for tool in _service(docs_indexed=indexed)[0].list_tools(_CALLER).tools]
        for indexed in (True, False)
    }

    # Then
    assert offered == {True: ["get_run_status", "search_docs"], False: ["get_run_status"]}


def test_a_docs_search_without_an_index_is_refused_even_when_called_by_name() -> None:
    # Given
    service, tool_service, _ = _service(docs_indexed=False)

    # When
    result = service.call_tool("search_docs", {"query": "x"}, _CALLER)

    # Then
    assert result.is_error
    tool_service.run_tool.assert_not_called()


def test_a_run_tool_requires_the_run_and_does_not_mention_a_screen() -> None:
    # When
    status = _service()[0].list_tools(_CALLER).tools[0]

    # Then
    assert status.input_schema["required"] == ["run_id"]
    assert "looking at" not in json.dumps(status.input_schema)
    assert status.annotations.read_only_hint is True


def test_a_tool_runs_as_the_owner_of_the_token_with_no_run_on_screen() -> None:
    # Given
    service, tool_service, slots = _service()

    # When
    result = service.call_tool("get_run_status", {"run_id": "abc"}, _CALLER)

    # Then
    tool_service.run_tool.assert_called_once_with(
        "get_run_status",
        '{"run_id": "abc"}',
        user=_CALLER.user,
        run_uuid=None,
        max_chars=6_000,
        source_name="Laptop",
    )
    assert (result.is_error, result.content[0].text) == (False, "answer")
    slots.release.assert_called_once_with()


def test_only_a_token_that_may_propose_sees_the_proposing_tools() -> None:
    # Given
    service, _, _ = _service()

    # When
    reader = {tool.name: tool for tool in service.list_tools(_CALLER).tools}
    proposer = {tool.name: tool for tool in service.list_tools(_PROPOSING_CALLER).tools}

    # Then
    assert set(proposer) - set(reader) == {"propose_run"}
    hints = proposer["propose_run"].annotations
    assert (hints.read_only_hint, hints.destructive_hint) == (False, False)
    unknown = service.call_tool("made_up", {}, _CALLER).content[0].text
    assert "propose_run" not in unknown, "the list of tools names only those the token may use"


def test_a_token_that_may_not_propose_is_refused_and_told_how_to_get_one() -> None:
    # Given
    service, tool_service, _ = _service()

    # When
    refused = service.call_tool("propose_run", {"query": "x"}, _CALLER)
    allowed = service.call_tool("propose_run", {"query": "x"}, _PROPOSING_CALLER)

    # Then
    assert (refused.is_error, allowed.is_error) == (True, False)
    assert "Access tokens page" in refused.content[0].text
    assert tool_service.run_tool.call_count == 1, "only the allowed call reaches the tool"


@pytest.mark.parametrize(
    ("limits", "message"),
    [({"retry_after": 12.3}, "Try again in 13 seconds"), ({"free": False}, "Manta is busy")],
)
def test_a_call_over_a_limit_is_refused_without_running(limits, message) -> None:
    # Given
    service, tool_service, slots = _service(**limits)

    # When
    result = service.call_tool("get_run_status", {}, _CALLER)

    # Then
    assert result.is_error
    assert message in result.content[0].text
    tool_service.run_tool.assert_not_called()
    slots.release.assert_not_called()


def test_the_slot_is_freed_when_a_tool_raises() -> None:
    # Given
    service, tool_service, slots = _service()
    tool_service.run_tool.side_effect = RuntimeError

    # When/Then
    with pytest.raises(RuntimeError):
        service.call_tool("get_run_status", {}, _CALLER)
    slots.release.assert_called_once_with()


def test_the_log_names_the_token_but_not_the_arguments(caplog: pytest.LogCaptureFixture) -> None:
    # Given
    caplog.set_level("INFO")

    # When
    _service()[0].call_tool("get_run_status", {"run_id": "private-argument"}, _CALLER)

    # Then
    assert str(_CALLER.token_uuid) in caplog.text
    assert "private-argument" not in caplog.text
