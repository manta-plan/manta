# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import hashlib
import logging
import re
import secrets
import threading
import time
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from typing import Any

from fastapi import Depends
from fastapi.security import OAuth2PasswordBearer
from jwcrypto.common import JWException
from keycloak import KeycloakAdmin, KeycloakConnectionError, KeycloakOpenID
from keycloak.exceptions import KeycloakError
from keycloak.keycloak_openid import KeycloakAuthenticationError
from keycloak.openid_connection import KeycloakPostError
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from manta.config.database_config import get_db_session
from manta.config.example_data_config import example_project_for_new_users_enabled
from manta.config.keycloak_config import (
    get_keycloak_admin,
    get_keycloak_openid,
    get_signing_keys,
    well_known,
)
from manta.config.keycloak_signing_keys import SigningKeyCache
from manta.entities import User
from manta.services.errors import AuthenticationError, BackendError
from manta.services.example_data_service import ExampleDataService
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.login_result import LoginResult
from manta.usage import record_usage

logger = logging.getLogger(__name__)

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="v1/auth/login")

GUEST_USERNAME_PREFIX = "guest-"
# Keycloak requires an email on our realm's user profile. `.invalid` is reserved
# (RFC 2606), so no mail can ever be delivered to a guest's made-up address.
GUEST_EMAIL_DOMAIN = "guest.manta.invalid"

_GUEST_USERNAME = re.compile(rf"{GUEST_USERNAME_PREFIX}[0-9a-f]{{16}}")


def is_guest(username: str) -> bool:
    """Whether `username` is one that `AuthService.login_as_guest` makes."""
    return _GUEST_USERNAME.fullmatch(username) is not None


# User fields that cache an IdP claim, refreshed on login and on token refresh.
_SYNCED_CLAIMS = {"username": "preferred_username"}


def find_user_by_credentials(db: Session, idp_subject: str, idp_source: str) -> User | None:
    return (
        db.query(User)
        .filter(User.idp_subject == idp_subject, User.idp_source == idp_source)
        .one_or_none()
    )


# How long a "still active" answer from Keycloak is trusted for one access token.
# A token whose session was logged out keeps working for at most this long, in
# exchange for asking Keycloak once per token per window instead of per request.
ACTIVE_SESSION_CACHE_SECONDS = 30.0
_MAX_CACHED_TOKENS = 10_000

_active_tokens: dict[str, float] = {}
_active_tokens_lock = threading.Lock()


def _token_key(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _is_known_active(token: str) -> bool:
    now = time.monotonic()
    with _active_tokens_lock:
        expires_at = _active_tokens.get(_token_key(token))
        return expires_at is not None and expires_at > now


def _remember_active(token: str, expires_at: float) -> None:
    # `expires_at` comes from a clock reading taken before introspection, so a
    # slow answer can't push the window past ACTIVE_SESSION_CACHE_SECONDS after
    # a logout that happened while the request was in flight.
    now = time.monotonic()
    with _active_tokens_lock:
        if len(_active_tokens) >= _MAX_CACHED_TOKENS:
            for key in [k for k, deadline in _active_tokens.items() if deadline <= now]:
                del _active_tokens[key]
            if len(_active_tokens) >= _MAX_CACHED_TOKENS:
                _active_tokens.clear()
        _active_tokens[_token_key(token)] = expires_at


def _forget_active_tokens() -> None:
    with _active_tokens_lock:
        _active_tokens.clear()


def _check_session_active(kc_client: KeycloakOpenID, token: str) -> None:
    # The signature and expiry alone can't show a logout: Keycloak ends the
    # session, but the access token stays validly signed until it expires. Token
    # introspection asks Keycloak whether the token's session is still active.
    if _is_known_active(token):
        return
    expires_at = time.monotonic() + ACTIVE_SESSION_CACHE_SECONDS
    try:
        introspection = kc_client.introspect(token)
    except KeycloakError as e:
        raise BackendError from e
    if introspection.get("active") is not True:
        raise AuthenticationError(detail="session is no longer active")
    _remember_active(token, expires_at)


def decode_realm_token(
    kc_client: KeycloakOpenID, signing_keys: SigningKeyCache, token: str, **jwt_options: Any
) -> dict[str, Any]:
    """The claims of a token our realm signed, that is not expired and names the realm as
    its issuer. The audience is left to the caller. `jwt_options` go to jwcrypto's `JWT`."""
    try:
        claims = kc_client.decode_token(
            token, validate=True, key=signing_keys.keys_for(token), **jwt_options
        )
    except (KeycloakAuthenticationError, ValueError, JWException) as e:
        # ValueError: jwcrypto raises this (not a KeycloakError) for input
        # that isn't even well-formed JWT/JWS, e.g. a garbage bearer token.
        # JWException: jwcrypto's base error for a well-formed token it rejects,
        # e.g. JWTExpired or a bad signature. Without it these became a 500, and
        # the frontend only refreshes its token on a 401.
        raise AuthenticationError from e
    except KeycloakError as e:  # catch-all for non-user errors
        raise BackendError from e

    # decode_token(validate=True) checks the signature (via JWKS) and exp/nbf,
    # but NOT iss or aud - check iss explicitly against our single known realm.
    expected_issuer = well_known(kc_client)["issuer"]
    if claims.get("iss") != expected_issuer:
        raise AuthenticationError(
            detail=f"unexpected issuer: got {claims.get('iss')!r}, expected {expected_issuer!r}"
        )
    return claims


def _authenticate(
    db: Session, kc_client: KeycloakOpenID, signing_keys: SigningKeyCache, token: str
) -> AuthenticatedUserResult:
    claims = decode_realm_token(kc_client, signing_keys, token)
    # aud isn't checked here: manta-client's audience mapper (manta-realm.json)
    # puts the client in every access token's aud, and the introspection in
    # _check_session_active reports a token active only when its aud names
    # manta-client, so that check covers it.
    _check_session_active(kc_client, token)

    user = find_user_by_credentials(db, claims["sub"], claims["iss"])
    if user is None:
        raise AuthenticationError(detail="user is not registered")

    return AuthenticatedUserResult(id=user.id, uuid=user.uuid, username=user.username)


def authenticated_user(
    db: Session = Depends(get_db_session),
    kc_client: KeycloakOpenID = Depends(get_keycloak_openid),
    signing_keys: SigningKeyCache = Depends(get_signing_keys),
    token: str = Depends(oauth2_scheme),
) -> AuthenticatedUserResult:
    try:
        return _authenticate(db, kc_client, signing_keys, token)
    except AuthenticationError as e:
        logger.warning("Rejected token: %s", e)
        raise


def access_token_expiry(kc_client: KeycloakOpenID, token: str) -> float:
    """When `token` expires, in seconds since the epoch. Only for a token that
    `authenticated_user` accepted: its claims are read here without a second check."""
    return float(kc_client.decode_token(token, validate=False)["exp"])


class AuthService:
    def __init__(
        self,
        db: Session = Depends(get_db_session),
        kc_client: KeycloakOpenID = Depends(get_keycloak_openid),
        example_data: ExampleDataService = Depends(),
        kc_admin: KeycloakAdmin = Depends(get_keycloak_admin),
    ) -> None:
        self.db = db
        self.kc_client = kc_client
        self.example_data = example_data
        self.kc_admin = kc_admin

    def login(self, username: str, password: str) -> LoginResult:
        try:
            with _translate_keycloak_errors():
                token = self.kc_client.token(username, password)
                # Keycloak issued this token to us directly, so its claims need no validation.
                claims = self.kc_client.decode_token(token["access_token"], validate=False)
        except AuthenticationError:
            record_usage("login_failed")
            raise
        user = self._find_or_create_user(
            claims.get("preferred_username", username), claims["sub"], claims["iss"]
        )
        self._sync_with_idp_and_mark_seen(user, claims, signed_in=True)
        record_usage("login", kind="user")
        return LoginResult(
            access_token=token["access_token"],
            expires_in=token["expires_in"],
            refresh_token=token["refresh_token"],
            refresh_expires_in=token["refresh_expires_in"],
        )

    def refresh(self, refresh_token: str) -> LoginResult:
        with _translate_keycloak_errors():
            token = self.kc_client.refresh_token(refresh_token)
            # Keycloak issued this token to us directly, so its claims need no validation.
            claims = self.kc_client.decode_token(token["access_token"], validate=False)
        # A session can outlive many logins, so a rename in the IdP has to be
        # picked up here too. Only login creates users: an unknown one is left
        # for the authenticated routes to reject.
        try:
            user = find_user_by_credentials(self.db, claims["sub"], claims["iss"])
            if user is not None:
                self._sync_with_idp_and_mark_seen(user, claims, signed_in=False)
        except SQLAlchemyError:
            # Keycloak has already issued the new tokens, and may have revoked the
            # old refresh token, so they must reach the caller: losing them would
            # end the session. The next refresh or login retries the sync.
            logger.exception("Could not sync user %s with the IdP on refresh", claims["sub"])
            self.db.rollback()
        # Keycloak issues a new refresh token on every refresh. Callers must
        # replace the one they hold: if the realm's "Revoke Refresh Token"
        # setting is turned on, the old one stops working after one use.
        return LoginResult(
            access_token=token["access_token"],
            expires_in=token["expires_in"],
            refresh_token=token["refresh_token"],
            refresh_expires_in=token["refresh_expires_in"],
        )

    def logout(self, refresh_token: str) -> None:
        # Ends the Keycloak session the refresh token belongs to, so neither it
        # nor any other refresh token from that session can be used again.
        # Access tokens from that session are refused too, once introspection
        # sees the session has ended: at most ACTIVE_SESSION_CACHE_SECONDS later
        # on a process that recently accepted them, immediately on any other.
        # Keycloak accepts a token whose session has already ended, so logging
        # out twice is not an error.
        with _translate_keycloak_errors():
            self.kc_client.logout(refresh_token)

    def login_as_guest(self) -> LoginResult:
        """Creates a throwaway account and logs it in, so people can try manta
        without signing up.

        The guest is a real Keycloak user with a random username and password,
        so its tokens are ordinary Keycloak tokens: refresh, logout and every
        authenticated route work for it unchanged. The password is never shown
        to anyone, so once the guest's session ends the account can't be
        logged in to again.
        """
        username = f"{GUEST_USERNAME_PREFIX}{secrets.token_hex(8)}"
        password = secrets.token_urlsafe(32)

        with _translate_keycloak_admin_errors():
            idp_subject = self.kc_admin.create_user(
                {
                    "username": username,
                    "email": f"{username}@{GUEST_EMAIL_DOMAIN}",
                    "emailVerified": True,
                    "enabled": True,
                    "credentials": [{"type": "password", "value": password, "temporary": False}],
                }
            )

        try:
            with _translate_keycloak_errors():
                token = self.kc_client.token(username, password)
                idp_source = well_known(self.kc_client)["issuer"]
            user = self._create_user(username, idp_subject, idp_source)
            self._mark_seen(user, signed_in=True)
        except Exception:
            # Don't leave behind a Keycloak account nobody can use.
            self._delete_keycloak_user(idp_subject)
            raise

        record_usage("login", kind="guest")
        return LoginResult(
            access_token=token["access_token"],
            expires_in=token["expires_in"],
            refresh_token=token["refresh_token"],
            refresh_expires_in=token["refresh_expires_in"],
        )

    def _find_or_create_user(self, username: str, idp_subject: str, idp_source: str) -> User:
        user = find_user_by_credentials(self.db, idp_subject, idp_source)
        if user is None:
            # Access is gated in Keycloak alone: every identity it authenticates
            # gets a Manta user.
            user = self._create_user(username, idp_subject, idp_source)
        return user

    def _sync_with_idp_and_mark_seen(
        self, user: User, claims: dict[str, Any], *, signed_in: bool
    ) -> None:
        """Copies the claims the user caches onto `user` and stores them together with
        the times `_mark_seen` sets. The copy has no method of its own, so that no caller
        can make it without the commit that saves it."""
        for field, claim in _SYNCED_CLAIMS.items():
            value = claims.get(claim)
            if value is not None and getattr(user, field) != value:
                setattr(user, field, value)
        self._mark_seen(user, signed_in=signed_in)

    def _mark_seen(self, user: User, *, signed_in: bool) -> None:
        """Stores that `user` is using the app now, and that they signed in now when
        `signed_in`. The two times are what the active users are counted from."""
        now = datetime.now(UTC)
        user.last_seen_at = now
        if signed_in:
            user.last_login_at = now
        self.db.commit()

    def _create_user(self, username: str, idp_subject: str, idp_source: str) -> User:
        user = self._add_user(username, idp_subject, idp_source)
        if example_project_for_new_users_enabled():
            self.example_data.create_project(owner_id=user.id)
        return user

    def _add_user(self, username: str, idp_subject: str, idp_source: str) -> User:
        user = User(username=username, idp_subject=idp_subject, idp_source=idp_source)
        self.db.add(user)
        self.db.commit()
        logger.info("Registered new user %r (uuid=%s)", user.username, user.uuid)
        return user

    def _delete_keycloak_user(self, idp_subject: str) -> None:
        try:
            self.kc_admin.delete_user(idp_subject)
        except KeycloakError:
            logger.exception("Could not delete orphaned guest %s from Keycloak", idp_subject)


@contextmanager
def _translate_keycloak_errors() -> Iterator[None]:
    # Maps python-keycloak errors from calls made with user credentials or a
    # refresh token (login, refresh, logout) onto manta's error types.
    try:
        yield
    except KeycloakAuthenticationError as request_error:  # authentication failed, keycloak side
        raise AuthenticationError from request_error
    except KeycloakPostError as post_error:
        # Keycloak rejects wrong credentials, and invalid, expired or revoked
        # refresh tokens, with `400 invalid_grant`, which python-keycloak
        # raises as a generic KeycloakPostError.
        if _is_invalid_grant(post_error):
            raise AuthenticationError from post_error
        raise BackendError from post_error
    except (
        KeycloakConnectionError
    ) as transient_error:  # Transient or configuration-based connection error
        raise BackendError from transient_error
    except (TypeError, AttributeError) as config_error:  # configuration-based connection error
        raise BackendError from config_error


@contextmanager
def _translate_keycloak_admin_errors() -> Iterator[None]:
    # Admin API calls are made with manta's own admin credentials, never the
    # caller's, so any failure - including Keycloak rejecting those
    # credentials - is a backend problem, not the caller's.
    try:
        yield
    except (KeycloakError, TypeError, AttributeError) as error:
        raise BackendError from error


def _is_invalid_grant(error: KeycloakPostError) -> bool:
    return error.response_code == 400 and b'"invalid_grant"' in (error.response_body or b"")
