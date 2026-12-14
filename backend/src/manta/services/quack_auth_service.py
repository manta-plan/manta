# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from uuid import UUID

from fastapi import Depends
from keycloak import KeycloakOpenID

from manta.config.datarecord_session_config import get_quack_upstreams
from manta.config.keycloak_config import get_keycloak_openid, get_signing_keys
from manta.config.keycloak_signing_keys import SigningKeyCache
from manta.services.auth_service import access_token_expiry, authenticated_user
from manta.services.datarecord_session_service import DatarecordSessionService
from manta.services.quack_upstreams import QuackUpstreams


class QuackAuthService:
    """Answers the check Caddy makes before it proxies a Quack request to a session."""

    def __init__(
        self,
        sessions: DatarecordSessionService = Depends(),
        upstreams: QuackUpstreams = Depends(get_quack_upstreams),
        kc_client: KeycloakOpenID = Depends(get_keycloak_openid),
        signing_keys: SigningKeyCache = Depends(get_signing_keys),
    ) -> None:
        self.sessions = sessions
        self.upstreams = upstreams
        self.kc_client = kc_client
        self.signing_keys = signing_keys

    def upstream(self, project_uuid: UUID, token: str) -> str:
        """The session container that the user of `token` may query for the project.

        A remembered answer is returned as it is. Otherwise the token and the project
        are checked as for any other request, the session is marked used, and the
        answer is remembered. A refusal is never remembered.
        """
        upstream = self.upstreams.find(project_uuid, token)
        if upstream is not None:
            return upstream
        user = authenticated_user(self.sessions.db, self.kc_client, self.signing_keys, token)
        upstream = self.sessions.quack_upstream(project_uuid, user=user).upstream
        self.upstreams.remember(
            project_uuid, token, upstream, access_token_expiry(self.kc_client, token)
        )
        return upstream
