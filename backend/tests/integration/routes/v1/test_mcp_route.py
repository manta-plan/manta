# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import asyncio
import json
from collections.abc import Callable

import httpx2
import psycopg
import pytest
from keycloak import KeycloakAdmin, KeycloakOpenID
from mcp import Client
from mcp.client.streamable_http import streamable_http_client

# `mcp_app_server` is the app with the MCP server on and the chat off (see conftest.py).
# `mcp_oauth_app_server` lets users sign in to MCP through Keycloak too.
# `app_server` is the app as it is by default: MCP off.

# One pytest worker runs them all: each worker would start an `mcp_app_server` of its own.
pytestmark = pytest.mark.xdist_group("mcp")

_LIST_TOOLS = {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}
_ACCEPT = {"Accept": "application/json, text/event-stream"}


def _create(app: str, headers: dict[str, str], name: str = "Laptop") -> httpx2.Response:
    return httpx2.post(f"{app}/v1/personal-tokens", json={"name": name}, headers=headers)


def _bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _post(app: str, headers: dict[str, str]) -> httpx2.Response:
    return httpx2.post(f"{app}/v1/mcp", json=_LIST_TOOLS, headers=_ACCEPT | headers)


def _with_client(app: str, token: str, use: Callable, mode: str = "auto"):
    """What `use` returns for the official MCP client, connected with `token`."""

    async def connect():
        async with httpx2.AsyncClient(headers=_bearer(token), timeout=30) as http:
            transport = streamable_http_client(f"{app}/v1/mcp", http_client=http)
            async with Client(transport, mode=mode) as client:
                return await use(client)

    return asyncio.run(connect())


def _payload(result) -> dict:
    return json.loads(result.content[0].text.split("\n")[1])


@pytest.mark.parametrize("mode", ["auto", "legacy"])
def test_an_assistant_connects_and_calls_a_tool(
    mcp_app_server: str, new_user_headers: dict[str, str], mode: str
) -> None:
    # Given
    token = _create(mcp_app_server, new_user_headers).json()["token"]

    async def use(client: Client):
        return await client.list_tools(), await client.call_tool("list_my_runs", {})

    # When
    tools, runs = _with_client(mcp_app_server, token, use, mode)

    # Then
    assert [tool.name for tool in tools.tools] == [
        "list_my_runs",
        "get_run_status",
        "get_run_steps",
        "get_run_logs",
        "list_playbooks",
        "get_config_schema",
    ]
    assert not runs.is_error
    assert _payload(runs)["runs"] == []


def test_many_calls_at_once_are_answered_by_every_worker(
    mcp_app_server: str, new_user_headers: dict[str, str]
) -> None:
    # Given
    token = _create(mcp_app_server, new_user_headers).json()["token"]

    async def use(client: Client):
        return await asyncio.gather(*[client.list_tools() for _ in range(20)])

    # When
    answers = _with_client(mcp_app_server, token, use)

    # Then
    assert {len(answer.tools) for answer in answers} == {6}


def test_only_a_personal_token_opens_mcp_and_it_opens_nothing_else(
    mcp_app_server: str, new_user_headers: dict[str, str]
) -> None:
    # Given
    personal = _bearer(_create(mcp_app_server, new_user_headers).json()["token"])

    # When
    statuses = {
        "mcp, no token": _post(mcp_app_server, {}).status_code,
        "mcp, web app token": _post(mcp_app_server, new_user_headers).status_code,
        "mcp, personal token": _post(mcp_app_server, personal).status_code,
        "projects, personal token": httpx2.get(
            f"{mcp_app_server}/v1/projects", headers=personal
        ).status_code,
        "new token, personal token": _create(mcp_app_server, personal).status_code,
    }

    # Then
    assert statuses == {
        "mcp, no token": 401,
        "mcp, web app token": 401,
        "mcp, personal token": 200,
        "projects, personal token": 401,
        "new token, personal token": 401,
    }


def test_a_web_page_cannot_use_a_token(
    mcp_app_server: str, new_user_headers: dict[str, str]
) -> None:
    # Given
    personal = _bearer(_create(mcp_app_server, new_user_headers).json()["token"])

    # When
    response = _post(mcp_app_server, personal | {"Origin": "https://example.org"})

    # Then
    assert response.status_code == 403


def test_a_revoked_token_stops_working_and_leaves_the_list(
    mcp_app_server: str, new_user_headers: dict[str, str]
) -> None:
    # Given
    created = _create(mcp_app_server, new_user_headers).json()
    url = f"{mcp_app_server}/v1/personal-tokens"
    before = httpx2.get(url, headers=new_user_headers).json()["items"]

    # When
    revoked = httpx2.delete(f"{url}/{created['uuid']}", headers=new_user_headers)

    # Then
    assert [item["name"] for item in before] == ["Laptop"]
    assert "token" not in before[0]
    assert revoked.status_code == 204
    assert _post(mcp_app_server, _bearer(created["token"])).status_code == 401
    assert httpx2.get(url, headers=new_user_headers).json()["items"] == []


def test_a_user_cannot_see_or_revoke_someone_elses_token(
    mcp_app_server: str, create_user_headers: Callable[[], dict[str, str]]
) -> None:
    # Given
    owner, other = create_user_headers(), create_user_headers()
    created = _create(mcp_app_server, owner).json()
    url = f"{mcp_app_server}/v1/personal-tokens"

    # When
    seen = httpx2.get(url, headers=other).json()["items"]
    revoked = httpx2.delete(f"{url}/{created['uuid']}", headers=other)

    # Then
    assert (seen, revoked.status_code) == ([], 404)
    assert _post(mcp_app_server, _bearer(created["token"])).status_code == 200


def test_an_expired_token_is_refused(
    mcp_app_server: str, new_user_headers: dict[str, str], db_connection: psycopg.Connection
) -> None:
    # Given
    created = _create(mcp_app_server, new_user_headers).json()

    # When
    db_connection.execute(
        "UPDATE personal_tokens SET expires_at = now() WHERE uuid = %s", (created["uuid"],)
    )

    # Then
    assert _post(mcp_app_server, _bearer(created["token"])).status_code == 401


def test_the_token_of_a_disabled_account_is_refused(
    mcp_app_server: str,
    new_user_headers: dict[str, str],
    db_connection: psycopg.Connection,
    kc_admin_client: KeycloakAdmin,
) -> None:
    # Given
    created = _create(mcp_app_server, new_user_headers).json()
    row = db_connection.execute(
        "SELECT idp_subject FROM users JOIN personal_tokens ON users.id = user_id "
        "WHERE personal_tokens.uuid = %s",
        (created["uuid"],),
    ).fetchone()

    # When
    kc_admin_client.update_user(row[0], {"enabled": False})

    # Then
    assert _post(mcp_app_server, _bearer(created["token"])).status_code == 401


def test_a_guest_cannot_create_a_token(mcp_app_server: str) -> None:
    # Given
    guest = httpx2.post(f"{mcp_app_server}/v1/auth/guest").json()

    # When
    response = _create(mcp_app_server, _bearer(guest["access_token"]))

    # Then
    assert response.status_code == 403


def test_with_mcp_off_only_the_status_answers(
    app_server: str, new_user_headers: dict[str, str]
) -> None:
    # When
    status = httpx2.get(f"{app_server}/v1/mcp/status", headers=new_user_headers)
    listed = httpx2.get(f"{app_server}/v1/personal-tokens", headers=new_user_headers)

    # Then
    assert (status.status_code, status.json()) == (200, {"enabled": False})
    assert listed.status_code == 404
    assert _create(app_server, new_user_headers).status_code == 404
    assert _post(app_server, {}).status_code == 404


def test_a_user_who_signed_in_through_keycloak_calls_a_tool(
    mcp_oauth_app_server: str, mcp_oauth_tokens: dict[str, str]
) -> None:
    # Given
    async def use(client: Client):
        return await client.call_tool("list_playbooks", {})

    # When
    playbooks = _with_client(mcp_oauth_app_server, mcp_oauth_tokens["access_token"], use)

    # Then
    assert not playbooks.is_error


def test_with_oauth_on_each_token_opens_only_what_it_is_for(
    mcp_oauth_app_server: str, mcp_oauth_tokens: dict[str, str], new_user_headers: dict[str, str]
) -> None:
    # Given
    app = mcp_oauth_app_server
    personal = _bearer(_create(app, new_user_headers).json()["token"])
    signed_in = _bearer(mcp_oauth_tokens["access_token"])

    # When
    statuses = {
        "mcp, access token": _post(app, signed_in).status_code,
        "mcp, personal token": _post(app, personal).status_code,
        "mcp, web app token": _post(app, new_user_headers).status_code,
        "mcp, ID token": _post(app, _bearer(mcp_oauth_tokens["id_token"])).status_code,
        "mcp, refresh token": _post(app, _bearer(mcp_oauth_tokens["refresh_token"])).status_code,
        "projects, access token": httpx2.get(f"{app}/v1/projects", headers=signed_in).status_code,
    }

    # Then
    assert statuses == {
        "mcp, access token": 200,
        "mcp, personal token": 200,
        "mcp, web app token": 401,
        "mcp, ID token": 401,
        "mcp, refresh token": 401,
        "projects, access token": 401,
    }


def test_a_401_leads_an_assistant_to_the_sign_in(
    mcp_oauth_app_server: str, kc_oidc_client: KeycloakOpenID
) -> None:
    # When
    challenge = _post(mcp_oauth_app_server, {}).headers["WWW-Authenticate"]
    metadata = httpx2.get(f"{mcp_oauth_app_server}/v1/mcp/oauth-protected-resource").json()

    # Then
    metadata_url = f"{metadata['resource']}/oauth-protected-resource"
    assert challenge == f'Bearer resource_metadata="{metadata_url}", scope="mcp:read"'
    assert metadata["authorization_servers"] == [kc_oidc_client.well_known()["issuer"]]


def test_with_oauth_off_an_access_token_for_mcp_is_refused(
    mcp_app_server: str, mcp_oauth_tokens: dict[str, str]
) -> None:
    # When
    response = _post(mcp_app_server, _bearer(mcp_oauth_tokens["access_token"]))
    metadata = httpx2.get(f"{mcp_app_server}/v1/mcp/oauth-protected-resource")

    # Then
    assert (response.status_code, response.headers["WWW-Authenticate"]) == (401, "Bearer")
    assert metadata.status_code == 404
