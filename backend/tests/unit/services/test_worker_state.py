# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import multiprocessing
import os
from pathlib import Path

import pytest

from manta.services.rate_limiter import RateLimiter
from manta.services.worker_state import (
    SharedHits,
    SharedSlots,
    shared_worker_state,
    worker_state_path,
)

_SPAWN = multiprocessing.get_context("spawn")


def _hit_often(path: Path, limit: int, times: int, allowed: multiprocessing.Queue) -> None:
    limiter = RateLimiter(limit=limit, window_seconds=3600, hits=SharedHits(path))
    allowed.put(sum(limiter.hit("everyone") is None for _ in range(times)))


def _take_a_place(path: Path, taken: multiprocessing.Queue, leave: multiprocessing.Event) -> None:
    slots = SharedSlots(2, path)
    taken.put(slots.acquire(blocking=False))
    leave.wait()


def test_worker_processes_count_towards_one_limit(tmp_path: Path) -> None:
    # Given four worker processes that each hit 50 times, for a limit of 60
    allowed = _SPAWN.Queue()
    workers = [
        _SPAWN.Process(target=_hit_often, args=(tmp_path / "hits", 60, 50, allowed))
        for _ in range(4)
    ]

    # When
    for worker in workers:
        worker.start()
    for worker in workers:
        worker.join()

    # Then
    assert sum(allowed.get(timeout=30) for _ in workers) == 60, "the limit holds over all workers"


def test_hits_are_as_they_were_when_the_block_fails(tmp_path: Path) -> None:
    # Given
    hits = SharedHits(tmp_path / "hits")
    with hits.open() as kept:
        kept["a"] = [1.0]

    # When
    with pytest.raises(RuntimeError), hits.open() as kept:
        kept["a"].append(2.0)
        raise RuntimeError

    # Then
    with hits.open() as kept:
        assert kept == {"a": [1.0]}, "a block that raises saves nothing"


def test_slots_are_taken_up_to_the_count_and_freed(tmp_path: Path) -> None:
    # Given two places, both taken
    slots = SharedSlots(2, tmp_path / "slots")
    assert slots.acquire(blocking=False)
    assert slots.acquire(blocking=False)

    # When / Then
    assert not slots.acquire(blocking=False), "no third place of two"
    slots.release()
    assert slots.acquire(blocking=False), "a freed place is taken again"


def test_slots_refuse_a_release_without_a_place(tmp_path: Path) -> None:
    # Given
    slots = SharedSlots(1, tmp_path / "slots")

    # When / Then
    with pytest.raises(ValueError, match="more often than acquire"):
        slots.release()


def test_worker_processes_take_places_from_one_set(tmp_path: Path) -> None:
    # Given two places, each taken by another worker process
    taken = _SPAWN.Queue()
    stay, leave = _SPAWN.Event(), _SPAWN.Event()
    killed, leaving = (
        _SPAWN.Process(target=_take_a_place, args=(tmp_path / "slots", taken, wait), daemon=True)
        for wait in (stay, leave)
    )
    killed.start()
    leaving.start()
    assert [taken.get(timeout=30), taken.get(timeout=30)] == [True, True]
    slots = SharedSlots(2, tmp_path / "slots")

    # When / Then
    assert not slots.acquire(blocking=False), "the places of the other workers are taken"

    # When one of them is killed
    killed.kill()
    killed.join()

    # Then
    assert slots.acquire(blocking=False), "the place of a killed worker is free"

    # When the other one leaves
    leave.set()
    leaving.join()

    # Then
    assert slots.acquire(blocking=False), "the place of a worker that left is free"


def test_workers_started_inside_the_block_share_its_directory() -> None:
    # When
    with shared_worker_state():
        directory = Path(os.environ["MANTA_WORKER_STATE_DIRECTORY"])
        inside = worker_state_path("hits")
        existed = directory.is_dir()

    # Then
    assert existed
    assert inside == directory / "hits"
    assert not directory.exists(), "the directory is removed when the block ends"
    assert "MANTA_WORKER_STATE_DIRECTORY" not in os.environ


def test_a_process_outside_the_block_has_a_directory_of_its_own(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    monkeypatch.delenv("MANTA_WORKER_STATE_DIRECTORY", raising=False)

    # When
    path = worker_state_path("hits")

    # Then
    assert path.parent.is_dir()
    assert path == worker_state_path("hits")
