# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import hashlib
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from unittest.mock import MagicMock
from uuid import uuid4

import pytest
from fastapi import HTTPException
from keycloak import KeycloakAdmin
from keycloak.exceptions import KeycloakConnectionError, KeycloakGetError

from manta.entities import PersonalToken, User
from manta.services.errors import AuthenticationError, AuthorizationError, BackendError
from manta.services.personal_token_service import (
    LAST_USED_PRECISION,
    MAX_ACTIVE_TOKENS,
    TOKEN_LIFETIME,
    PersonalTokenService,
    forget_enabled_accounts,
)
from manta.services.results.authenticated_user_result import AuthenticatedUserResult


@pytest.fixture(autouse=True)
def _no_remembered_accounts() -> Iterator[None]:
    forget_enabled_accounts()
    yield
    forget_enabled_accounts()


def _user(username: str = "alice") -> AuthenticatedUserResult:
    return AuthenticatedUserResult(id=1, uuid=uuid4(), username=username)


def _token(last_used_at: datetime | None = None) -> PersonalToken:
    token = PersonalToken(
        user_id=1,
        name="Laptop",
        token_hash="hash",  # noqa: S106 - not a password
        token_end="wxyz",  # noqa: S106 - not a password
        can_propose=False,
        expires_at=datetime.now(UTC) + TOKEN_LIFETIME,
        last_used_at=last_used_at,
    )
    token.id = 7
    token.uuid = uuid4()
    token.created_at = datetime.now(UTC)
    return token


def _service(mock_db_class, tokens=None, account=None, changes_enabled=False) -> tuple:
    user = User(username="alice", idp_subject="sub-1", idp_source="idp")
    user.id = 1
    user.uuid = uuid4()
    db = mock_db_class({PersonalToken: tokens, User: user})
    kc_admin = MagicMock(spec=KeycloakAdmin)
    if isinstance(account, Exception):
        kc_admin.get_user.side_effect = account
    else:
        kc_admin.get_user.return_value = account or {"enabled": True}
    service = PersonalTokenService(db=db, kc_admin=kc_admin, changes_enabled=changes_enabled)
    return service, db, kc_admin


def test_a_new_token_is_returned_once_and_stored_only_as_a_hash(mock_db_class) -> None:
    # Given
    service, db, _ = _service(mock_db_class)

    # When
    created = service.create_token("Laptop", _user())

    # Then
    [stored] = [call.args[0] for call in db.add.call_args_list]
    assert created.token.startswith("manta_pat_")
    assert stored.token_hash == hashlib.sha256(created.token.encode()).hexdigest()
    assert created.token not in vars(stored).values(), "the token itself is not stored"
    assert created.token.endswith(created.token_end)


def test_a_token_lasts_one_day(mock_db_class) -> None:
    # Given
    service, _, _ = _service(mock_db_class)

    # When
    created = service.create_token("Laptop", _user())

    # Then
    remaining = created.expires_at - datetime.now(UTC)
    assert timedelta(days=6, hours=23, minutes=59) < remaining <= timedelta(days=7)


def test_a_guest_cannot_create_a_token(mock_db_class) -> None:
    # Given
    service, db, _ = _service(mock_db_class)

    # When/Then
    with pytest.raises(AuthorizationError):
        service.create_token("Laptop", _user("guest-0123456789abcdef"))
    db.add.assert_not_called()


def test_a_name_that_only_starts_like_a_guests_can_create_a_token(mock_db_class) -> None:
    # Given
    service, _, _ = _service(mock_db_class)

    # When/Then
    assert service.create_token("Laptop", _user("guest-lecturer")).token


def test_one_token_over_the_limit_is_a_409(mock_db_class) -> None:
    # Given
    service, db, _ = _service(mock_db_class, [_token() for _ in range(MAX_ACTIVE_TOKENS)])

    # When/Then
    with pytest.raises(HTTPException) as error:
        service.create_token("Laptop", _user())
    assert error.value.status_code == 409
    db.add.assert_not_called()


def test_authenticating_names_the_owner_and_the_token(mock_db_class) -> None:
    # Given
    token = _token()
    service, _, _ = _service(mock_db_class, token)

    # When
    caller = service.authenticate("any")

    # Then
    assert (caller.user.id, caller.user.username) == (1, "alice")
    assert (caller.token_uuid, caller.token_name) == (token.uuid, "Laptop")
    assert caller.can_propose is False


def test_a_token_may_propose_only_when_asked_for_and_ai_changes_are_on(mock_db_class) -> None:
    # Given
    on, _, _ = _service(mock_db_class, changes_enabled=True)
    off, off_db, _ = _service(mock_db_class)

    # When
    created = [
        on.create_token("Laptop", _user()).can_propose,
        on.create_token("Laptop", _user(), can_propose=True).can_propose,
        off.create_token("Laptop", _user()).can_propose,
    ]
    off_db.add.reset_mock()
    with pytest.raises(HTTPException) as error:
        off.create_token("Laptop", _user(), can_propose=True)

    # Then
    assert created == [False, True, False]
    assert error.value.status_code == 422
    off_db.add.assert_not_called()


def test_authenticating_says_that_the_token_may_propose(mock_db_class) -> None:
    # Given
    token = _token()
    token.can_propose = True

    # When
    caller = _service(mock_db_class, token)[0].authenticate("any")

    # Then
    assert caller.can_propose is True


def test_an_unknown_token_is_a_401_and_does_not_ask_keycloak(mock_db_class) -> None:
    # Given
    service, _, kc_admin = _service(mock_db_class, None)

    # When/Then
    with pytest.raises(AuthenticationError):
        service.authenticate("any")
    kc_admin.get_user.assert_not_called()


@pytest.mark.parametrize(
    "account", [{"enabled": False}, KeycloakGetError("gone", response_code=404)]
)
def test_a_disabled_or_deleted_account_is_a_401(mock_db_class, account) -> None:
    # Given
    service, _, _ = _service(mock_db_class, _token(), account)

    # When/Then
    with pytest.raises(AuthenticationError):
        service.authenticate("any")


@pytest.mark.parametrize(
    "failure", [KeycloakConnectionError("down"), KeycloakGetError("broken", response_code=503)]
)
def test_a_token_is_not_accepted_while_keycloak_cannot_answer(mock_db_class, failure) -> None:
    # Given
    service, _, _ = _service(mock_db_class, _token(), failure)

    # When/Then
    with pytest.raises(BackendError):
        service.authenticate("any")


def test_keycloak_is_asked_once_for_several_calls(mock_db_class) -> None:
    # Given
    service, _, kc_admin = _service(mock_db_class, _token())

    # When
    service.authenticate("any")
    service.authenticate("any")

    # Then
    assert kc_admin.get_user.call_count == 1


def test_the_last_use_is_written_at_most_once_per_precision(mock_db_class) -> None:
    # Given
    recent = datetime.now(UTC) - LAST_USED_PRECISION / 2
    old = datetime.now(UTC) - LAST_USED_PRECISION * 2
    recently_used, long_unused = _token(recent), _token(old)

    # When
    for token in (recently_used, long_unused):
        _service(mock_db_class, token)[0].authenticate("any")

    # Then
    assert recently_used.last_used_at == recent
    assert long_unused.last_used_at > old
