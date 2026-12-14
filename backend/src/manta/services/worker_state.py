# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""State that the worker processes of one backend share.

The backend runs as several processes on one machine (`APP_WORKERS`), and a limit
has to count over all of them. The counts are in files of one temporary directory,
which every worker locks before it reads or writes them. They are as short-lived
as the counts a single process kept in memory: a restart of the backend empties
them.
"""

import fcntl
import json
import os
import tempfile
import threading
from collections.abc import Iterator
from contextlib import contextmanager
from functools import cache
from pathlib import Path
from typing import IO, Protocol

_DIRECTORY_VARIABLE = "MANTA_WORKER_STATE_DIRECTORY"


@contextmanager
def shared_worker_state() -> Iterator[None]:
    """Gives the workers started inside this block one directory to share state in.

    The directory reaches them through their environment, and it is removed when the
    block ends.
    """
    with tempfile.TemporaryDirectory(prefix="manta-workers-") as directory:
        os.environ[_DIRECTORY_VARIABLE] = directory
        try:
            yield
        finally:
            del os.environ[_DIRECTORY_VARIABLE]


def started_inside_shared_worker_state() -> bool:
    """Whether this process is one of the workers that `shared_worker_state` was
    entered for."""
    return _DIRECTORY_VARIABLE in os.environ


@cache
def _own_directory() -> tempfile.TemporaryDirectory:
    return tempfile.TemporaryDirectory(prefix="manta-worker-")


def worker_state_path(name: str) -> Path:
    """Where the workers of this backend share the state called `name`.

    A process that was not started inside `shared_worker_state`, such as a test, has a
    directory of its own.
    """
    directory = os.environ.get(_DIRECTORY_VARIABLE) or _own_directory().name
    return Path(directory) / name


@contextmanager
def _locked(path: Path) -> Iterator[None]:
    """Holds the lock of `path` against every other thread and process."""
    with open(f"{path}.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


class SharedHits:
    """The times of the hits on each key, in one file that every worker shares."""

    def __init__(self, path: Path) -> None:
        self._path = path

    @contextmanager
    def open(self) -> Iterator[dict[str, list[float]]]:
        """The hits by key, with no other worker reading or changing them meanwhile.
        What the block changes in them is saved when it ends."""
        with _locked(self._path):
            hits = self._read()
            yield hits
            self._write(hits)

    def _read(self) -> dict[str, list[float]]:
        try:
            return json.loads(self._path.read_text())
        except FileNotFoundError:
            return {}

    def _write(self, hits: dict[str, list[float]]) -> None:
        """Replaces the file in one step, so a worker killed while it writes leaves the
        hits as they were."""
        draft = self._path.with_suffix(".draft")
        draft.write_text(json.dumps(hits))
        draft.replace(self._path)


class Slots(Protocol):
    """A fixed number of places, each taken by one holder at a time."""

    def acquire(self, blocking: bool = True) -> bool: ...

    def release(self) -> None: ...


class SharedSlots:
    """`count` places that the workers of this backend take and free between them.

    Each place is a file, and whoever holds its lock holds the place. The operating
    system frees the lock of a worker that dies, so a place is never lost.
    """

    def __init__(self, count: int, path: Path) -> None:
        self._count = count
        self._path = path
        self._held: list[IO[str]] = []
        self._held_lock = threading.Lock()

    def acquire(self, blocking: bool = True) -> bool:
        """Takes a free place and returns True, or returns False when all are taken."""
        if blocking:
            raise NotImplementedError("SharedSlots only takes a place without waiting")
        self._path.mkdir(exist_ok=True)
        for number in range(self._count):
            place = open(self._path / str(number), "w")  # noqa: SIM115 - held until release()
            try:
                fcntl.flock(place, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                place.close()
                continue
            with self._held_lock:
                self._held.append(place)
            return True
        return False

    def release(self) -> None:
        """Frees one of the places this process holds."""
        with self._held_lock:
            if not self._held:
                raise ValueError("SharedSlots.release() was called more often than acquire()")
            place = self._held.pop()
        place.close()
