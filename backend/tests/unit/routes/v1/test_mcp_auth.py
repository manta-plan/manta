# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Who the MCP route lets in, over HTTP, with tokens signed by a key of the test."""

import json
import time
from collections.abc import Callable, Iterator
from contextlib import asynccontextmanager
from unittest.mock import MagicMock
from uuid import uuid4

import pytest
from fastapi import FastAPI
from jwcrypto import jwe, jwk, jwt
from keycloak import KeycloakAdmin, KeycloakOpenID
from keycloak.exceptions import KeycloakConnectionError
from mcp_types import ListToolsResult
from starlette.testclient import TestClient

from manta.config.database_config import get_db_session
from manta.config.keycloak_config import get_keycloak_admin, get_keycloak_openid, get_signing_keys
from manta.config.keycloak_signing_keys import SigningKeyCache
from manta.entities import PersonalToken, User
from manta.routes.v1 import router
from manta.services.auth_service import _forget_active_tokens
from manta.services.mcp_service import McpService, serve_mcp
from manta.services.personal_token_service import forget_enabled_accounts

ISSUER = "http://localhost:8080/realms/manta"
RESOURCE = "https://app.example.org/v1/mcp"
CHALLENGE = f'Bearer resource_metadata="{RESOURCE}/oauth-protected-resource", scope="mcp:read"'  # noqa: S105
SCOPE_CHALLENGE = CHALLENGE.replace("Bearer ", 'Bearer error="insufficient_scope", ')
_MISSING = object()

_REALM_KEY = jwk.JWK.generate(kty="RSA", size=2048, kid="realm")
_OTHER_KEY = jwk.JWK.generate(kty="RSA", size=2048, kid="realm")


def _token(key: jwk.JWK = _REALM_KEY, alg: str = "RS256", **changes) -> str:
    """An access token as Keycloak issues it for MCP, with `changes` to its claims."""
    claims = {
        "iss": ISSUER,
        "sub": "sub-1",
        "aud": RESOURCE,
        "typ": "Bearer",
        "scope": "openid mcp:read",
        "exp": time.time() + 300,
        **changes,
    }
    token = jwt.JWT(
        header={"alg": alg, "kid": "realm"},
        claims={name: value for name, value in claims.items() if value is not _MISSING},
    )
    token.make_signed_token(key)
    return token.serialize()


def _encrypted_token() -> str:
    token = jwe.JWE(b"{}", json.dumps({"alg": "RSA-OAEP", "enc": "A256GCM", "kid": "realm"}))
    token.add_recipient(_REALM_KEY)
    return token.serialize(compact=True)


@pytest.fixture(autouse=True)
def _mcp_with_oauth(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    monkeypatch.setenv("MCP_ENABLED", "true")
    monkeypatch.setenv("MCP_OAUTH_RESOURCE_URL", RESOURCE)
    forget_enabled_accounts()
    _forget_active_tokens()
    yield
    forget_enabled_accounts()
    _forget_active_tokens()


@pytest.fixture
def user() -> User:
    user = User(username="alice", idp_subject="sub-1", idp_source=ISSUER)
    user.id = 1
    user.uuid = uuid4()
    return user


@pytest.fixture
def kc_admin() -> MagicMock:
    kc_admin = MagicMock(spec=KeycloakAdmin)
    kc_admin.get_user.return_value = {"enabled": True}
    return kc_admin


@pytest.fixture
def kc_client(monkeypatch: pytest.MonkeyPatch) -> KeycloakOpenID:
    """The real client, so that it really decodes. Its introspection answers as Keycloak
    does: a token whose audience does not name the asking client is inactive."""
    client = KeycloakOpenID(server_url="http://kc", realm_name="manta", client_id="manta-client")

    def introspect(token: str) -> dict:
        audience = client.decode_token(token, validate=False)["aud"]
        return {"active": "manta-client" in ([audience] if isinstance(audience, str) else audience)}

    monkeypatch.setattr(client, "well_known", lambda: {"issuer": ISSUER})
    monkeypatch.setattr(client, "introspect", introspect)
    return client


@pytest.fixture
def db(mock_db_class, user: User):
    return mock_db_class({User: user})


@pytest.fixture
def client(db, kc_admin: MagicMock, kc_client: KeycloakOpenID) -> Iterator[TestClient]:
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        async with serve_mcp() as app.state.mcp_transport:
            yield

    signing_keys = SigningKeyCache(
        lambda: {"keys": [_REALM_KEY.export_public(as_dict=True)]}, ttl_seconds=600
    )
    mcp_service = MagicMock(spec=McpService)
    mcp_service.list_tools.return_value = ListToolsResult(tools=[])
    app = FastAPI(lifespan=lifespan)
    app.include_router(router)
    app.dependency_overrides = {
        get_db_session: lambda: db,
        get_keycloak_admin: lambda: kc_admin,
        get_keycloak_openid: lambda: kc_client,
        get_signing_keys: lambda: signing_keys,
        McpService: lambda: mcp_service,
    }
    with TestClient(app, raise_server_exceptions=False) as client:
        yield client


def _bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _post(client: TestClient, headers: dict[str, str]):
    return client.post(
        "/v1/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}},
        headers={"Accept": "application/json, text/event-stream"} | headers,
    )


def _with_a_personal_token(db, user: User) -> None:
    token = PersonalToken(user_id=user.id, name="Laptop")
    token.uuid = uuid4()
    db._query_results[PersonalToken] = token


@pytest.mark.parametrize("audience", [RESOURCE, ["account", RESOURCE]])
def test_the_access_token_of_a_signed_in_user_opens_mcp(client: TestClient, audience) -> None:
    # When
    response = _post(client, _bearer(_token(aud=audience)))

    # Then
    assert response.status_code == 200, response.text
    assert response.json()["result"]["tools"] == []


def test_the_user_is_found_by_subject_and_issuer(client: TestClient, db) -> None:
    # When
    _post(client, _bearer(_token()))

    # Then
    matched = {clause.left.name: clause.right.value for clause in db.last_query.filters}
    assert matched == {"idp_subject": "sub-1", "idp_source": ISSUER}


@pytest.mark.parametrize(
    "make_token",
    [
        pytest.param(lambda: _token(key=_OTHER_KEY), id="signed by another key"),
        pytest.param(lambda: _token(alg="RS512"), id="another algorithm"),
        pytest.param(_encrypted_token, id="encrypted"),
        pytest.param(lambda: "garbage", id="not a JWT"),
        pytest.param(lambda: _token(exp=time.time() - 120), id="expired"),
        pytest.param(lambda: _token(exp=_MISSING), id="no expiry"),
        pytest.param(lambda: _token(nbf=time.time() + 120), id="not valid yet"),
        pytest.param(lambda: _token(iss="http://localhost:8080/realms/other"), id="other issuer"),
        pytest.param(lambda: _token(aud="manta-client"), id="web app token"),
        pytest.param(lambda: _token(aud=["account", "manta-client"]), id="web app token, list"),
        pytest.param(lambda: _token(aud=_MISSING), id="no audience"),
        pytest.param(lambda: _token(aud=f"{RESOURCE}/"), id="audience with one more character"),
        pytest.param(lambda: _token(typ="ID"), id="ID token"),
        pytest.param(lambda: _token(typ="Refresh"), id="refresh token"),
        pytest.param(lambda: _token(sub=_MISSING), id="no subject"),
    ],
)
def test_a_token_that_is_not_an_mcp_access_token_is_a_401(
    client: TestClient, kc_admin: MagicMock, make_token: Callable[[], str], caplog
) -> None:
    # Given
    token = make_token()

    # When
    response = _post(client, _bearer(token))

    # Then
    assert response.status_code == 401
    assert response.headers["WWW-Authenticate"] == CHALLENGE
    assert "Rejected MCP access token" in caplog.text
    assert token not in caplog.text, "the token itself is not logged"
    kc_admin.get_user.assert_not_called()


@pytest.mark.parametrize("scope", ["openid profile", "mcp:read-more", _MISSING])
def test_a_token_without_the_scope_is_a_403(client: TestClient, scope) -> None:
    # When
    response = _post(client, _bearer(_token(scope=scope)))

    # Then
    assert response.status_code == 403
    assert response.headers["WWW-Authenticate"] == SCOPE_CHALLENGE


def test_a_user_manta_does_not_know_is_a_401(client: TestClient, db) -> None:
    # Given
    db._query_results[User] = None

    # When
    response = _post(client, _bearer(_token()))

    # Then
    assert response.status_code == 401
    assert response.headers["WWW-Authenticate"] == CHALLENGE


def test_a_guest_is_a_403(client: TestClient, user: User) -> None:
    # Given
    user.username = "guest-0123456789abcdef"

    # When
    response = _post(client, _bearer(_token()))

    # Then
    assert response.status_code == 403
    assert "WWW-Authenticate" not in response.headers, "signing in again would not help"


def test_a_disabled_account_is_a_401(client: TestClient, kc_admin: MagicMock) -> None:
    # Given
    kc_admin.get_user.return_value = {"enabled": False}

    # When
    response = _post(client, _bearer(_token()))

    # Then
    assert response.status_code == 401


def test_a_token_is_not_accepted_while_keycloak_cannot_say_the_account_is_enabled(
    client: TestClient, kc_admin: MagicMock
) -> None:
    # Given
    kc_admin.get_user.side_effect = KeycloakConnectionError("down")

    # When
    response = _post(client, _bearer(_token()))

    # Then
    assert response.status_code == 500


def test_keycloak_is_asked_about_an_account_once_for_several_calls(
    client: TestClient, kc_admin: MagicMock
) -> None:
    # When
    for _ in range(2):
        _post(client, _bearer(_token()))

    # Then
    assert kc_admin.get_user.call_count == 1


def test_a_personal_token_still_opens_mcp(client: TestClient, db, user: User) -> None:
    # Given
    _with_a_personal_token(db, user)

    # When
    response = _post(client, _bearer("manta_pat_abc"))

    # Then
    assert response.status_code == 200


@pytest.mark.parametrize(
    "headers",
    [{}, {"Authorization": "Basic YTpi"}, {"Authorization": "Bearer"}, _bearer("manta_pat_abc")],
    ids=["no header", "not Bearer", "no token", "unknown personal token"],
)
@pytest.mark.parametrize(("resource", "challenge"), [(RESOURCE, CHALLENGE), ("", "Bearer")])
def test_every_401_says_how_to_sign_in_when_users_can(
    monkeypatch, client: TestClient, headers: dict[str, str], resource: str, challenge: str
) -> None:
    # Given
    monkeypatch.setenv("MCP_OAUTH_RESOURCE_URL", resource)

    # When
    response = _post(client, headers)

    # Then
    assert (response.status_code, response.headers["WWW-Authenticate"]) == (401, challenge)


def test_without_the_setting_only_personal_tokens_open_mcp(
    monkeypatch, client: TestClient, db, user: User
) -> None:
    # Given
    monkeypatch.setenv("MCP_OAUTH_RESOURCE_URL", "")

    # When
    signed_in = _post(client, _bearer(_token()))
    _with_a_personal_token(db, user)
    personal = _post(client, _bearer("manta_pat_abc"))

    # Then
    assert (signed_in.status_code, signed_in.headers["WWW-Authenticate"]) == (401, "Bearer")
    assert personal.status_code == 200


def test_the_metadata_names_the_server_and_where_to_sign_in(client: TestClient) -> None:
    # When
    response = client.get("/v1/mcp/oauth-protected-resource")

    # Then
    assert response.status_code == 200
    assert response.json() == {
        "resource": RESOURCE,
        "authorization_servers": [ISSUER],
        "scopes_supported": ["mcp:read"],
        "bearer_methods_supported": ["header"],
    }


@pytest.mark.parametrize("off", [{"MCP_ENABLED": "false"}, {"MCP_OAUTH_RESOURCE_URL": ""}])
def test_there_is_no_metadata_when_users_cannot_sign_in(
    monkeypatch, client: TestClient, off: dict[str, str]
) -> None:
    # Given
    for name, value in off.items():
        monkeypatch.setenv(name, value)

    # When / Then
    assert client.get("/v1/mcp/oauth-protected-resource").status_code == 404


def test_an_mcp_token_does_not_open_an_ordinary_route(client: TestClient) -> None:
    # When
    statuses = {
        audience: client.get("/v1/projects", headers=_bearer(_token(aud=audience))).status_code
        for audience in (RESOURCE, "manta-client")
    }

    # Then
    assert statuses == {RESOURCE: 401, "manta-client": 200}
