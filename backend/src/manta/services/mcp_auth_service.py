# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import logging
from typing import Any

from fastapi import Depends, HTTPException, status
from keycloak import KeycloakOpenID
from sqlalchemy.orm import Session

from manta.config.database_config import get_db_session
from manta.config.keycloak_config import get_keycloak_openid, get_signing_keys, well_known
from manta.config.keycloak_signing_keys import SigningKeyCache
from manta.config.mcp_config import mcp_oauth_resource_url
from manta.services.auth_service import decode_realm_token, find_user_by_credentials, is_guest
from manta.services.errors import AuthenticationError, AuthorizationError
from manta.services.personal_token_service import TOKEN_PREFIX, PersonalTokenService
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.mcp_result import GetMcpProtectedResourceResult, McpCaller

logger = logging.getLogger(__name__)

MCP_SCOPE = "mcp:read"

_SIGNING_ALGORITHMS = ["RS256"]
"""What the realm signs access tokens with: Keycloak's default, which manta-realm.json keeps."""

_ACCESS_TOKEN_TYPE = "Bearer"  # noqa: S105 - a claim's value, not a password
"""The `typ` claim Keycloak gives an access token. An ID token has `ID` and a refresh token
`Refresh`."""


def mcp_challenge(resource_url: str | None, error: str | None = None) -> dict[str, str]:
    """The header that tells an assistant how to sign in. Without a `resource_url` users
    cannot sign in through Keycloak, and it only asks for a bearer token."""
    if resource_url is None:
        return {"WWW-Authenticate": "Bearer"}
    parameters = {
        **({"error": error} if error else {}),
        "resource_metadata": f"{resource_url}/oauth-protected-resource",
        "scope": MCP_SCOPE,
    }
    listed = ", ".join(f'{name}="{value}"' for name, value in parameters.items())
    return {"WWW-Authenticate": f"Bearer {listed}"}


class McpAuthService:
    """Who may use MCP: the owner of a personal token, or a user who signed in through
    Keycloak on an instance that sets `MCP_OAUTH_RESOURCE_URL`."""

    def __init__(
        self,
        personal_tokens: PersonalTokenService = Depends(),
        db: Session = Depends(get_db_session),
        kc_client: KeycloakOpenID = Depends(get_keycloak_openid),
        signing_keys: SigningKeyCache = Depends(get_signing_keys),
        resource_url: str | None = Depends(mcp_oauth_resource_url),
    ) -> None:
        self.personal_tokens = personal_tokens
        self.db = db
        self.kc_client = kc_client
        self.signing_keys = signing_keys
        self.resource_url = resource_url

    def protected_resource(self) -> GetMcpProtectedResourceResult:
        if self.resource_url is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Signing in to MCP through Keycloak is disabled.",
            )
        return GetMcpProtectedResourceResult(
            resource=self.resource_url,
            authorization_servers=[well_known(self.kc_client)["issuer"]],
            scopes_supported=[MCP_SCOPE],
            bearer_methods_supported=["header"],
        )

    def authenticate(self, token: str) -> McpCaller:
        """The user whose token this is. Raises `AuthenticationError`, with the challenge
        that starts a new sign-in, for a token that is not valid."""
        if self.resource_url is None:
            return self.personal_tokens.authenticate(token)
        try:
            if token.startswith(TOKEN_PREFIX):
                return self.personal_tokens.authenticate(token)
            return self._authenticate_oauth(token, self.resource_url)
        except AuthenticationError as error:
            raise AuthenticationError(
                detail=error.detail, headers=mcp_challenge(self.resource_url)
            ) from error

    def _authenticate_oauth(self, token: str, resource_url: str) -> McpCaller:
        """The user an access token of the realm was issued for.

        Keycloak is not asked whether the token's session is still active, as it is for the
        web app's tokens: it answers `manta-client` that a token is inactive when `aud` does
        not name that client, and an MCP token must not name it, so that no other route
        accepts it. The short life of the token takes its place. After a sign-out, or once
        the user withdraws consent, a token works until it expires: 300 seconds, plus the
        60 seconds of clock skew that jwcrypto allows.
        """
        try:
            claims = self._claims(token, resource_url)
        except AuthenticationError as error:
            logger.warning("Rejected MCP access token: %r", error.__cause__ or error.detail)
            raise
        if MCP_SCOPE not in claims.get("scope", "").split():
            raise AuthorizationError(
                detail=f"The access token does not have the scope {MCP_SCOPE}.",
                headers=mcp_challenge(resource_url, error="insufficient_scope"),
            )
        user = find_user_by_credentials(self.db, claims["sub"], claims["iss"])
        if user is None:
            raise AuthenticationError(
                detail="This account is not registered in Manta. Sign in to the web app first."
            )
        if is_guest(user.username):
            raise AuthorizationError(detail="Guests cannot connect an AI assistant.")
        if not self.personal_tokens.account_enabled(user.idp_subject):
            raise AuthenticationError(detail="This account is disabled.")
        return McpCaller(
            user=AuthenticatedUserResult(id=user.id, uuid=user.uuid, username=user.username),
            token_uuid=None,
        )

    def _claims(self, token: str, resource_url: str) -> dict[str, Any]:
        """The claims of `token`, if it is an access token of the realm for this MCP server.
        Decoding checks `exp` only in a token that has one, so a missing one is refused here."""
        try:
            claims = decode_realm_token(
                self.kc_client, self.signing_keys, token, algs=_SIGNING_ALGORITHMS
            )
        # jwcrypto raises a bare TypeError for an encrypted token and a malformed `crit` header.
        except TypeError as error:
            raise AuthenticationError from error
        audience = claims.get("aud")
        if resource_url not in (audience if isinstance(audience, list) else [audience]):
            raise AuthenticationError(detail="The access token is not for this MCP server.")
        if claims.get("typ") != _ACCESS_TOKEN_TYPE:
            raise AuthenticationError(detail="The token is not an access token.")
        if "exp" not in claims:
            raise AuthenticationError(detail="The access token has no expiry.")
        if "sub" not in claims:
            raise AuthenticationError(detail="The access token does not name a user.")
        return claims
