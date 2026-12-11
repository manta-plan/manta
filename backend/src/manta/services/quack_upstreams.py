# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import hashlib
import os
import threading
import time
from collections.abc import Callable
from pathlib import Path
from uuid import UUID

QUACK_UPSTREAM_SECONDS = 10.0
"""How long the backend reuses its answer to a Quack check. For that long a token whose
session was logged out, or whose user lost the project, can still query the session, on
top of `ACTIVE_SESSION_CACHE_SECONDS`."""

_STOPPED_SECONDS = 600.0
"""How long a stopped container stays marked. A check that read the database before the
stop was committed can still remember the container, and that answer has to stay unused
until it expires."""


class QuackUpstreams:
    """The session container that each access token may query for a project, remembered
    for `QUACK_UPSTREAM_SECONDS`.

    Caddy asks the backend before every query of every browser. An answer that is
    remembered needs no database connection and no check of the token, which a page
    that sends a burst of queries would otherwise pay once per query.

    The answers are files of `directory`, which every worker of the backend shares. An
    answer is unused from the moment its container is stopped, its token expires, or its
    time is up.
    """

    def __init__(self, directory: Path, clock: Callable[[], float] = time.time) -> None:
        self._answers = directory / "answers"
        self._stopped = directory / "stopped"
        self._answers.mkdir(parents=True, exist_ok=True)
        self._stopped.mkdir(parents=True, exist_ok=True)
        self._clock = clock
        self._tidy_at = 0.0

    def find(self, project_uuid: UUID, token: str) -> str | None:
        """The upstream remembered for `token` and the project, or None when there is
        none to use."""
        answer = _read(self._answers / _name(f"{project_uuid}:{token}"))
        if answer is None:
            return None
        expires_at, upstream = answer
        if expires_at <= self._clock() or (self._stopped / _name(upstream)).exists():
            return None
        return upstream

    def remember(
        self, project_uuid: UUID, token: str, upstream: str, token_expires_at: float
    ) -> None:
        """Remembers `upstream` as the answer for `token` and the project, for no longer
        than the token is valid."""
        now = self._clock()
        expires_at = min(now + QUACK_UPSTREAM_SECONDS, token_expires_at)
        if expires_at > now:
            _write(self._answers / _name(f"{project_uuid}:{token}"), expires_at, upstream)
        self._tidy(now)

    def stopped(self, upstream: str) -> None:
        """Marks the container at `upstream` as stopped, so no worker uses an answer
        that names it."""
        _write(self._stopped / _name(upstream), self._clock() + _STOPPED_SECONDS, upstream)

    def _tidy(self, now: float) -> None:
        """Deletes the files whose time is up, at most once per `QUACK_UPSTREAM_SECONDS`
        in each worker, so the directory stays bounded by the tokens in use."""
        if now < self._tidy_at:
            return
        self._tidy_at = now + QUACK_UPSTREAM_SECONDS
        for path in (*_finished(self._answers), *_finished(self._stopped)):
            content = _read(path)
            if content is not None and content[0] <= now:
                path.unlink(missing_ok=True)


def _name(key: str) -> str:
    """A file name for `key` that shows neither a token nor a container."""
    return hashlib.sha256(key.encode()).hexdigest()


def _finished(directory: Path) -> list[Path]:
    """The files of `directory` that are written in full. A file that `_write` is
    still writing has a dot in its name."""
    return [path for path in directory.iterdir() if "." not in path.name]


def _read(path: Path) -> tuple[float, str] | None:
    """When the file's content expires and the upstream it is about, or None when
    another worker deleted the file."""
    try:
        expires_at, upstream = path.read_text().split(" ", 1)
    except FileNotFoundError:
        return None
    return float(expires_at), upstream


def _write(path: Path, expires_at: float, upstream: str) -> None:
    """Puts the file in place in one step, so no worker reads half of it."""
    draft = path.with_name(f"{path.name}.{os.getpid()}.{threading.get_ident()}")
    draft.write_text(f"{expires_at!r} {upstream}")
    draft.replace(path)
