# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import subprocess
import sys
from concurrent.futures import Future, ThreadPoolExecutor
from inspect import iscoroutinefunction
from pathlib import Path
from threading import Event
from unittest.mock import MagicMock
from uuid import uuid4

import pytest
from anyio import to_thread
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError
from sqlalchemy.pool import NullPool

from manta import main
from manta.config import database_config
from manta.routes.v1 import health_route
from manta.services import health_service


@pytest.mark.parametrize("failure", ["connect", "query", "timeout"])
def test_health_checks_the_database_on_every_request(monkeypatch, failure: str) -> None:
    engine = MagicMock()
    monkeypatch.setattr(health_service, "get_health_engine", lambda: engine)
    connection = engine.connect.return_value.__enter__.return_value
    error = OperationalError(None, None, OSError("private connection details"))
    if failure == "query":
        connection.execute.side_effect = [error, None]
    else:
        engine.connect.side_effect = [
            TimeoutError() if failure == "timeout" else error,
            engine.connect.return_value,
        ]

    client = TestClient(main.app)
    unavailable = client.get("/v1/health")
    assert unavailable.status_code == 503
    assert unavailable.json() == {"detail": "Database unavailable"}

    recovered = client.get("/v1/health")
    assert recovered.status_code == 200
    assert recovered.json() == {"status": "ok"}


@pytest.mark.parametrize("connected_at", [2.5, 3.0])
def test_health_rejects_a_late_result(monkeypatch, connected_at: float) -> None:
    engine = MagicMock()
    monkeypatch.setattr(health_service, "get_health_engine", lambda: engine)
    monkeypatch.setattr(health_service, "monotonic", MagicMock(side_effect=[0, connected_at, 5]))

    assert TestClient(main.app).get("/v1/health").status_code == 503
    connection = engine.connect.return_value.__enter__.return_value
    assert connection.execute.call_count == int(connected_at < 3)


@pytest.mark.parametrize("ready", [True, False])
def test_overlapping_health_requests_share_only_the_pending_check(monkeypatch, ready: bool) -> None:
    service = health_service.HealthService()
    waiting = Event()

    class PendingCheck(Future[bool]):
        def result(self, timeout=None):
            waiting.set()
            return super().result(timeout)

    def check() -> bool:
        assert waiting.wait(5), "the second request should wait for the first check"
        return ready

    probe = MagicMock(side_effect=check)
    monkeypatch.setattr(health_service, "Future", PendingCheck)
    monkeypatch.setattr(service, "_check_database", probe)
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: service.database_ready(), range(2)))

    assert results == [ready, ready]
    probe.assert_called_once()
    assert service.database_ready() is ready
    assert probe.call_count == 2


def test_health_waits_only_until_timeout_and_does_not_replace_a_running_check(monkeypatch) -> None:
    service = health_service.HealthService()
    monkeypatch.setattr(health_service, "HEALTH_TIMEOUT_SECONDS", 0)
    probe = MagicMock(side_effect=service.database_ready)
    monkeypatch.setattr(service, "_check_database", probe)
    assert not service.database_ready()
    probe.assert_called_once()


def test_health_propagates_unexpected_errors_and_checks_again(monkeypatch) -> None:
    service = health_service.HealthService()
    probe = MagicMock(side_effect=[RuntimeError("unexpected failure"), True])
    monkeypatch.setattr(service, "_check_database", probe)
    with pytest.raises(RuntimeError, match="unexpected failure"):
        service.database_ready()
    assert service.database_ready()


def test_health_uses_a_synchronous_route() -> None:
    assert not iscoroutinefunction(health_route.get_health)


def test_health_opens_a_fresh_connection_with_a_timeout(monkeypatch) -> None:
    create = MagicMock()
    monkeypatch.setattr(database_config, "create_engine", create)
    monkeypatch.setattr(database_config, "database_url", lambda: "postgresql+psycopg://db")
    database_config.get_health_engine.cache_clear()
    try:
        database_config.get_health_engine()
        assert create.call_args.args == ("postgresql+psycopg://db",)
        assert create.call_args.kwargs["poolclass"] is NullPool
        options = create.call_args.kwargs["connect_args"]
        assert options["connect_timeout"] == 2
        assert options["options"] == "-c statement_timeout=1000"
    finally:
        database_config.get_health_engine.cache_clear()


def _request_threads() -> float:
    return to_thread.current_default_thread_limiter().total_tokens


@pytest.fixture
def prepared(monkeypatch: pytest.MonkeyPatch) -> list[bool]:
    """Has an entry for each time the app prepared the database, the bucket and Prefect."""
    calls: list[bool] = []
    monkeypatch.setattr(main, "prepare", lambda: calls.append(True))
    monkeypatch.setattr(main, "_read_instance_id", lambda: uuid4())
    monkeypatch.setenv("DATARECORD_SESSION_SWEEP", "false")
    return calls


def test_a_worker_that_main_started_does_not_prepare_again(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path, prepared: list[bool]
) -> None:
    # Given a worker of four that `main` started
    monkeypatch.setenv("MANTA_WORKER_STATE_DIRECTORY", str(tmp_path))
    monkeypatch.setenv("APP_WORKERS", "4")

    # When it starts to serve
    with TestClient(FastAPI(lifespan=main.serve_as_worker)) as client:
        threads = client.portal.call(_request_threads)

    # Then
    assert prepared == [], "main prepared before it started the workers"
    assert threads == 10, "four workers share the 40 request threads"


def test_an_app_that_main_did_not_start_prepares_itself(
    monkeypatch: pytest.MonkeyPatch, prepared: list[bool]
) -> None:
    # Given an app served by uvicorn directly
    monkeypatch.delenv("MANTA_WORKER_STATE_DIRECTORY", raising=False)
    monkeypatch.setenv("APP_WORKERS", "1")

    # When it starts to serve
    with TestClient(FastAPI(lifespan=main.serve_as_worker)) as client:
        threads = client.portal.call(_request_threads)

    # Then
    assert prepared == [True]
    assert threads == 40


def test_the_entry_module_does_not_import_the_app() -> None:
    # When a worker process imports the module that `manta` starts from
    check = "import sys, manta.__main__; sys.exit('manta.main' in sys.modules)"
    imported = subprocess.run([sys.executable, "-c", check], check=False)  # noqa: S603

    # Then
    assert imported.returncode == 0, (
        "a worker that imports the app before it answers health checks is replaced"
    )
