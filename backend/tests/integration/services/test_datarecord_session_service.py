# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import time
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from threading import Event
from uuid import uuid4

import httpx2
import pytest
from datarecord_session_fake import DATARECORD_SESSIONS, FakeDatarecordSessionLauncher, ndjson
from dotenv import dotenv_values
from fastapi import HTTPException
from sqlalchemy import Engine, select, update
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from manta.config.datarecord_session_config import datarecord_session_max_idle
from manta.entities import (
    DatarecordSession,
    DatarecordSessionStatus,
    Project,
    User,
)
from manta.routes.v1.requests.datarecord_session_request import PutDatarecordSessionViewRequest
from manta.services.datarecord_session_service import DatarecordSessionService, idle_cutoff
from manta.services.quack_upstreams import QuackUpstreams
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.datarecord_session_result import (
    CommitDatarecordSessionResult,
    DatarecordSessionRegistrationLine,
    OpenDatarecordSessionLine,
)
from manta.services.user_service import UserService
from manta.services.worker_state import worker_state_path

pytestmark = DATARECORD_SESSIONS

BUCKET = dotenv_values(Path(__file__).resolve().parents[3] / ".env")["S3_BUCKET"]


@pytest.fixture
def project_and_owner(db_engine: Engine) -> tuple[Project, AuthenticatedUserResult]:
    with Session(db_engine, expire_on_commit=False) as db:
        owner = User(username=f"user-{uuid4()}", idp_subject=str(uuid4()), idp_source="test")
        db.add(owner)
        db.flush()
        project = Project(name="Sessions", owner_id=owner.id)
        db.add(project)
        db.commit()
    return project, AuthenticatedUserResult(id=owner.id, uuid=owner.uuid, username=owner.username)


@contextmanager
def _service(
    db_engine: Engine, launcher: FakeDatarecordSessionLauncher
) -> Iterator[DatarecordSessionService]:
    with Session(db_engine) as db:
        yield DatarecordSessionService(
            db,
            UserService(db),
            launcher,
            launcher.http,
            BUCKET,
            QuackUpstreams(worker_state_path(f"quack-upstreams-{uuid4()}")),
        )


def _open_lines(
    db_engine: Engine,
    launcher: FakeDatarecordSessionLauncher,
    project: Project,
    user: AuthenticatedUserResult,
) -> list[OpenDatarecordSessionLine]:
    with _service(db_engine, launcher) as service:
        return list(service.open(project.uuid, user))


def _open(
    db_engine: Engine,
    launcher: FakeDatarecordSessionLauncher,
    project: Project,
    user: AuthenticatedUserResult,
) -> int:
    last = _open_lines(db_engine, launcher, project, user)[-1]
    assert last.type == "result", f"the stream ends with {last}"
    return last.result.generation


def _sweep(db_engine: Engine, launcher: FakeDatarecordSessionLauncher) -> None:
    with _service(db_engine, launcher) as service:
        service.sweep(idle_cutoff())


def _last_used(
    db_engine: Engine, project: Project, user: AuthenticatedUserResult, ago: timedelta
) -> None:
    with Session(db_engine) as db:
        db.execute(
            update(DatarecordSession)
            .filter_by(user_id=user.id, project_id=project.id)
            .values(last_used_at=datetime.now(UTC) - ago)
        )
        db.commit()


def _status(
    db_engine: Engine, project: Project, user: AuthenticatedUserResult
) -> DatarecordSessionStatus:
    with Session(db_engine) as db:
        query = db.query(DatarecordSession).filter_by(user_id=user.id, project_id=project.id)
        return query.one().status


def _view(store: str) -> PutDatarecordSessionViewRequest:
    return PutDatarecordSessionViewRequest(kind="view", store=store, revision=uuid4())


@pytest.mark.parametrize("suspended", [False, True], ids=["new", "suspended"])
def test_parallel_opens_start_one_instance(
    db_engine: Engine, project_and_owner: tuple[Project, AuthenticatedUserResult], suspended: bool
) -> None:
    # Given a launcher that is slow to start an instance, and a new or a suspended session
    launcher = FakeDatarecordSessionLauncher(stores=set(), start_delay=0.5)
    project, owner = project_and_owner
    if suspended:
        _open(db_engine, launcher, project, owner)
        with _service(db_engine, launcher) as service:
            service.suspend(project.uuid, owner)

    # When eight requests open the session at once
    with ThreadPoolExecutor(max_workers=8) as pool:
        generations = list(pool.map(lambda _: _open(db_engine, launcher, project, owner), range(8)))

    # Then one instance started for them, and every request got it
    assert generations == [1 + suspended] * 8
    assert len(launcher.started) == 1 + suspended
    assert len(launcher.running) == 1


@pytest.mark.parametrize(
    ("unused", "in_use", "status"),
    [
        (timedelta(minutes=2), False, DatarecordSessionStatus.STOPPED),
        (timedelta(seconds=30), False, DatarecordSessionStatus.ACTIVE),
        (timedelta(minutes=-1), False, DatarecordSessionStatus.ACTIVE),
        (timedelta(minutes=2), True, DatarecordSessionStatus.ACTIVE),
    ],
    ids=["expired", "within-touch-interval", "fresh", "expired-in-use"],
)
def test_sweep_stops_a_session_unused_for_longer_than_the_limit(
    db_engine: Engine,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    project_and_owner: tuple[Project, AuthenticatedUserResult],
    unused: timedelta,
    in_use: bool,
    status: DatarecordSessionStatus,
) -> None:
    # Given an open session, last used before or after the limit
    launcher = datarecord_session_launcher
    project, owner = project_and_owner
    _open(db_engine, launcher, project, owner)
    _last_used(db_engine, project, owner, datarecord_session_max_idle() + unused)

    # When the sessions are swept, maybe while a request uses the session
    with _service(db_engine, launcher) as request:
        if in_use:
            request.db.execute(select(DatarecordSession).with_for_update()).all()
        _sweep(db_engine, launcher)

    # Then only the expired session without a request is stopped
    assert _status(db_engine, project, owner) == status
    assert len(launcher.running) == (status == DatarecordSessionStatus.ACTIVE)


def test_open_after_a_forced_stop_restarts_the_session_without_its_registrations(
    db_engine: Engine,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    project_and_owner: tuple[Project, AuthenticatedUserResult],
) -> None:
    # Given a session with a registration, stopped by the sweep after the limit
    launcher = datarecord_session_launcher
    project, owner = project_and_owner
    store = next(iter(launcher.stores))
    _open(db_engine, launcher, project, owner)
    with _service(db_engine, launcher) as service:
        list(service.put_registration(project.uuid, owner, "base", _view(store)))
    _last_used(db_engine, project, owner, datarecord_session_max_idle() + timedelta(minutes=2))
    _sweep(db_engine, launcher)

    # When the session opens again
    generation = _open(db_engine, launcher, project, owner)

    # Then a new instance of the next generation runs, and it holds no registration
    (instance,) = launcher.running.values()
    assert generation == 2
    assert instance.registrations == {}


@pytest.mark.parametrize("method", ["running", "put_registration", "get_registration"])
def test_a_stopped_session_is_not_started_by_a_call_that_needs_it(
    method: str,
    db_engine: Engine,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    project_and_owner: tuple[Project, AuthenticatedUserResult],
) -> None:
    # Given a session stopped by the sweep
    launcher = datarecord_session_launcher
    project, owner = project_and_owner
    store = next(iter(launcher.stores))
    _open(db_engine, launcher, project, owner)
    _last_used(db_engine, project, owner, datarecord_session_max_idle() + timedelta(minutes=2))
    _sweep(db_engine, launcher)

    # When a call that needs the session runs
    with _service(db_engine, launcher) as service, pytest.raises(HTTPException) as refused:
        if method == "running":
            service.running(project, owner)
        elif method == "put_registration":
            service.put_registration(project.uuid, owner, "base", _view(store))
        else:
            service.get_registration(project.uuid, owner, "base")

    # Then it answers 409 session.not_running, and no instance started
    assert refused.value.status_code == 409
    assert refused.value.detail["code"] == "session.not_running"
    assert len(launcher.started) == 1
    assert _status(db_engine, project, owner) == DatarecordSessionStatus.STOPPED


def test_sweep_removes_orphaned_containers_and_keeps_active_ones(
    db_engine: Engine,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    project_and_owner: tuple[Project, AuthenticatedUserResult],
) -> None:
    # Given an active session and a second, orphaned container of it
    launcher = datarecord_session_launcher
    project, owner = project_and_owner
    _open(db_engine, launcher, project, owner)
    active = set(launcher.running)
    launcher.start(launcher.started[0])

    # When the sessions are swept
    _sweep(db_engine, launcher)

    # Then only the active session's container runs
    assert set(launcher.running) == active


def test_sweep_keeps_the_container_of_a_session_that_is_starting(
    db_engine: Engine, project_and_owner: tuple[Project, AuthenticatedUserResult]
) -> None:
    # Given a session whose container runs but is not healthy yet
    launcher = FakeDatarecordSessionLauncher(stores=set(), healthy=False)
    project, owner = project_and_owner
    with ThreadPoolExecutor(max_workers=1) as pool:
        opening = pool.submit(_open, db_engine, launcher, project, owner)
        deadline = time.monotonic() + 5
        while not launcher.running:
            assert time.monotonic() < deadline, "the session container never started"
            time.sleep(0.01)

        # When the sessions are swept, and then the container becomes healthy
        _sweep(db_engine, launcher)
        starting = set(launcher.running)
        launcher.healthy = True

        # Then the container survived the sweep and became the session's instance
        assert opening.result() == 1
    assert set(launcher.running) == starting
    assert len(starting) == 1


def test_a_commit_to_a_session_that_stopped_answering_is_asked_before_any_claim(
    db_engine: Engine,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    project_and_owner: tuple[Project, AuthenticatedUserResult],
) -> None:
    # Given an open session whose instance stops answering
    launcher = datarecord_session_launcher
    project, owner = project_and_owner
    _open(db_engine, launcher, project, owner)
    launcher.healthy = False

    # When a commit asks whether the session answers
    with _service(db_engine, launcher) as service:
        api = service.running(project, owner)
        with pytest.raises(HTTPException) as refused:
            service.require_answering(api)

    # Then the answer is the 409 session.not_running, which leaves nothing claimed
    assert refused.value.status_code == 409
    assert refused.value.detail["code"] == "session.not_running"

    # And it passes once the session answers again
    launcher.healthy = True
    with _service(db_engine, launcher) as service:
        service.require_answering(service.running(project, owner))


def test_an_open_does_not_wait_for_a_slow_commit(
    db_engine: Engine,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    project_and_owner: tuple[Project, AuthenticatedUserResult],
) -> None:
    # Given a session that holds each commit until it is released
    launcher = datarecord_session_launcher
    project, owner = project_and_owner
    _open(db_engine, launcher, project, owner)
    committing, released = Event(), Event()
    manifest = {"id": str(uuid4()), "parent": None, "meta": {}}

    def slow_commit(request: httpx2.Request) -> httpx2.Response:
        committing.set()
        assert released.wait(timeout=10)
        return httpx2.Response(201, json={"manifest": manifest})

    launcher.answers["/commits"] = slow_commit

    def commit() -> CommitDatarecordSessionResult:
        with _service(db_engine, launcher) as service:
            return service.commit(service.running(project, owner), {"claim": {"id": "claimed"}})

    # When the user opens the session while a commit waits for it
    with ThreadPoolExecutor(max_workers=2) as pool:
        committed = pool.submit(commit)
        assert committing.wait(timeout=10)
        opened = pool.submit(_open, db_engine, launcher, project, owner)
        try:
            generation = opened.result(timeout=10)
        finally:
            released.set()

    # Then the open answered before the commit, on the same instance
    assert generation == 1
    assert committed.result().manifest.model_dump(mode="json") == manifest
    assert len(launcher.started) == 1


def test_parallel_opens_answer_the_steps_once_and_the_result_alone_after_the_lock(
    db_engine: Engine, project_and_owner: tuple[Project, AuthenticatedUserResult]
) -> None:
    # Given a launcher that is slow to start an instance
    launcher = FakeDatarecordSessionLauncher(stores=set(), start_delay=0.5)
    project, owner = project_and_owner

    # When two requests open the session at once
    with ThreadPoolExecutor(max_workers=2) as pool:
        streams = list(pool.map(lambda _: _open_lines(db_engine, launcher, project, owner), "ab"))

    # Then one stream has the steps and the result, the other waited for the lock, so it has
    # the result alone, of the same session
    streams.sort(key=len)
    assert [[line.type for line in stream] for stream in streams] == [
        ["result"],
        ["step", "step", "result"],
    ]
    assert [line.step for line in streams[1][:2]] == ["start", "health"]
    assert streams[0][0] == streams[1][2]
    assert len(launcher.started) == 1


def test_an_open_that_runs_already_answers_the_result_alone(
    db_engine: Engine,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    project_and_owner: tuple[Project, AuthenticatedUserResult],
) -> None:
    # Given a session that runs
    launcher = datarecord_session_launcher
    project, owner = project_and_owner
    _open(db_engine, launcher, project, owner)

    # When it is opened again
    lines = _open_lines(db_engine, launcher, project, owner)

    # Then the stream is the result line alone
    assert [line.type for line in lines] == ["result"]


def test_an_open_holds_the_row_of_the_session_until_its_last_line(
    db_engine: Engine, project_and_owner: tuple[Project, AuthenticatedUserResult]
) -> None:
    # Given a suspended session, which starts again with a health check that fails at first
    launcher = FakeDatarecordSessionLauncher(stores=set())
    project, owner = project_and_owner
    _open(db_engine, launcher, project, owner)
    with _service(db_engine, launcher) as service:
        service.suspend(project.uuid, owner)
    launcher.healthy = False
    with _service(db_engine, launcher) as service:
        lines = service.open(project.uuid, owner)

        # When the open has sent its first line, and another request asks for the row
        first = next(lines)
        with (
            Session(db_engine) as other,
            pytest.raises(OperationalError, match="could not obtain lock"),
        ):
            other.execute(
                select(DatarecordSession.id)
                .where(DatarecordSession.user_id == owner.id)
                .with_for_update(nowait=True)
            )

        # Then the row stays locked until the last line, and the stream still finishes
        launcher.healthy = True
        rest = list(lines)
    assert first.type == "step"
    assert rest[-1].type == "result"


def test_a_registration_forwards_each_line_as_the_session_sends_it(
    db_engine: Engine,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    project_and_owner: tuple[Project, AuthenticatedUserResult],
) -> None:
    # Given a session that holds back its second line until it is released
    launcher = datarecord_session_launcher
    project, owner = project_and_owner
    store = next(iter(launcher.stores))
    _open(db_engine, launcher, project, owner)
    released = Event()
    registered = {
        "name": "base",
        "prefix": 'manta."base"',
        "kind": "view",
        "store": store,
        "manifest": {},
        "views": {},
    }

    class Gated(httpx2.SyncByteStream):
        def __iter__(self) -> Iterator[bytes]:
            yield ndjson({"type": "step", "step": "views"})
            assert released.wait(timeout=10), "the test never released the second line"
            yield ndjson({"type": "result", "result": registered})

    launcher.answers["/registrations/base"] = lambda request: httpx2.Response(200, stream=Gated())

    # When the lines are read
    with _service(db_engine, launcher) as service:
        lines = service.put_registration(project.uuid, owner, "base", _view(store))
        first = next(lines)
        released.set()
        last = next(lines)

    # Then the first line arrived while the second was still held
    assert first.step == "views"
    assert last.result.name == "base"
    assert list(lines) == []


def test_a_registration_line_stops_the_read_at_the_result(
    db_engine: Engine,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    project_and_owner: tuple[Project, AuthenticatedUserResult],
) -> None:
    # Given a session that sends a line after its result
    launcher = datarecord_session_launcher
    project, owner = project_and_owner
    store = next(iter(launcher.stores))
    _open(db_engine, launcher, project, owner)
    registered = {"name": "base", "prefix": "p", "kind": "view", "store": store}
    registered |= {"manifest": {}, "views": {}}
    launcher.answers["/registrations/base"] = lambda request: httpx2.Response(
        200,
        content=ndjson({"type": "result", "result": registered}, {"type": "step", "step": "late"}),
    )

    # When the lines are read
    with _service(db_engine, launcher) as service:
        lines: list[DatarecordSessionRegistrationLine] = list(
            service.put_registration(project.uuid, owner, "base", _view(store))
        )

    # Then the stream ends with the result
    assert [line.type for line in lines] == ["result"]
