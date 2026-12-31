# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import hashlib
import logging
import secrets
import threading
from datetime import UTC, datetime, timedelta
from uuid import UUID

from cachetools import TTLCache
from fastapi import Depends, HTTPException, status
from keycloak import KeycloakAdmin
from keycloak.exceptions import KeycloakError, KeycloakGetError
from sqlalchemy.orm import Query, Session

from manta.config.ai_changes_config import ai_changes_enabled
from manta.config.database_config import get_db_session
from manta.config.keycloak_config import get_keycloak_admin
from manta.entities import PersonalToken, User
from manta.services.auth_service import is_guest
from manta.services.errors import AuthenticationError, AuthorizationError, BackendError
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.mcp_result import McpCaller
from manta.services.results.personal_token_result import (
    CreatePersonalTokenResult,
    ListPersonalTokensResult,
    PersonalTokenResult,
)

logger = logging.getLogger(__name__)

TOKEN_PREFIX = "manta_pat_"  # noqa: S105 - the public start of every token
"""Lets a secret scanner, and the redaction of the tools, recognise a token."""

TOKEN_LIFETIME = timedelta(days=7)
MAX_ACTIVE_TOKENS = 10
LAST_USED_PRECISION = timedelta(hours=1)
_TOKEN_END_LENGTH = 4

ENABLED_ACCOUNT_CACHE_SECONDS = 300
"""How long the answer that an account is enabled is trusted: the longest a disabled
account keeps its access."""

_enabled_accounts: TTLCache[str, bool] = TTLCache(maxsize=10_000, ttl=ENABLED_ACCOUNT_CACHE_SECONDS)
_enabled_accounts_lock = threading.Lock()


def forget_enabled_accounts() -> None:
    with _enabled_accounts_lock:
        _enabled_accounts.clear()


def _hash(token: str) -> str:
    """SHA-256 is enough, with no salt or slow hash, because a token is 32 random bytes
    and cannot be guessed as a password can."""
    return hashlib.sha256(token.encode()).hexdigest()


class PersonalTokenService:
    def __init__(
        self,
        db: Session = Depends(get_db_session),
        kc_admin: KeycloakAdmin = Depends(get_keycloak_admin),
        changes_enabled: bool = Depends(ai_changes_enabled),
    ) -> None:
        self.db = db
        self.kc_admin = kc_admin
        self.changes_enabled = changes_enabled

    def create_token(
        self, name: str, user: AuthenticatedUserResult, can_propose: bool = False
    ) -> CreatePersonalTokenResult:
        if is_guest(user.username):
            raise AuthorizationError(detail="Guests cannot create access tokens.")
        if can_propose and not self.changes_enabled:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="AI changes are off here, so an access token cannot propose changes.",
            )
        if self._active_tokens(user).count() >= MAX_ACTIVE_TOKENS:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"You already have {MAX_ACTIVE_TOKENS} access tokens. Revoke one first.",
            )
        token = f"{TOKEN_PREFIX}{secrets.token_urlsafe(32)}"
        entity = PersonalToken(
            user_id=user.id,
            name=name,
            token_hash=_hash(token),
            token_end=token[-_TOKEN_END_LENGTH:],
            can_propose=can_propose,
            expires_at=datetime.now(UTC) + TOKEN_LIFETIME,
        )
        self.db.add(entity)
        self.db.commit()
        logger.info("Created personal token %s of user %s", entity.uuid, user.uuid)
        return CreatePersonalTokenResult(**_to_result(entity).model_dump(), token=token)

    def list_tokens(self, user: AuthenticatedUserResult) -> ListPersonalTokensResult:
        """The user's tokens that still work, newest first."""
        tokens = (
            self._active_tokens(user)
            .order_by(PersonalToken.created_at.desc(), PersonalToken.id.desc())
            .all()
        )
        return ListPersonalTokensResult(items=[_to_result(token) for token in tokens])

    def revoke_token(self, token_uuid: UUID, user: AuthenticatedUserResult) -> None:
        token = self._active_tokens(user).filter(PersonalToken.uuid == token_uuid).one_or_none()
        if token is None:
            raise HTTPException(status_code=404, detail=f"Access token {token_uuid} not found")
        token.revoked_at = datetime.now(UTC)
        self.db.commit()
        logger.info("Revoked personal token %s of user %s", token_uuid, user.uuid)

    def authenticate(self, token: str) -> McpCaller:
        """The user whose token this is. Raises `AuthenticationError` for a token that is
        unknown, expired or revoked, or whose account Keycloak no longer lets in."""
        now = datetime.now(UTC)
        entity = (
            self.db.query(PersonalToken)
            .filter(
                PersonalToken.token_hash == _hash(token),
                PersonalToken.revoked_at.is_(None),
                PersonalToken.expires_at > now,
            )
            .one_or_none()
        )
        if entity is None:
            raise _invalid_token()
        user = self.db.query(User).filter(User.id == entity.user_id).one_or_none()
        if user is None or not self._account_enabled(user.idp_subject):
            raise _invalid_token()
        if entity.last_used_at is None or now - entity.last_used_at >= LAST_USED_PRECISION:
            entity.last_used_at = now
            self.db.commit()
        return McpCaller(
            user=AuthenticatedUserResult(id=user.id, uuid=user.uuid, username=user.username),
            token_uuid=entity.uuid,
            token_name=entity.name,
            can_propose=entity.can_propose,
        )

    def _active_tokens(self, user: AuthenticatedUserResult) -> Query[PersonalToken]:
        return self.db.query(PersonalToken).filter(
            PersonalToken.user_id == user.id,
            PersonalToken.revoked_at.is_(None),
            PersonalToken.expires_at > datetime.now(UTC),
        )

    def _account_enabled(self, idp_subject: str) -> bool:
        """Whether Keycloak still has the account and lets it sign in. A personal token
        never passes through Keycloak, so nothing else would notice a disabled account."""
        with _enabled_accounts_lock:
            if idp_subject in _enabled_accounts:
                return True
        try:
            enabled = self.kc_admin.get_user(idp_subject).get("enabled") is True
        except KeycloakGetError as error:
            if error.response_code != status.HTTP_404_NOT_FOUND:
                raise BackendError from error
            enabled = False
        except KeycloakError as error:
            raise BackendError from error
        if enabled:
            with _enabled_accounts_lock:
                _enabled_accounts[idp_subject] = True
        return enabled


def _invalid_token() -> AuthenticationError:
    return AuthenticationError(
        detail="The access token is not valid. It may have expired: create a new one in Manta.",
        headers={"WWW-Authenticate": "Bearer"},
    )


def _to_result(token: PersonalToken) -> PersonalTokenResult:
    return PersonalTokenResult(
        uuid=token.uuid,
        name=token.name,
        token_end=token.token_end,
        can_propose=token.can_propose,
        created_at=token.created_at,
        expires_at=token.expires_at,
        last_used_at=token.last_used_at,
    )
