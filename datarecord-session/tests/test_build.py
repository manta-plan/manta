# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The progress of a build that several PUTs follow, without the session's process."""

from __future__ import annotations

import asyncio
import threading
from pathlib import Path
from typing import Any
from uuid import uuid4

import pytest

from datarecord_session.config import Settings
from datarecord_session.session import Build, Registration, Session, ViewRegistration

REQUEST = ViewRegistration(kind="view", store="europe", revision=uuid4())
REGISTRATION = Registration(request=REQUEST, prefix="p", manifest={}, views={})


async def collect(build: Build) -> list[Any]:
    return [line async for line in build.lines()]


@pytest.fixture
def session(tmp_path: Path) -> Session:
    return Session(Settings(str(tmp_path), None, "token", "secret"))


def test_a_reader_that_joins_starts_at_the_current_step() -> None:
    async def scenario() -> tuple[list[Any], list[Any]]:
        loop = asyncio.get_running_loop()
        build = Build(REQUEST, loop, lambda: None)
        build.progress("views")
        build.progress("summary", 0, 3)
        build.progress("summary", 1, 3)
        await asyncio.sleep(0)
        first = asyncio.ensure_future(collect(build))
        await asyncio.sleep(0)
        late = asyncio.ensure_future(collect(build))
        await asyncio.sleep(0)
        build.progress("summary", 2, 3)
        build.finish(REGISTRATION, None)
        return await first, await late

    first, late = asyncio.run(scenario())

    assert [(line.get("step"), line.get("done")) for line in first[:-1]] == [
        ("views", None),
        ("summary", 0),
        ("summary", 1),
        ("summary", 2),
    ], "the first reader sees every line"
    assert late[0] == {"type": "step", "step": "summary", "done": 1, "total": 3}, (
        "a joiner starts at the step with its current count"
    )
    assert late[-1] is REGISTRATION and first[-1] is REGISTRATION, "both end with the result"


def test_a_failure_after_a_step_is_an_error_line() -> None:
    async def scenario() -> list[Any]:
        build = Build(REQUEST, asyncio.get_running_loop(), lambda: None)
        build.progress("static")
        build.finish(None, ValueError("boom"))
        return await collect(build)

    assert asyncio.run(scenario())[-1] == {"type": "error", "step": "static", "detail": "boom"}


def test_a_failure_before_any_step_raises() -> None:
    async def scenario() -> None:
        build = Build(REQUEST, asyncio.get_running_loop(), lambda: None)
        build.finish(None, ValueError("boom"))
        await collect(build)

    with pytest.raises(ValueError, match="boom"):
        asyncio.run(scenario())


def test_an_equal_request_joins_the_build_in_flight(session: Session) -> None:
    release = threading.Event()

    def slow(name: str, request: Any, progress: Any) -> Registration:
        progress("views")
        release.wait(timeout=30)
        return REGISTRATION

    session.register = slow  # type: ignore[method-assign]  # replaces the build for the test

    async def scenario() -> tuple[bool, bool, bool]:
        first = await session.registration("n", REQUEST)
        second = await session.registration("n", REQUEST)
        other = ViewRegistration(kind="view", store="europe", revision=uuid4())
        waiting = asyncio.ensure_future(session.registration("n", other))
        await asyncio.sleep(0.05)
        queued = not waiting.done()
        release.set()
        assert isinstance(first, Build)
        await first.wait()
        built = await waiting
        built_other = isinstance(built, Build) and built is not first
        return first is second, queued, built_other

    joined, queued, other_is_new = asyncio.run(scenario())

    assert joined, "an equal request gets the build in flight"
    assert queued, "a request for other contents waits for the build in flight"
    assert other_is_new, "and then builds on its own"
