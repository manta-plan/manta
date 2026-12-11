# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from collections.abc import Iterator

import pytest
from sqlalchemy.pool import QueuePool

from manta.config.app_config import REQUEST_THREADS, request_threads
from manta.config.database_config import SWEEP_CONNECTIONS, get_engine


@pytest.fixture
def engine_pool(monkeypatch: pytest.MonkeyPatch, workers: int) -> Iterator[QueuePool]:
    for name in ("USER", "PASSWORD", "PORT", "DB"):
        monkeypatch.setenv(f"POSTGRES_{name}", "5432")
    monkeypatch.setenv("APP_WORKERS", str(workers))
    get_engine.cache_clear()
    yield get_engine().pool
    get_engine.cache_clear()


@pytest.mark.parametrize("workers", [1, 3, 4, 8, 96])
def test_the_pool_has_a_connection_for_every_request_thread_and_the_sweep(
    engine_pool: QueuePool, workers: int
) -> None:
    # When
    connections = engine_pool.size() + engine_pool._max_overflow

    # Then
    assert connections == request_threads() + SWEEP_CONNECTIONS, (
        "a request thread without a connection waits 30 seconds, then fails"
    )
    assert workers * request_threads() <= max(REQUEST_THREADS, workers), (
        "the workers together run no more request threads than one process did"
    )
