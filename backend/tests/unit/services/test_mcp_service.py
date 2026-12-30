# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import json
from dataclasses import replace
from pathlib import Path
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
from manta.services.worker_state import SharedHits, Slots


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
_CALLER = McpCaller(
    user=AuthenticatedUserResult(id=1, uuid=uuid4(), username="alice"), token_uuid=uuid4()
)


def _service(docs_indexed: bool = True, retry_after: float | None = None, free: bool = True):
    tool_service = MagicMock(spec=ToolService)
    tool_service.tools = {tool.name: tool for tool in (_STATUS, _SEARCH)}
    tool_service.run_tool.return_value = ToolResult(name=_STATUS.name, ok=True, content="answer")
    limiter = MagicMock(spec=RateLimiter)
    limiter.hit.return_value = retry_after
    slots = MagicMock(spec=Slots)
    slots.acquire.return_value = free
    return McpService(tool_service, docs_indexed, limiter, slots), tool_service, slots


def test_the_docs_searches_are_offered_only_with_a_docs_index() -> None:
    # When
    offered = {
        indexed: [tool.name for tool in _service(docs_indexed=indexed)[0].list_tools().tools]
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
    status = _service()[0].list_tools().tools[0]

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
        "get_run_status", '{"run_id": "abc"}', user=_CALLER.user, run_uuid=None, max_chars=6_000
    )
    assert (result.is_error, result.content[0].text) == (False, "answer")
    slots.release.assert_called_once_with()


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


def test_the_log_says_that_a_caller_signed_in_through_keycloak(
    caplog: pytest.LogCaptureFixture,
) -> None:
    # Given
    caplog.set_level("INFO")

    # When
    _service()[0].call_tool("get_run_status", {}, replace(_CALLER, token_uuid=None))

    # Then
    assert f"user={_CALLER.user.uuid} token=oauth" in caplog.text


def test_the_call_limit_is_per_user_over_both_kinds_of_token(tmp_path: Path) -> None:
    # Given
    service, tool_service, _ = _service()
    service.limiter = RateLimiter(1, 60, SharedHits(tmp_path / "hits"))

    # When
    answers = [
        service.call_tool("get_run_status", {}, caller).is_error
        for caller in (_CALLER, replace(_CALLER, token_uuid=None))
    ]

    # Then
    assert answers == [False, True], "the second kind of token does not add calls"
    tool_service.run_tool.assert_called_once()
