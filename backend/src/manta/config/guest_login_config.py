# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import os
from functools import cache

from dotenv import load_dotenv


@cache
def _load_dotenv_once() -> None:
    """Reads the .env file on the first call only: guest_login_enabled() runs on every
    request to /v1/auth/config and /v1/auth/guest. Not at import, which would put
    backend/.env into the environment of any process that merely imports the routes,
    and there it overrides docker/.env.test for the integration tests' compose stack."""
    load_dotenv()


def guest_login_enabled() -> bool:
    """Whether POST /v1/auth/guest creates guest accounts. Turned off on instances
    that only known users may sign in to. GET /v1/auth/config tells the frontend,
    which hides its "Continue as guest" button when this is off.

    Only `true` (in any case) turns it on, like the other on/off settings. Any other
    value turns it off, so a typo can't open an instance that was meant to be closed."""
    _load_dotenv_once()
    return os.environ.get("GUEST_LOGIN_ENABLED", "true").lower() == "true"
