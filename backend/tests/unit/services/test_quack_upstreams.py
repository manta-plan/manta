# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from pathlib import Path
from uuid import uuid4

import pytest

from manta.services.quack_upstreams import QUACK_UPSTREAM_SECONDS, QuackUpstreams

PROJECT = uuid4()
UPSTREAM = "datarecord-session-1:9494"


class _Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


@pytest.fixture
def clock() -> _Clock:
    return _Clock()


@pytest.fixture
def upstreams(tmp_path: Path, clock: _Clock) -> QuackUpstreams:
    return QuackUpstreams(tmp_path, clock)


def test_an_answer_is_found_until_its_time_is_up(upstreams: QuackUpstreams, clock: _Clock) -> None:
    # Given
    upstreams.remember(PROJECT, "token", UPSTREAM, token_expires_at=clock.now + 300)

    # When / Then
    clock.now += QUACK_UPSTREAM_SECONDS - 0.1
    assert upstreams.find(PROJECT, "token") == UPSTREAM
    clock.now += 0.1
    assert upstreams.find(PROJECT, "token") is None


@pytest.mark.parametrize(
    ("project", "token"), [(uuid4(), "token"), (PROJECT, "other-token")], ids=["project", "token"]
)
def test_an_answer_is_only_for_its_token_and_project(
    upstreams: QuackUpstreams, clock: _Clock, project, token: str
) -> None:
    # Given
    upstreams.remember(PROJECT, "token", UPSTREAM, token_expires_at=clock.now + 300)

    # When / Then
    assert upstreams.find(project, token) is None


def test_an_answer_is_not_found_after_its_token_expires(
    upstreams: QuackUpstreams, clock: _Clock
) -> None:
    # Given a token that expires in two seconds
    upstreams.remember(PROJECT, "token", UPSTREAM, token_expires_at=clock.now + 2)

    # When / Then
    clock.now += 1.9
    assert upstreams.find(PROJECT, "token") == UPSTREAM
    clock.now += 0.1
    assert upstreams.find(PROJECT, "token") is None


def test_an_expired_token_is_not_remembered(upstreams: QuackUpstreams, clock: _Clock) -> None:
    # When
    upstreams.remember(PROJECT, "token", UPSTREAM, token_expires_at=clock.now)

    # Then
    assert upstreams.find(PROJECT, "token") is None


@pytest.mark.parametrize("stopped_first", [False, True], ids=["after", "before"])
def test_an_answer_that_names_a_stopped_container_is_not_found(
    upstreams: QuackUpstreams, clock: _Clock, stopped_first: bool
) -> None:
    # Given an answer remembered before or after its container was stopped
    if stopped_first:
        upstreams.stopped(UPSTREAM)
    upstreams.remember(PROJECT, "token", UPSTREAM, token_expires_at=clock.now + 300)
    if not stopped_first:
        upstreams.stopped(UPSTREAM)

    # When / Then
    assert upstreams.find(PROJECT, "token") is None
    upstreams.remember(PROJECT, "token", "datarecord-session-2:9494", clock.now + 300)
    assert upstreams.find(PROJECT, "token") == "datarecord-session-2:9494"


def test_another_worker_finds_the_answer_and_the_stop(tmp_path: Path, clock: _Clock) -> None:
    # Given two workers on the same directory
    first, second = QuackUpstreams(tmp_path, clock), QuackUpstreams(tmp_path, clock)
    first.remember(PROJECT, "token", UPSTREAM, token_expires_at=clock.now + 300)

    # When / Then
    assert second.find(PROJECT, "token") == UPSTREAM
    second.stopped(UPSTREAM)
    assert first.find(PROJECT, "token") is None


def test_files_whose_time_is_up_are_deleted_and_name_no_token(
    upstreams: QuackUpstreams, clock: _Clock, tmp_path: Path
) -> None:
    # Given an answer and a stopped container
    upstreams.remember(PROJECT, "secret-token", UPSTREAM, token_expires_at=clock.now + 300)
    upstreams.stopped("datarecord-session-0:9494")
    files = [path for path in tmp_path.rglob("*") if path.is_file()]
    assert len(files) == 2
    assert not any("secret-token" in path.name + path.read_text() for path in files)

    # When both are past their time and another answer is remembered
    clock.now += 601
    upstreams.remember(uuid4(), "token", UPSTREAM, token_expires_at=clock.now + 300)

    # Then
    assert len([path for path in tmp_path.rglob("*") if path.is_file()]) == 1
