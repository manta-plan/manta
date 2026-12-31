# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import json
from collections.abc import Callable
from uuid import uuid4

import httpx2
import pytest

# `mcp_app_server` is the app with the MCP server and AI changes on, and `chat_app_server`
# the one with the chat and AI changes on (see conftest.py). `app_server` has all of them
# off. A user and their proposals are the same on each, because they share the database.

# The group of test_mcp_route.py, so one pytest worker starts the one `mcp_app_server`.
pytestmark = pytest.mark.xdist_group("mcp")

_ACCEPT = {"Accept": "application/json, text/event-stream"}
_TABS = [{"label": "Total", "elements": ["total-cost"]}]


def _project(app: str, headers: dict[str, str]) -> str:
    response = httpx2.post(f"{app}/v1/projects", json={"name": "Wind"}, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()["uuid"]


def _token(app: str, headers: dict[str, str], can_propose: bool = True) -> dict[str, str]:
    response = httpx2.post(
        f"{app}/v1/personal-tokens",
        json={"name": "Laptop", "can_propose": can_propose},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    assert response.json()["can_propose"] is can_propose
    return {"Authorization": f"Bearer {response.json()['token']}"}


def _mcp(app: str, token: dict[str, str], method: str, params: dict) -> dict:
    response = httpx2.post(
        f"{app}/v1/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params},
        headers=_ACCEPT | token,
        timeout=30,
    )
    assert response.status_code == 200, response.text
    return response.json()["result"]


def _propose_dashboard(app: str, token: dict[str, str], project: str) -> dict:
    return _mcp(
        app,
        token,
        "tools/call",
        {
            "name": "propose_dashboard",
            "arguments": {"project_id": project, "name": "Costs", "tabs": _TABS},
        },
    )


def _proposals(app: str, headers: dict[str, str]) -> dict:
    response = httpx2.get(f"{app}/v1/proposals", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def test_a_dashboard_an_assistant_proposed_exists_only_once_its_user_accepts_it(
    mcp_app_server: str, new_user_headers: dict[str, str]
) -> None:
    # Given
    app, headers = mcp_app_server, new_user_headers
    project = _project(app, headers)
    token = _token(app, headers)
    dashboards = f"{app}/v1/projects/{project}/dashboards"

    # When
    answer = _propose_dashboard(app, token, project)
    [proposal] = _proposals(app, headers)["items"]
    before = httpx2.get(dashboards, headers=headers).json()["items"]
    url = f"{app}/v1/proposals/{proposal['uuid']}"
    with_token = httpx2.post(f"{url}/accept", headers=token)
    accepted = httpx2.post(f"{url}/accept", headers=headers)
    again = httpx2.post(f"{url}/accept", headers=headers)

    # Then
    assert "Nothing has changed yet." in answer["content"][0]["text"]
    assert proposal["uuid"] in answer["content"][0]["text"]
    assert (proposal["status"], proposal["source"]) == ("pending", "mcp")
    assert (proposal["source_name"], proposal["project_name"]) == ("Laptop", "Wind")
    assert proposal["change"]["tabs"] == [
        {"label": "Total", "elements": [{"id": "total-cost", "title": "Headline figures"}]}
    ]
    assert before == []
    assert [with_token.status_code, accepted.status_code, again.status_code] == [401, 200, 409]
    [dashboard] = httpx2.get(dashboards, headers=headers).json()["items"]
    assert accepted.json()["status"] == "accepted"
    assert accepted.json()["result_uuid"] == dashboard["uuid"]


def test_a_token_that_may_only_read_cannot_propose(
    mcp_app_server: str, new_user_headers: dict[str, str]
) -> None:
    # Given
    project = _project(mcp_app_server, new_user_headers)
    token = _token(mcp_app_server, new_user_headers, can_propose=False)

    # When
    tools = _mcp(mcp_app_server, token, "tools/list", {})["tools"]
    refused = _propose_dashboard(mcp_app_server, token, project)

    # Then
    assert not {"propose_run", "propose_dashboard"} & {tool["name"] for tool in tools}
    assert refused["isError"] is True
    assert _proposals(mcp_app_server, new_user_headers)["items"] == []


def test_another_user_cannot_see_or_decide_a_proposal(
    mcp_app_server: str, create_user_headers: Callable[[], dict[str, str]]
) -> None:
    # Given
    owner, other = create_user_headers(), create_user_headers()
    project = _project(mcp_app_server, owner)
    _propose_dashboard(mcp_app_server, _token(mcp_app_server, owner), project)
    [proposal] = _proposals(mcp_app_server, owner)["items"]
    url = f"{mcp_app_server}/v1/proposals/{proposal['uuid']}"

    # When
    statuses = [
        httpx2.get(url, headers=other).status_code,
        httpx2.post(f"{url}/accept", headers=other).status_code,
        httpx2.post(f"{url}/reject", headers=other).status_code,
    ]
    foreign = _propose_dashboard(mcp_app_server, _token(mcp_app_server, other), project)

    # Then
    assert statuses == [404] * 3
    assert _proposals(mcp_app_server, other)["items"] == []
    assert foreign["isError"] is True, "nor can it be proposed in someone else's project"


def test_the_chat_streams_the_proposal_and_a_rejected_one_changes_nothing(
    chat_app_server: str, new_user_headers: dict[str, str]
) -> None:
    # Given
    app, headers = chat_app_server, new_user_headers
    project = _project(app, headers)
    arguments = json.dumps({"project_id": project, "name": "Costs", "tabs": _TABS})
    message = {"role": "user", "content": f"use tool propose_dashboard {arguments}"}

    # When
    response = httpx2.post(
        f"{app}/v1/chat/messages", json={"messages": [message]}, headers=headers, timeout=30
    )
    events = [
        line.removeprefix("event:").strip()
        for line in response.text.splitlines()
        if line.startswith("event:")
    ]
    [proposal] = _proposals(app, headers)["items"]
    rejected = httpx2.post(f"{app}/v1/proposals/{proposal['uuid']}/reject", headers=headers)

    # Then
    assert events[:3] == ["tool_call", "tool_result_summary", "proposal"]
    assert (proposal["source"], proposal["source_name"]) == ("rai", None)
    assert rejected.json()["status"] == "rejected"
    dashboards = httpx2.get(f"{app}/v1/projects/{project}/dashboards", headers=headers)
    assert dashboards.json()["items"] == []


def test_with_ai_changes_off_the_list_says_so_and_the_rest_is_not_found(
    app_server: str, new_user_headers: dict[str, str]
) -> None:
    # Given
    url = f"{app_server}/v1/proposals/{uuid4()}"

    # When
    listed = _proposals(app_server, new_user_headers)
    statuses = [
        httpx2.get(url, headers=new_user_headers).status_code,
        httpx2.post(f"{url}/accept", headers=new_user_headers).status_code,
        httpx2.post(f"{url}/reject", headers=new_user_headers).status_code,
    ]

    # Then
    assert listed == {"enabled": False, "items": []}
    assert statuses == [404] * 3
