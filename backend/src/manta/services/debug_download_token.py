# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Signed links to debug files, for a browser to download without a bearer token.

A token is `<payload>.<signature>`: the payload is JSON naming the run, the step, the
file (null for all of them), the user and the expiry, and the signature its
HMAC-SHA256 under DEBUG_DOWNLOAD_SECRET, each base64url-encoded without padding."""

import base64
import hashlib
import hmac
import json
import time
from dataclasses import dataclass
from uuid import UUID

from fastapi import HTTPException, status

from manta.config.debug_download_config import DEBUG_DOWNLOAD_LINK_SECONDS, debug_download_secret
from manta.services.errors import AuthorizationError


@dataclass(frozen=True)
class DebugDownloadGrant:
    run_uuid: UUID
    step: str
    name: str | None
    """One file of the step's debug files, or None for all of them."""
    user_uuid: UUID


def _encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def _signature(payload: str) -> bytes:
    digest = hmac.new(debug_download_secret(), payload.encode(), hashlib.sha256).digest()
    return _encode(digest).encode()


def sign_debug_download(grant: DebugDownloadGrant) -> str:
    """A token for `grant`, valid for DEBUG_DOWNLOAD_LINK_SECONDS."""
    claims = {
        "run": str(grant.run_uuid),
        "step": grant.step,
        "name": grant.name,
        "user": str(grant.user_uuid),
        "exp": int(time.time()) + DEBUG_DOWNLOAD_LINK_SECONDS,
    }
    payload = _encode(json.dumps(claims).encode())
    return f"{payload}.{_signature(payload).decode()}"


def read_debug_download(token: str) -> DebugDownloadGrant:
    """The grant `token` was signed for. A token not signed with the secret is a 403,
    and one past its expiry a 410."""
    payload, _, signature = token.partition(".")
    if not hmac.compare_digest(signature.encode(), _signature(payload)):
        raise AuthorizationError(detail="The download link is not valid")
    claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
    if claims["exp"] < time.time():
        raise HTTPException(status_code=status.HTTP_410_GONE, detail="The download link expired")
    return DebugDownloadGrant(
        run_uuid=UUID(claims["run"]),
        step=claims["step"],
        name=claims["name"],
        user_uuid=UUID(claims["user"]),
    )
