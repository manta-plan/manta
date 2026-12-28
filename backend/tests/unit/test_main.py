# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import subprocess
import sys
from pathlib import Path
from threading import Event
from unittest.mock import MagicMock
from uuid import uuid4

import pytest
from anyio import to_thread
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError
from sqlalchemy.exc import TimeoutError as PoolTimeout

from manta import main
from manta.routes.v1 import health_route
from manta.services import instance_service


@pytest.mark.parametrize("failure", ["connect", "query", "pool"])
def test_health_checks_the_database_on_every_request(monkeypatch, failure: str) -> None:
    engine = MagicMock()
    monkeypatch.setattr(instance_service, "get_engine", lambda: engine)
    connection = engine.connect.return_value.__enter__.return_value
    error = OperationalError(None, None, OSError("private connection details"))
    if failure == "query":
        connection.execute.side_effect = [error, None]
    else:
        engine.connect.side_effect = [
            PoolTimeout() if failure == "pool" else error,
            engine.connect.return_value,
        ]

    client = TestClient(main.app)
    unavailable = client.get("/v1/health")
    assert unavailable.status_code == 503
    assert unavailable.json() == {"detail": "Database unavailable"}

    recovered = client.get("/v1/health")
    assert recovered.status_code == 200
    assert recovered.json() == {"status": "ok"}


def test_health_timeouts_do_not_start_more_checks_while_the_database_stalls(monkeypatch) -> None:
    app = FastAPI()
    app.include_router(health_route.router)
    resume = Event()
    check = MagicMock(side_effect=lambda: resume.wait(timeout=5))
    monkeypatch.setattr(health_route, "HEALTH_TIMEOUT_SECONDS", 0.1)
    monkeypatch.setattr(health_route, "check_database", check)
    with TestClient(app) as client:
        try:
            for _ in range(3):
                response = client.get("/health")
                assert response.status_code == 503
                assert response.json() == {"detail": "Database unavailable"}
            check.assert_called_once_with()
        finally:
            resume.set()

        assert client.get("/health").status_code == 200
        check.reset_mock()
        assert client.get("/health").status_code == 200
        check.assert_called_once_with()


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
