# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import logging
from unittest.mock import MagicMock
from uuid import uuid4

import pytest
from jwcrypto.jws import InvalidJWSSignature
from jwcrypto.jwt import JWTExpired
from keycloak.exceptions import KeycloakError, KeycloakPostError
from sqlalchemy.exc import OperationalError

from manta.config.keycloak_signing_keys import SigningKeyCache
from manta.entities import User
from manta.services import auth_service
from manta.services.auth_service import AuthService, _authenticate, _forget_active_tokens
from manta.services.errors import AuthenticationError, BackendError
from manta.services.results.authenticated_user_result import AuthenticatedUserResult

ISSUER = "http://localhost:8080/realms/manta"


@pytest.fixture(autouse=True)
def _stub_well_known(mock_kc_client):
    # AuthService compares each token's `iss` against Keycloak's own discovery
    # document rather than reconstructed config, so that's what needs stubbing.
    mock_kc_client.well_known.return_value = {"issuer": ISSUER}
    # Every token's session counts as active unless a test says otherwise.
    mock_kc_client.introspect.return_value = {"active": True}


@pytest.fixture(autouse=True)
def _empty_active_token_cache():
    _forget_active_tokens()
    yield
    _forget_active_tokens()


@pytest.fixture
def mock_signing_keys() -> MagicMock:
    return MagicMock(spec=SigningKeyCache)


def test_authenticate_returns_existing_user(
    mock_db_class, mock_kc_client, mock_signing_keys
) -> None:
    # Given
    existing_user = User(username="alice", idp_subject="abc-123", idp_source=ISSUER)
    existing_user.id = 1
    existing_user.uuid = uuid4()
    mock_db = mock_db_class(query_results={User: existing_user})
    mock_kc_client.decode_token.return_value = {"sub": "abc-123", "iss": ISSUER}

    # When
    user = _authenticate(mock_db, mock_kc_client, mock_signing_keys, "some-token")

    # Then
    assert user == AuthenticatedUserResult(id=1, uuid=existing_user.uuid, username="alice")


def test_authenticate_rejects_unregistered_user(mock_db, mock_kc_client, mock_signing_keys) -> None:
    # Given
    mock_kc_client.decode_token.return_value = {"sub": "abc-123", "iss": ISSUER}

    # When / Then
    with pytest.raises(AuthenticationError):
        _authenticate(mock_db, mock_kc_client, mock_signing_keys, "some-token")


def test_authenticate_rejects_wrong_issuer(mock_db, mock_kc_client, mock_signing_keys) -> None:
    # Given
    mock_kc_client.decode_token.return_value = {
        "sub": "abc-123",
        "iss": "http://evil.example/realms/other",
    }

    # When / Then
    with pytest.raises(AuthenticationError):
        _authenticate(mock_db, mock_kc_client, mock_signing_keys, "some-token")


def test_authenticate_rejects_invalid_token(mock_db, mock_kc_client, mock_signing_keys) -> None:
    # Given
    # ValueError is what jwcrypto actually raises for a malformed/garbage bearer
    # token - not a KeycloakError, but still a client-side authentication failure.
    mock_kc_client.decode_token.side_effect = ValueError("bad token")

    # When / Then
    with pytest.raises(AuthenticationError):
        _authenticate(mock_db, mock_kc_client, mock_signing_keys, "bad-token")


def test_authenticate_wraps_keycloak_error_as_backend_error(
    mock_db, mock_kc_client, mock_signing_keys
) -> None:
    # Given
    mock_kc_client.decode_token.side_effect = KeycloakError("keycloak unavailable")

    # When / Then
    with pytest.raises(BackendError):
        _authenticate(mock_db, mock_kc_client, mock_signing_keys, "some-token")


def test_authenticate_validates_token_with_cached_signing_keys(
    mock_db_class, mock_kc_client, mock_signing_keys
) -> None:
    # Given
    existing_user = User(username="alice", idp_subject="abc-123", idp_source=ISSUER)
    existing_user.id = 1
    existing_user.uuid = uuid4()
    mock_db = mock_db_class(query_results={User: existing_user})
    mock_kc_client.decode_token.return_value = {"sub": "abc-123", "iss": ISSUER}

    # When
    _authenticate(mock_db, mock_kc_client, mock_signing_keys, "some-token")

    # Then
    mock_signing_keys.keys_for.assert_called_once_with("some-token")
    mock_kc_client.decode_token.assert_called_once_with(
        "some-token", validate=True, key=mock_signing_keys.keys_for.return_value
    )


def test_authenticate_wraps_signing_key_fetch_error_as_backend_error(
    mock_db, mock_kc_client, mock_signing_keys
) -> None:
    # Given
    mock_signing_keys.keys_for.side_effect = KeycloakError("keycloak unavailable")

    # When / Then
    with pytest.raises(BackendError):
        _authenticate(mock_db, mock_kc_client, mock_signing_keys, "some-token")


@pytest.mark.parametrize(
    "error", [JWTExpired("token expired"), InvalidJWSSignature("bad signature")]
)
def test_authenticate_rejects_expired_or_forged_token(
    mock_db, mock_kc_client, mock_signing_keys, error
) -> None:
    # Given
    # jwcrypto raises these as JWException, neither a ValueError nor a
    # KeycloakError. They must be a 401, so the frontend refreshes its token.
    mock_kc_client.decode_token.side_effect = error

    # When / Then
    with pytest.raises(AuthenticationError):
        _authenticate(mock_db, mock_kc_client, mock_signing_keys, "some-token")


def test_authenticate_rejects_token_of_logged_out_session(
    mock_db_class, mock_kc_client, mock_signing_keys
) -> None:
    # Given
    existing_user = User(username="alice", idp_subject="abc-123", idp_source=ISSUER)
    mock_db = mock_db_class(query_results={User: existing_user})
    mock_kc_client.decode_token.return_value = {"sub": "abc-123", "iss": ISSUER}
    mock_kc_client.introspect.return_value = {"active": False}

    # When / Then
    with pytest.raises(AuthenticationError):
        _authenticate(mock_db, mock_kc_client, mock_signing_keys, "some-token")


def test_authenticate_wraps_introspection_error_as_backend_error(
    mock_db_class, mock_kc_client, mock_signing_keys
) -> None:
    # Given
    existing_user = User(username="alice", idp_subject="abc-123", idp_source=ISSUER)
    mock_db = mock_db_class(query_results={User: existing_user})
    mock_kc_client.decode_token.return_value = {"sub": "abc-123", "iss": ISSUER}
    mock_kc_client.introspect.side_effect = KeycloakError("keycloak unavailable")

    # When / Then
    with pytest.raises(BackendError):
        _authenticate(mock_db, mock_kc_client, mock_signing_keys, "some-token")


def test_authenticate_asks_keycloak_once_per_token_while_cached(
    mock_db_class, mock_kc_client, mock_signing_keys
) -> None:
    # Given
    existing_user = User(username="alice", idp_subject="abc-123", idp_source=ISSUER)
    existing_user.id = 1
    existing_user.uuid = uuid4()
    mock_db = mock_db_class(query_results={User: existing_user})
    mock_kc_client.decode_token.return_value = {"sub": "abc-123", "iss": ISSUER}

    # When
    _authenticate(mock_db, mock_kc_client, mock_signing_keys, "some-token")
    _authenticate(mock_db, mock_kc_client, mock_signing_keys, "some-token")
    _authenticate(mock_db, mock_kc_client, mock_signing_keys, "other-token")

    # Then
    assert mock_kc_client.introspect.call_count == 2


def test_authenticate_caches_from_before_a_slow_introspection(
    mock_db_class, mock_kc_client, mock_signing_keys, monkeypatch
) -> None:
    # Given
    # A logout can land while introspection is in flight, so the cache window
    # must start when the request starts, not when the slow answer arrives.
    clock = [1000.0]
    monkeypatch.setattr(auth_service.time, "monotonic", lambda: clock[0])
    existing_user = User(username="alice", idp_subject="abc-123", idp_source=ISSUER)
    existing_user.id = 1
    existing_user.uuid = uuid4()
    mock_db = mock_db_class(query_results={User: existing_user})
    mock_kc_client.decode_token.return_value = {"sub": "abc-123", "iss": ISSUER}

    def slow_introspect(token: str) -> dict:
        clock[0] += 2.0
        return {"active": True}

    mock_kc_client.introspect.side_effect = slow_introspect

    # When
    _authenticate(mock_db, mock_kc_client, mock_signing_keys, "some-token")
    clock[0] = 1000.0 + auth_service.ACTIVE_SESSION_CACHE_SECONDS + 1.0
    _authenticate(mock_db, mock_kc_client, mock_signing_keys, "some-token")

    # Then - 31 s after the first request started, Keycloak is asked again
    assert mock_kc_client.introspect.call_count == 2


def _login_service(mock_db, mock_kc_client, example_data=None) -> AuthService:
    mock_kc_client.token.return_value = {
        "access_token": "some-access",
        "expires_in": 300,
        "refresh_token": "some-refresh",
        "refresh_expires_in": 1800,
        "token_type": "Bearer",
    }
    mock_kc_client.decode_token.return_value = {
        "sub": "abc-123",
        "iss": ISSUER,
        "preferred_username": "alice",
    }
    return AuthService(
        db=mock_db, kc_client=mock_kc_client, example_data=example_data or MagicMock()
    )


def test_login_creates_user_from_token_claims_on_first_login(mock_db, mock_kc_client) -> None:
    # Given
    example_data = MagicMock()
    service = _login_service(mock_db, mock_kc_client, example_data)

    # When - the username typed differs from the one the IdP knows
    result = service.login("Alice", "secret")

    # Then
    (user,) = [call.args[0] for call in mock_db.add.call_args_list]
    assert user.username == "alice"
    assert user.idp_subject == "abc-123"
    assert user.idp_source == ISSUER
    example_data.create_project.assert_called_once_with(owner_id=user.id)
    assert result.access_token == "some-access"  # noqa: S105 It's not a password
    assert result.refresh_token == "some-refresh"  # noqa: S105 It's not a password


def test_login_creates_no_example_project_when_disabled(
    mock_db, mock_kc_client, monkeypatch
) -> None:
    # Given
    monkeypatch.setenv("EXAMPLE_PROJECT_FOR_NEW_USERS", "false")
    example_data = MagicMock()
    service = _login_service(mock_db, mock_kc_client, example_data)

    # When
    service.login("alice", "secret")

    # Then
    mock_db.add.assert_called_once()
    example_data.create_project.assert_not_called()


def test_login_does_not_recreate_existing_user(mock_db_class, mock_kc_client) -> None:
    # Given
    existing_user = User(username="alice", idp_subject="abc-123", idp_source=ISSUER)
    mock_db = mock_db_class(query_results={User: existing_user})
    example_data = MagicMock()
    service = _login_service(mock_db, mock_kc_client, example_data)

    # When
    service.login("alice", "secret")

    # Then
    mock_db.add.assert_not_called()
    example_data.create_project.assert_not_called()


def test_login_updates_username_renamed_in_the_idp(mock_db_class, mock_kc_client) -> None:
    # Given
    existing_user = User(username="alice-old", idp_subject="abc-123", idp_source=ISSUER)
    mock_db = mock_db_class(query_results={User: existing_user})
    service = _login_service(mock_db, mock_kc_client)

    # When
    service.login("alice", "secret")

    # Then
    assert existing_user.username == "alice"
    mock_db.commit.assert_called_once()
    mock_db.add.assert_not_called()


def test_login_rejects_invalid_credentials(mock_db, mock_kc_client) -> None:
    # Given - Keycloak's response to a wrong username or password
    mock_kc_client.token.side_effect = KeycloakPostError(
        error_message="invalid_grant",
        response_code=400,
        response_body=b'{"error":"invalid_grant","error_description":"Invalid user credentials"}',
    )

    # When / Then
    with pytest.raises(AuthenticationError):
        AuthService(db=mock_db, kc_client=mock_kc_client).login("manta-admin", "wrong")
    mock_db.add.assert_not_called()


def test_login_wraps_other_keycloak_post_errors_as_backend_error(mock_db, mock_kc_client) -> None:
    # Given - e.g. a misconfigured client secret
    mock_kc_client.token.side_effect = KeycloakPostError(
        error_message="unauthorized_client",
        response_code=401,
        response_body=b'{"error":"unauthorized_client"}',
    )

    # When / Then
    with pytest.raises(BackendError):
        AuthService(db=mock_db, kc_client=mock_kc_client).login("manta-admin", "manta-admin")


def test_refresh_returns_new_tokens(mock_db, mock_kc_client) -> None:
    # Given
    mock_kc_client.refresh_token.return_value = {
        "access_token": "new-access",
        "expires_in": 300,
        "refresh_token": "new-refresh",
        "refresh_expires_in": 1800,
        "token_type": "Bearer",
    }

    # When
    result = AuthService(db=mock_db, kc_client=mock_kc_client).refresh("old-refresh")

    # Then
    mock_kc_client.refresh_token.assert_called_once_with("old-refresh")
    assert result.access_token == "new-access"  # noqa: S105 It's not a password
    assert result.refresh_token == "new-refresh"  # noqa: S105 It's not a password
    assert result.expires_in == 300
    assert result.refresh_expires_in == 1800


def _refresh_service(mock_db, mock_kc_client) -> AuthService:
    mock_kc_client.refresh_token.return_value = {
        "access_token": "new-access",
        "expires_in": 300,
        "refresh_token": "new-refresh",
        "refresh_expires_in": 1800,
        "token_type": "Bearer",
    }
    mock_kc_client.decode_token.return_value = {
        "sub": "abc-123",
        "iss": ISSUER,
        "preferred_username": "alice",
    }
    return AuthService(db=mock_db, kc_client=mock_kc_client)


def test_refresh_updates_username_renamed_in_the_idp(mock_db_class, mock_kc_client) -> None:
    # Given
    existing_user = User(username="alice-old", idp_subject="abc-123", idp_source=ISSUER)
    mock_db = mock_db_class(query_results={User: existing_user})
    service = _refresh_service(mock_db, mock_kc_client)

    # When
    service.refresh("old-refresh")

    # Then
    mock_kc_client.decode_token.assert_called_once_with("new-access", validate=False)
    assert existing_user.username == "alice"
    mock_db.commit.assert_called_once()
    mock_db.add.assert_not_called()


def test_refresh_keeps_the_username_of_an_unchanged_user(mock_db_class, mock_kc_client) -> None:
    # Given
    existing_user = User(username="alice", idp_subject="abc-123", idp_source=ISSUER)
    mock_db = mock_db_class(query_results={User: existing_user})
    service = _refresh_service(mock_db, mock_kc_client)

    # When
    service.refresh("old-refresh")

    # Then
    assert existing_user.username == "alice"
    mock_db.add.assert_not_called()


def test_refresh_does_not_create_an_unknown_user(mock_db, mock_kc_client) -> None:
    # Given - a valid Keycloak session whose manta user does not exist
    service = _refresh_service(mock_db, mock_kc_client)

    # When
    result = service.refresh("old-refresh")

    # Then - only login creates users
    assert result.access_token == "new-access"  # noqa: S105 It's not a password
    mock_db.add.assert_not_called()
    mock_db.commit.assert_not_called()


def test_refresh_returns_new_tokens_when_the_sync_fails(mock_db_class, mock_kc_client) -> None:
    # Given - the database fails while saving a username renamed in the IdP
    existing_user = User(username="alice-old", idp_subject="abc-123", idp_source=ISSUER)
    mock_db = mock_db_class(query_results={User: existing_user})
    mock_db.commit.side_effect = OperationalError("UPDATE users", {}, Exception("down"))
    mock_db.rollback = MagicMock()
    service = _refresh_service(mock_db, mock_kc_client)

    # When
    result = service.refresh("old-refresh")

    # Then - Keycloak may have revoked the old refresh token, so the new ones must get out
    assert result.access_token == "new-access"  # noqa: S105 It's not a password
    assert result.refresh_token == "new-refresh"  # noqa: S105 It's not a password
    mock_db.rollback.assert_called_once()


def test_refresh_rejects_invalid_refresh_token(mock_db, mock_kc_client) -> None:
    # Given - Keycloak's response to a garbage, expired or revoked refresh token
    mock_kc_client.refresh_token.side_effect = KeycloakPostError(
        error_message="invalid_grant",
        response_code=400,
        response_body=b'{"error":"invalid_grant","error_description":"Invalid refresh token"}',
    )

    # When / Then
    with pytest.raises(AuthenticationError):
        AuthService(db=mock_db, kc_client=mock_kc_client).refresh("bad-refresh")


def test_refresh_wraps_other_keycloak_post_errors_as_backend_error(mock_db, mock_kc_client) -> None:
    # Given - e.g. a misconfigured client secret
    mock_kc_client.refresh_token.side_effect = KeycloakPostError(
        error_message="invalid_client",
        response_code=401,
        response_body=b'{"error":"invalid_client"}',
    )

    # When / Then
    with pytest.raises(BackendError):
        AuthService(db=mock_db, kc_client=mock_kc_client).refresh("some-refresh")


def test_logout_ends_the_keycloak_session(mock_db, mock_kc_client) -> None:
    # Given - python-keycloak turns Keycloak's `204 No Content` into {}
    mock_kc_client.logout.return_value = {}

    # When
    AuthService(db=mock_db, kc_client=mock_kc_client).logout("some-refresh")

    # Then
    mock_kc_client.logout.assert_called_once_with("some-refresh")


def test_logout_rejects_invalid_refresh_token(mock_db, mock_kc_client) -> None:
    # Given - Keycloak's response to a garbage refresh token
    mock_kc_client.logout.side_effect = KeycloakPostError(
        error_message="invalid_grant",
        response_code=400,
        response_body=b'{"error":"invalid_grant","error_description":"Invalid refresh token"}',
    )

    # When / Then
    with pytest.raises(AuthenticationError):
        AuthService(db=mock_db, kc_client=mock_kc_client).logout("bad-refresh")


def _guest_service(mock_db, mock_kc_client, kc_admin=None, example_data=None) -> AuthService:
    mock_kc_client.token.return_value = {
        "access_token": "guest-access",
        "expires_in": 300,
        "refresh_token": "guest-refresh",
        "refresh_expires_in": 1800,
        "token_type": "Bearer",
    }
    if kc_admin is None:
        kc_admin = MagicMock()
        kc_admin.create_user.return_value = "kc-guest-id"
    return AuthService(
        db=mock_db,
        kc_client=mock_kc_client,
        example_data=example_data or MagicMock(),
        kc_admin=kc_admin,
    )


def test_login_as_guest_creates_keycloak_and_manta_users_and_returns_tokens(
    mock_db, mock_kc_client
) -> None:
    # Given
    kc_admin = MagicMock()
    kc_admin.create_user.return_value = "kc-guest-id"
    example_data = MagicMock()
    service = _guest_service(mock_db, mock_kc_client, kc_admin, example_data)

    # When
    result = service.login_as_guest()

    # Then - the Keycloak user is logged in with the credentials it was created with
    (payload,) = kc_admin.create_user.call_args.args
    assert payload["username"].startswith("guest-")
    assert payload["enabled"] is True
    (credential,) = payload["credentials"]
    mock_kc_client.token.assert_called_once_with(payload["username"], credential["value"])

    # ...and a manta user is linked to that Keycloak identity
    (user,) = [call.args[0] for call in mock_db.add.call_args_list]
    assert user.username == payload["username"]
    assert user.idp_subject == "kc-guest-id"
    assert user.idp_source == ISSUER
    example_data.create_project.assert_called_once_with(owner_id=user.id)

    assert result.access_token == "guest-access"  # noqa: S105 It's not a password
    assert result.refresh_token == "guest-refresh"  # noqa: S105 It's not a password


def test_login_as_guest_uses_a_new_identity_each_time(mock_db, mock_kc_client) -> None:
    # Given
    kc_admin = MagicMock()
    kc_admin.create_user.return_value = "kc-guest-id"
    service = _guest_service(mock_db, mock_kc_client, kc_admin)

    # When
    service.login_as_guest()
    service.login_as_guest()

    # Then
    first, second = [call.args[0] for call in kc_admin.create_user.call_args_list]
    assert first["username"] != second["username"]
    assert first["credentials"][0]["value"] != second["credentials"][0]["value"]


def test_login_as_guest_wraps_admin_api_errors_as_backend_error(mock_db, mock_kc_client) -> None:
    # Given - e.g. manta's admin credentials are wrong
    kc_admin = MagicMock()
    kc_admin.create_user.side_effect = KeycloakError("401: invalid_grant", response_code=401)
    service = _guest_service(mock_db, mock_kc_client, kc_admin)

    # When / Then
    with pytest.raises(BackendError):
        service.login_as_guest()
    mock_db.add.assert_not_called()


def test_login_as_guest_deletes_keycloak_user_when_login_fails(mock_db, mock_kc_client) -> None:
    # Given
    kc_admin = MagicMock()
    kc_admin.create_user.return_value = "kc-guest-id"
    service = _guest_service(mock_db, mock_kc_client, kc_admin)
    mock_kc_client.token.side_effect = KeycloakPostError(
        error_message="unauthorized_client", response_code=401, response_body=b"{}"
    )

    # When / Then
    with pytest.raises(BackendError):
        service.login_as_guest()
    kc_admin.delete_user.assert_called_once_with("kc-guest-id")
    mock_db.add.assert_not_called()


def _usage_lines(caplog: pytest.LogCaptureFixture) -> list[str]:
    return [record.getMessage() for record in caplog.records if record.name == "manta.usage"]


def test_login_counts_a_login_without_naming_the_user(mock_db, mock_kc_client, caplog) -> None:
    # Given
    service = _login_service(mock_db, mock_kc_client)

    # When
    with caplog.at_level(logging.INFO, logger="manta.usage"):
        service.login("Alice", "pw")

    # Then
    assert _usage_lines(caplog) == ["usage event=login kind=user"], "no username in the line"


def test_login_counts_a_failed_login(mock_db, mock_kc_client, caplog) -> None:
    # Given - Keycloak's response to a wrong username or password
    mock_kc_client.token.side_effect = KeycloakPostError(
        error_message="invalid_grant",
        response_code=400,
        response_body=b'{"error":"invalid_grant","error_description":"Invalid user credentials"}',
    )

    # When
    with caplog.at_level(logging.INFO, logger="manta.usage"), pytest.raises(AuthenticationError):
        AuthService(db=mock_db, kc_client=mock_kc_client).login("manta-admin", "pw")

    # Then
    assert _usage_lines(caplog) == ["usage event=login_failed"], "no username in the line"


def test_login_as_guest_counts_a_guest_login(mock_db, mock_kc_client, caplog) -> None:
    # Given
    service = _guest_service(mock_db, mock_kc_client)

    # When
    with caplog.at_level(logging.INFO, logger="manta.usage"):
        service.login_as_guest()

    # Then
    assert _usage_lines(caplog) == ["usage event=login kind=guest"], "no guest name in the line"


def test_login_stores_when_the_user_signed_in(mock_db_class, mock_kc_client) -> None:
    # Given
    existing_user = User(username="alice", idp_subject="abc-123", idp_source=ISSUER)
    mock_db = mock_db_class(query_results={User: existing_user})

    # When
    _login_service(mock_db, mock_kc_client).login("alice", "pw")

    # Then
    assert existing_user.last_login_at is not None, "a login sets last_login_at"
    assert existing_user.last_seen_at == existing_user.last_login_at, "a login counts as seen"
    mock_db.commit.assert_called()


def test_login_as_guest_stores_when_the_guest_signed_in(mock_db, mock_kc_client) -> None:
    # When
    _guest_service(mock_db, mock_kc_client).login_as_guest()

    # Then
    (user,) = [call.args[0] for call in mock_db.add.call_args_list]
    assert user.last_login_at is not None, "a guest login sets last_login_at"
    assert user.last_seen_at == user.last_login_at, "a guest login counts as seen"


def test_refresh_stores_that_the_user_was_seen_but_not_a_login(
    mock_db_class, mock_kc_client
) -> None:
    # Given
    existing_user = User(username="alice", idp_subject="abc-123", idp_source=ISSUER)
    mock_db = mock_db_class(query_results={User: existing_user})
    mock_kc_client.refresh_token.return_value = mock_kc_client.token.return_value = {
        "access_token": "new-access",
        "expires_in": 300,
        "refresh_token": "new-refresh",
        "refresh_expires_in": 1800,
    }
    mock_kc_client.decode_token.return_value = {
        "sub": "abc-123",
        "iss": ISSUER,
        "preferred_username": "alice",
    }

    # When
    AuthService(db=mock_db, kc_client=mock_kc_client).refresh("old-refresh")

    # Then
    assert existing_user.last_seen_at is not None, "a refresh sets last_seen_at"
    assert existing_user.last_login_at is None, "a refresh is not a login"
