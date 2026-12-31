# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import os
from functools import lru_cache

from dotenv import load_dotenv

from manta.services.rate_limiter import RateLimiter
from manta.services.worker_state import SharedHits, SharedSlots, worker_state_path

_MINUTE_SECONDS = 60


def mcp_enabled() -> bool:
    """Whether outside AI assistants can connect. Off unless set. Only `true` turns it
    on, so a typo can't open an instance that was meant to be closed."""
    load_dotenv()
    return os.environ.get("MCP_ENABLED", "false").lower() == "true"


def mcp_oauth_resource_url() -> str | None:
    """The public address of the MCP server, such as `https://app.example.org/v1/mcp`. Set,
    it lets users sign in to MCP through Keycloak. An access token must name exactly this
    address as its audience, so it has to equal the one the realm was given."""
    load_dotenv()
    return os.environ.get("MCP_OAUTH_RESOURCE_URL") or None


def mcp_calls_per_minute() -> int:
    """Tool calls one user may make in any 60 seconds, over all their tokens."""
    load_dotenv()
    return int(os.environ.get("MCP_CALLS_PER_MINUTE", "60"))


def mcp_max_concurrent() -> int:
    load_dotenv()
    return int(os.environ.get("MCP_MAX_CONCURRENT", "4"))


@lru_cache
def get_mcp_limiter() -> RateLimiter:
    return RateLimiter(
        mcp_calls_per_minute(), _MINUTE_SECONDS, SharedHits(worker_state_path("mcp-calls"))
    )


@lru_cache
def get_mcp_slots() -> SharedSlots:
    """Bounds the tool calls at once, over every worker of the backend. Each one holds a
    request thread."""
    return SharedSlots(mcp_max_concurrent(), worker_state_path("mcp-slots"))
