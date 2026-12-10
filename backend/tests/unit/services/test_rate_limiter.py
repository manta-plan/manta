# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from pathlib import Path

import pytest

from manta.services.rate_limiter import RateLimiter
from manta.services.worker_state import SharedHits


class _Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


@pytest.fixture
def hits(tmp_path: Path) -> SharedHits:
    return SharedHits(tmp_path / "hits")


def test_allows_hits_up_to_the_limit_then_refuses(hits: SharedHits) -> None:
    # Given
    limiter = RateLimiter(limit=2, window_seconds=60, hits=hits, clock=_Clock())

    # When / Then
    assert limiter.hit("a") is None
    assert limiter.hit("a") is None
    assert limiter.hit("a") == 60


def test_counts_each_key_separately(hits: SharedHits) -> None:
    # Given
    limiter = RateLimiter(limit=1, window_seconds=60, hits=hits, clock=_Clock())
    limiter.hit("a")

    # When / Then
    assert limiter.hit("b") is None


def test_allows_hits_again_once_the_oldest_leaves_the_window(hits: SharedHits) -> None:
    # Given
    clock = _Clock()
    limiter = RateLimiter(limit=2, window_seconds=60, hits=hits, clock=clock)
    limiter.hit("a")
    clock.now += 30
    limiter.hit("a")

    # When - the first hit is 50s old, so it's still in the window
    clock.now += 20
    # Then
    assert limiter.hit("a") == 10

    # When - the first hit has left the window
    clock.now += 10
    # Then
    assert limiter.hit("a") is None


def test_refused_hits_do_not_extend_the_wait(hits: SharedHits) -> None:
    # Given
    clock = _Clock()
    limiter = RateLimiter(limit=1, window_seconds=60, hits=hits, clock=clock)
    limiter.hit("a")

    # When - hammering while limited
    for _ in range(5):
        clock.now += 10
        limiter.hit("a")

    # Then - still allowed 60s after the one recorded hit
    clock.now += 10
    assert limiter.hit("a") is None


def test_forgets_keys_whose_hits_have_all_expired(hits: SharedHits) -> None:
    # Given
    clock = _Clock()
    limiter = RateLimiter(limit=1, window_seconds=60, hits=hits, clock=clock)
    for client in range(100):
        limiter.hit(str(client))

    # When
    clock.now += 61
    limiter.hit("new")

    # Then
    with hits.open() as kept:
        assert list(kept) == ["new"], "a key with no hit left in the window is dropped"


def test_two_workers_count_towards_one_limit(tmp_path: Path) -> None:
    # Given two limiters on the same file, as two workers of the backend have
    clock = _Clock()
    first, second = (
        RateLimiter(limit=2, window_seconds=60, hits=SharedHits(tmp_path / "hits"), clock=clock)
        for _ in range(2)
    )
    first.hit("a")
    second.hit("a")

    # When / Then
    assert first.hit("a") == 60, "the hit of the other worker counts"
    assert second.hit("a") == 60, "the hit of the other worker counts"
