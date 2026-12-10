# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from collections.abc import Iterator

import anyio
import pytest
from anyio import to_thread
from sqlalchemy.pool import Pool

from manta.config.database_config import MAX_OVERFLOW, POOL_SIZE, get_engine


async def _request_threads() -> float:
    return to_thread.current_default_thread_limiter().total_tokens


@pytest.fixture
def engine_pool(monkeypatch: pytest.MonkeyPatch) -> Iterator[Pool]:
    for name in ("USER", "PASSWORD", "PORT", "DB"):
        monkeypatch.setenv(f"POSTGRES_{name}", "5432")
    get_engine.cache_clear()
    yield get_engine().pool
    get_engine.cache_clear()


def test_the_pool_has_a_connection_for_every_request_thread(engine_pool: Pool) -> None:
    # When
    threads = anyio.run(_request_threads)

    # Then
    assert engine_pool.size() == POOL_SIZE
    assert threads <= POOL_SIZE + MAX_OVERFLOW, (
        "a request thread without a connection waits 30 seconds, then fails"
    )
