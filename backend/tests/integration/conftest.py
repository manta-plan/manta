# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import json
import os
import socket
import subprocess
import sys
import threading
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from functools import cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from uuid import UUID, uuid4

import boto3
import docker
import httpx2
import psycopg
import pytest
from botocore.config import Config
from datarecord import S3Credentials, Workspace
from datarecord_session_fake import FakeDatarecordSessionLauncher, SessionFaults
from dotenv import dotenv_values
from fastapi import FastAPI
from fastapi.testclient import TestClient
from keycloak import KeycloakAdmin, KeycloakOpenIDConnection
from keycloak.openid_connection import KeycloakOpenID
from mypy_boto3_s3.client import S3Client
from shards import keep_shard, register
from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import Session
from testcontainers.compose import DockerCompose

from manta.config.database_config import get_db_session
from manta.config.datarecord_config import get_datarecord_workspace
from manta.config.datarecord_session_config import (
    get_datarecord_session_http,
    get_datarecord_session_launcher,
    get_quack_upstreams,
)
from manta.config.keycloak_config import get_keycloak_openid, get_signing_keys
from manta.config.keycloak_signing_keys import SigningKeyCache
from manta.config.s3_config import get_s3_client
from manta.routes.v1 import router as v1_router
from manta.services.datarecord_session_launcher import (
    DatarecordSessionInstance,
    DatarecordSessionSpec,
    DockerDatarecordSessionLauncher,
)
from manta.services.example_data_service import ExampleDataService
from manta.services.quack_upstreams import QuackUpstreams
from manta.services.worker_state import worker_state_path

REPO_ROOT = Path(__file__).resolve().parents[3]
DOCKER_DIR = REPO_ROOT / "docker"
BACKEND_ENV_FILE = REPO_ROOT / "backend" / ".env"
DOCKER_ENV_TEST_FILE = REPO_ROOT / "docker" / ".env.test"
EXAMPLE_STORE = "HRV-SVN-aggregated"
DATARECORD_SESSION_IMAGE = "manta-datarecord-session:test"
MAX_CONCURRENT_RUNS_PER_USER = 4
"""The app under test's MANTA_MAX_CONCURRENT_RUNS_PER_USER. Set here rather than left
to backend/.env, whose value suits a deployment: most tests start their runs as the
same user and several do not wait for them to finish."""


def _images_prebuilt() -> bool:
    """Whether the images the stack builds from the working tree are already built and
    tagged, as CI does before the tests with its own layer cache (MANTA_TEST_IMAGES_PREBUILT)."""
    return os.environ.get("MANTA_TEST_IMAGES_PREBUILT", "false").lower() == "true"


def pytest_configure(config: pytest.Config) -> None:
    register(config)


@pytest.hookimpl(tryfirst=True)
def pytest_collection_modifyitems(config: pytest.Config, items: list[pytest.Item]) -> None:
    """Keeps the tests of the shard MANTA_TEST_SHARD asks for (see shards.py), and sends
    every one to one xdist worker (with `--dist loadgroup`), so only that worker boots the
    shared Compose stack."""
    keep_shard(config, items)
    here = Path(__file__).parent
    for item in items:
        if item.path.is_relative_to(here):
            item.add_marker(pytest.mark.xdist_group("integration"))


def _print_logs(config: pytest.Config, label: str, stdout: str, stderr: str) -> None:
    """Prints past pytest's capture, so the logs show even when every test passed. To
    stderr, since an xdist worker's stdout never reaches the terminal."""
    with config.pluginmanager.getplugin("capturemanager").global_and_fixture_disabled():
        print(f"\n----- {label} logs -----\n{stdout}", file=sys.stderr)
        if stderr:
            print(f"----- {label} stderr -----\n{stderr}", file=sys.stderr)


@pytest.fixture(scope="session")
def max_concurrent_runs_per_user() -> int:
    """How many active runs the app under test allows one user."""
    return MAX_CONCURRENT_RUNS_PER_USER


@pytest.fixture(scope="session")
def docker_services(pytestconfig: pytest.Config) -> Iterator[DockerCompose]:
    """Boots the same stack dev uses, via compose-test-services.yaml (which
    includes compose-dev-services.yaml wholesale) isolated under its own
    Compose project name and ephemeral host ports (see docker/.env.test).
    Shared by every per-service fixture below so the stack only boots once.

    Compose prefers the process environment over its env files, and an xdist worker
    has loaded backend/.env into it, so docker/.env.test is set there as well."""
    with pytest.MonkeyPatch.context() as env:
        for name, value in dotenv_values(DOCKER_ENV_TEST_FILE).items():
            env.setenv(name, value or "")
        with DockerCompose(
            DOCKER_DIR,
            compose_file_name="compose-test-services.yaml",
            env_file=[str(BACKEND_ENV_FILE), str(DOCKER_ENV_TEST_FILE)],
            # Otherwise images built before a change to runner or playbook-library are
            # reused, and the tests silently run the old code.
            build=not _images_prebuilt(),
        ) as compose:
            yield compose
            # Fetched before `stop()` removes the containers — covers the whole session.
            # Requires decoding first as a log can contain bytes that are not UTF-8.
            logs = subprocess.run(  # noqa: S603 — fixed args, no untrusted input
                [*compose.compose_command_property, "logs"],
                cwd=DOCKER_DIR,
                capture_output=True,
                check=True,
            )
            _print_logs(
                pytestconfig,
                "docker services",
                logs.stdout.decode(errors="replace"),
                logs.stderr.decode(errors="replace"),
            )


@pytest.fixture(scope="session")
def postgres_service(docker_services: DockerCompose) -> dict[str, str | None]:
    host, port = docker_services.get_service_host_and_port("postgres", 5432)
    return {"host": host, "port": str(port)}


@pytest.fixture(scope="session")
def vector_postgres_service(docker_services: DockerCompose) -> dict[str, str | None]:
    host, port = docker_services.get_service_host_and_port("vector-postgres", 5432)
    return {"host": host, "port": str(port)}


@pytest.fixture(scope="session")
def vector_db_migrated(vector_postgres_service: dict[str, str]) -> None:
    """Migrates the test vector database in a subprocess, as `manta-ingest-docs` does
    before it ingests. The app does not migrate it at startup."""
    subprocess.run(  # noqa: S603 — fixed args, no untrusted input
        [
            sys.executable,
            "-c",
            "from manta.migrations.runner import run_vector_migrations; run_vector_migrations()",
        ],
        env={
            **os.environ,
            "VECTOR_POSTGRES_HOST": vector_postgres_service["host"],
            "VECTOR_POSTGRES_PORT": vector_postgres_service["port"],
        },
        check=True,
    )


@pytest.fixture(scope="session")
def seaweedfs_service(docker_services: DockerCompose) -> dict[str, str | None]:
    host, port = docker_services.get_service_host_and_port("seaweedfs", 8333)
    return {"host": host, "port": str(port)}


@pytest.fixture(scope="session")
def prefect_service(docker_services: DockerCompose) -> dict[str, str]:
    host, port = docker_services.get_service_host_and_port("prefect-server", 4200)
    return {
        "host": host,
        "port": str(port),
        "auth_string": os.environ.get(
            "PREFECT_API_AUTH_STRING",
            str(dotenv_values(BACKEND_ENV_FILE)["PREFECT_API_AUTH_STRING"]),
        ),
    }


@pytest.fixture(scope="session")
def keycloak_service(docker_services: DockerCompose) -> dict[str, str | None]:
    host, port = docker_services.get_service_host_and_port("keycloak", 8080)
    env = dotenv_values(BACKEND_ENV_FILE)
    return {
        "host": host,
        "port": str(port),
        "realm": env["KEYCLOAK_REALM"],
        "client_id": env["IDP_CLIENT_ID"],
        "client_secret": env["IDP_CLIENT_SECRET"],
        "admin_username": env["KEYCLOAK_ADMIN_USERNAME"],
        "admin_password": env["KEYCLOAK_ADMIN_PASSWORD"],
    }


@pytest.fixture(scope="session")
def db_connection(postgres_service: dict[str, str]) -> Iterator[psycopg.Connection]:
    """A direct connection to the same Postgres the app under test uses, for
    asserting on rows the app is expected to have persisted."""
    env = dotenv_values(BACKEND_ENV_FILE)
    with psycopg.connect(
        host=postgres_service["host"],
        port=postgres_service["port"],
        user=env["POSTGRES_USER"],
        password=env["POSTGRES_PASSWORD"],
        dbname=env["POSTGRES_DB"],
        autocommit=True,
    ) as conn:
        yield conn


@pytest.fixture(scope="session")
def prefect_db_connection(postgres_service: dict[str, str]) -> Iterator[psycopg.Connection]:
    """A direct connection to Prefect's own Postgres database (see
    docker/conf/postgres-init/create-prefect-db.sh), for asserting Prefect is
    actually persisting state there rather than falling back to SQLite."""
    env = dotenv_values(BACKEND_ENV_FILE)
    with psycopg.connect(
        host=postgres_service["host"],
        port=postgres_service["port"],
        user=env["PREFECT_DB_USER"],
        password=env["PREFECT_DB_PASSWORD"],
        dbname=env["PREFECT_DB_NAME"],
        autocommit=True,
    ) as conn:
        yield conn


@pytest.fixture(scope="session")
def prefect_role_app_db_connection(
    postgres_service: dict[str, str],
) -> Iterator[psycopg.Connection]:
    """A connection to the *app's* database, authenticated as Prefect's own
    Postgres role — for asserting that role is confined to its own database
    (see docker/conf/postgres-init/create-prefect-db.sh) and can't read the
    app's tables."""
    env = dotenv_values(BACKEND_ENV_FILE)
    with psycopg.connect(
        host=postgres_service["host"],
        port=postgres_service["port"],
        user=env["PREFECT_DB_USER"],
        password=env["PREFECT_DB_PASSWORD"],
        dbname=env["POSTGRES_DB"],
        autocommit=True,
    ) as conn:
        yield conn


@pytest.fixture(scope="session")
def s3_client(seaweedfs_service: dict[str, str]) -> S3Client:
    env = dotenv_values(BACKEND_ENV_FILE)
    return boto3.client(  # pyright: ignore[reportUnknownMemberType]
        "s3",
        endpoint_url=f"http://{seaweedfs_service['host']}:{seaweedfs_service['port']}",
        aws_access_key_id=env["S3_ACCESS_KEY"],
        aws_secret_access_key=env["S3_SECRET_KEY"],
        region_name="eu-central-1",
        config=Config(s3={"addressing_style": "path"}),
    )


@pytest.fixture(scope="session")
def workspace(seaweedfs_service: dict[str, str]) -> Iterator[Workspace]:
    """A datarecord workspace on the test stack's SeaweedFS, with the app's key."""
    env = dotenv_values(BACKEND_ENV_FILE)
    workspace = Workspace(
        credentials=S3Credentials(
            key_id=env["S3_ACCESS_KEY"],
            secret=env["S3_SECRET_KEY"],
            endpoint=f"http://{seaweedfs_service['host']}:{seaweedfs_service['port']}",
            url_style="path",
        )
    )
    yield workspace
    workspace.close()


@pytest.fixture(scope="session")
def db_engine(postgres_service: dict[str, str], app_server: str) -> Iterator[Engine]:
    """An engine on the app's database, migrated by the app at startup."""
    env = dotenv_values(BACKEND_ENV_FILE)
    engine = create_engine(
        f"postgresql+psycopg://{env['POSTGRES_USER']}:{env['POSTGRES_PASSWORD']}"
        f"@{postgres_service['host']}:{postgres_service['port']}/{env['POSTGRES_DB']}"
    )
    yield engine
    engine.dispose()


@pytest.fixture(scope="session")
def example_store(
    s3_client: S3Client, db_engine: Engine
) -> Iterator[Callable[[str], dict[str, dict[str, str]]]]:
    """Returns a function that copies the example datarecord store the app downloaded on
    startup under a project's own prefix (once per project), the same way new users'
    example projects are filled, and returns the run payload fields for its `base`
    revision — a real starting record for tests that run a playbook to completion."""
    with Session(db_engine) as db:
        service = ExampleDataService(db, s3_client, dotenv_values(BACKEND_ENV_FILE)["S3_BUCKET"])

        @cache
        def copy(project_uuid: str) -> dict[str, dict[str, str]]:
            service.copy_to_project(UUID(project_uuid), [EXAMPLE_STORE])
            record = service.data_record(UUID(project_uuid), EXAMPLE_STORE)
            return {"data_record": record.model_dump(mode="json")}

        yield copy


@pytest.fixture(scope="session")
def example_store_exists(s3_client: S3Client) -> Callable[[str], bool]:
    """Returns whether a project has the example datarecord store (see example_store)."""
    bucket = dotenv_values(BACKEND_ENV_FILE)["S3_BUCKET"]

    def exists(project_uuid: str) -> bool:
        key = f"{project_uuid}/{EXAMPLE_STORE}/store.json"
        return s3_client.list_objects_v2(Bucket=bucket, Prefix=key).get("KeyCount") == 1

    return exists


@pytest.fixture(scope="session")
def kc_oidc_client(keycloak_service: dict[str, str]) -> KeycloakOpenID:
    return KeycloakOpenID(
        server_url=f"http://{keycloak_service['host']}:{keycloak_service['port']}",
        realm_name=keycloak_service["realm"],
        client_id=keycloak_service["client_id"],
        client_secret_key=keycloak_service["client_secret"],
    )


@pytest.fixture(scope="session")
def kc_admin_client(keycloak_service: dict[str, str]) -> KeycloakAdmin:
    kc_adm_connection = KeycloakOpenIDConnection(
        server_url=f"http://{keycloak_service['host']}:{keycloak_service['port']}",
        realm_name=keycloak_service["realm"],
        user_realm_name="master",  # kcadmin only exists in master; target ops at manta
        username=keycloak_service["admin_username"],
        password=keycloak_service["admin_password"],
    )
    return KeycloakAdmin(connection=kc_adm_connection)


def _create_user(app_server: str, kc_admin_client: KeycloakAdmin, name: str) -> tuple[str, str]:
    """Creates a user via the Keycloak admin API and logs them in once, so their manta
    user exists. Returns their username and password."""
    username = f"{name}-{uuid4()}"
    password = f"{name}-password"
    kc_admin_client.create_user(
        {
            "username": username,
            "enabled": True,
            "emailVerified": True,
            "email": f"{username}@example.com",
            "credentials": [{"type": "password", "value": password, "temporary": False}],
        }
    )

    response = httpx2.post(
        f"{app_server}/v1/auth/login", json={"username": username, "password": password}
    )
    assert response.status_code == 200
    return username, password


@pytest.fixture(scope="session")
def second_user(app_server: str, kc_admin_client: KeycloakAdmin) -> tuple[str, str]:
    """A second, distinct identity's username and password — for asserting
    that one user can't act on another user's resources (e.g. project ownership
    checks). Session-scoped: created once via the Keycloak admin API, logged in once
    so its manta user exists, and reused by every test that needs a non-owner, rather
    than provisioning a fresh Keycloak user per test."""
    return _create_user(app_server, kc_admin_client, "mallory")


@pytest.fixture
def new_user_headers(
    app_server: str, kc_admin_client: KeycloakAdmin, kc_oidc_client: KeycloakOpenID
) -> dict[str, str]:
    """The auth headers of a user created for this test alone — for a test that depends
    on everything the user has ever done, such as how many runs they have active."""
    token = kc_oidc_client.token(*_create_user(app_server, kc_admin_client, "trent"))
    return {"Authorization": f"Bearer {token['access_token']}"}


@pytest.fixture
def second_user_headers(
    second_user: tuple[str, str], kc_oidc_client: KeycloakOpenID
) -> dict[str, str]:
    """The second user's auth headers. A fresh token per test: access tokens expire after
    a few minutes, well within a single integration session."""
    token = kc_oidc_client.token(*second_user)
    return {"Authorization": f"Bearer {token['access_token']}"}


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _wait_until_healthy(base_url: str, process: subprocess.Popen, timeout: float = 60.0) -> None:  # pyright: ignore[reportMissingTypeArgument]
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError(f"app process exited early with code {process.returncode}")
        try:
            httpx2.get(f"{base_url}/v1/health", timeout=1.0)
            return
        except httpx2.TransportError:
            time.sleep(0.2)
    raise TimeoutError(f"app did not become healthy within {timeout}s")


@pytest.fixture(scope="session")
def app_env(
    postgres_service: dict[str, str],
    vector_postgres_service: dict[str, str],
    seaweedfs_service: dict[str, str],
    prefect_service: dict[str, str],
    keycloak_service: dict[str, str],
) -> dict[str, str]:
    """The environment that points an app subprocess at the test stack."""
    return {
        **os.environ,
        "POSTGRES_HOST": postgres_service["host"],
        "POSTGRES_PORT": postgres_service["port"],
        "VECTOR_POSTGRES_HOST": vector_postgres_service["host"],
        "VECTOR_POSTGRES_PORT": vector_postgres_service["port"],
        "S3_HOST": seaweedfs_service["host"],
        "S3_PORT": seaweedfs_service["port"],
        "PREFECT_API_URL": f"http://{prefect_service['host']}:{prefect_service['port']}/api",
        "PREFECT_API_AUTH_STRING": prefect_service["auth_string"],
        "KEYCLOAK_HOST": keycloak_service["host"],
        "KEYCLOAK_PORT": keycloak_service["port"],
        # Only the small store every test needs, instead of all of them.
        "EXAMPLE_DATA_STORES": EXAMPLE_STORE,
        "MANTA_MAX_CONCURRENT_RUNS_PER_USER": str(MAX_CONCURRENT_RUNS_PER_USER),
        "DATARECORD_SESSION_SWEEP": "false",
        # More than one, so a limit that one worker alone kept shows as a failing test.
        "APP_WORKERS": "2",
    }


@contextmanager
def _run_app(env: dict[str, str]) -> Iterator[str]:
    port = _free_port()
    base_url = f"http://127.0.0.1:{port}"
    process = subprocess.Popen(  # noqa: S603 — fixed args, no untrusted input
        [sys.executable, "-m", "manta"],
        env={**env, "APP_HOST": "127.0.0.1", "APP_PORT": str(port)},
    )
    try:
        _wait_until_healthy(base_url, process)
        yield base_url
    finally:
        process.terminate()
        process.wait(timeout=10)


@pytest.fixture(scope="session")
def app_server(app_env: dict[str, str]) -> Iterator[str]:
    """Runs the real app as a host subprocess on a free port, so the integration
    suite exercises an actual HTTP round trip instead of an in-process ASGI call."""
    with _run_app(app_env) as base_url:
        yield base_url


class FakeChatModel:
    """A stand-in for the chat model: an OpenAI-compatible chat-completions API that
    answers by what the last message of the user says.

    - `use tool <name> <json arguments>`: calls that tool, then answers with the
      tool's result word for word, so a test can read what the model was given.
    - `slow`: streams the start of an answer, then waits for `release` before the rest.
    - anything else: streams a short answer.
    """

    def __init__(self) -> None:
        self.release = threading.Event()
        self.payloads: list[dict] = []
        """Every request body received, oldest first."""

        fake = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:  # noqa: N802 — the name http.server calls
                length = int(self.headers["Content-Length"])
                payload = json.loads(self.rfile.read(length))
                fake.payloads.append(payload)
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.end_headers()
                try:
                    for chunk in fake._chunks(payload):
                        self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode())
                        self.wfile.flush()
                    self.wfile.write(b"data: [DONE]\n\n")
                # The app hung up, which is what cancelling an answer does.
                except OSError:
                    return

            def log_message(self, *_args) -> None:
                pass

        self._server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.base_url = f"http://127.0.0.1:{self._server.server_port}/v1"
        threading.Thread(target=self._server.serve_forever, daemon=True).start()

    def close(self) -> None:
        self.release.set()
        self._server.shutdown()
        self._server.server_close()

    def _chunks(self, payload: dict) -> Iterator[dict]:
        messages = payload["messages"]
        question = next(m["content"] for m in reversed(messages) if m["role"] == "user")
        if messages[-1]["role"] == "tool":
            yield _text_chunk(messages[-1]["content"])
        elif question.startswith("use tool "):
            name, arguments = question.removeprefix("use tool ").split(" ", 1)
            call = {"index": 0, "id": "call_1", "function": {"name": name, "arguments": arguments}}
            yield {"choices": [{"index": 0, "delta": {"tool_calls": [call]}}]}
        elif question == "slow":
            yield _text_chunk("Thinking")
            self.release.wait(timeout=30)
            yield _text_chunk(" it over.")
            yield _text_chunk(" Done.")
        else:
            yield _text_chunk("Hello")
            yield _text_chunk(" from the fake model.")
        yield {"choices": [], "usage": {"prompt_tokens": 12, "completion_tokens": 5}}


def _text_chunk(text: str) -> dict:
    return {"choices": [{"index": 0, "delta": {"content": text}, "finish_reason": None}]}


@pytest.fixture(scope="session")
def fake_chat_model() -> Iterator[FakeChatModel]:
    fake = FakeChatModel()
    yield fake
    fake.close()


@pytest.fixture(scope="session")
def chat_app_server(
    app_env: dict[str, str], app_server: str, fake_chat_model: FakeChatModel
) -> Iterator[str]:
    """A second app subprocess with the chat enabled and pointed at the fake model.
    `app_server` keeps the chat disabled, which is the default and has tests of its
    own. Started after it, so migrations and example data are already in place.

    The fake model is not Vertex AI, so the app sends it no token and looks up no
    Google Cloud credentials, whatever credentials the machine has.

    One answer at a time, so a test can fill the only slot, and a daily limit low
    enough for a test to reach. That limit is counted per user for as long as the app
    runs, so a test that uses it up must be a file's last one."""
    env = {
        **app_env,
        "EXAMPLE_DATA_SEED": "false",
        "CHAT_ENABLED": "true",
        "CHAT_BASE_URL": fake_chat_model.base_url,
        "CHAT_EMBED_BASE_URL": fake_chat_model.base_url,
        "CHAT_MODEL": "fake-model",
        "CHAT_MAX_CONCURRENT": "1",
        "CHAT_DAILY_MESSAGE_LIMIT": "12",
    }
    with _run_app(env) as base_url:
        yield base_url


@pytest.fixture
def app_server_without_vector_db(app_env: dict[str, str], app_server: str) -> Iterator[str]:
    """An app subprocess whose vector database is down: nothing listens on its port.
    Started after `app_server`, so migrations and example data are already in place.
    One worker, which serves the app in the process that started it, rather than
    another that imports it again: no test of it counts anything across workers."""
    env = {
        **app_env,
        "APP_WORKERS": "1",
        "EXAMPLE_DATA_SEED": "false",
        "VECTOR_POSTGRES_HOST": "127.0.0.1",
        "VECTOR_POSTGRES_PORT": str(_free_port()),
    }
    with _run_app(env) as base_url:
        yield base_url


@pytest.fixture
def admin_headers(app_server: str, kc_oidc_client: KeycloakOpenID) -> dict[str, str]:
    """manta-admin's auth headers, with its manta user created by logging in through the app."""
    response = httpx2.post(
        f"{app_server}/v1/auth/login", json={"username": "manta-admin", "password": "manta-admin"}
    )
    assert response.status_code == 200
    token = kc_oidc_client.token("manta-admin", "manta-admin")
    return {"Authorization": f"Bearer {token['access_token']}"}


@pytest.fixture
def datarecord_session_launcher() -> FakeDatarecordSessionLauncher:
    return FakeDatarecordSessionLauncher(stores={EXAMPLE_STORE})


def _routes_in_process(
    db_engine: Engine, kc_oidc_client: KeycloakOpenID, overrides: dict[Callable, Callable]
) -> FastAPI:
    """The app's routes, on the test stack's database and Keycloak, with `overrides`."""

    def db_session() -> Iterator[Session]:
        with Session(db_engine) as db:
            yield db

    signing_keys = SigningKeyCache(fetch_jwks=kc_oidc_client.certs, ttl_seconds=600)
    app = FastAPI()
    app.include_router(v1_router)
    quack_upstreams = QuackUpstreams(worker_state_path(f"quack-upstreams-{uuid4()}"))
    app.dependency_overrides = {
        get_db_session: db_session,
        get_keycloak_openid: lambda: kc_oidc_client,
        get_signing_keys: lambda: signing_keys,
        get_quack_upstreams: lambda: quack_upstreams,
        **overrides,
    }
    return app


@pytest.fixture
def datarecord_session_api(
    db_engine: Engine,
    kc_oidc_client: KeycloakOpenID,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
) -> Iterator[TestClient]:
    """The app's routes in process, on the test stack, with sessions from
    datarecord_session_launcher instead of Docker."""
    overrides = {
        get_datarecord_session_launcher: lambda: datarecord_session_launcher,
        get_datarecord_session_http: lambda: datarecord_session_launcher.http,
    }
    with TestClient(_routes_in_process(db_engine, kc_oidc_client, overrides)) as client:
        yield client


class _ReachableDockerLauncher(DockerDatarecordSessionLauncher):
    """The Docker launcher with each instance at its address on the network: the tests run
    on the host, which does not resolve a container's name."""

    def start(self, spec: DatarecordSessionSpec) -> DatarecordSessionInstance:
        instance = super().start(spec)
        networks = self.client.containers.get(instance.ref).attrs["NetworkSettings"]["Networks"]
        return DatarecordSessionInstance(
            ref=instance.ref, endpoint=networks[self.network]["IPAddress"]
        )


@pytest.fixture(scope="session")
def datarecord_session_image(docker_services: DockerCompose) -> str:
    """The datarecord session's image, built from the working tree."""
    if not _images_prebuilt():
        subprocess.run(  # noqa: S603 — fixed args, no untrusted input
            ["docker", "build", "--quiet", "--tag", DATARECORD_SESSION_IMAGE, "."],  # noqa: S607
            cwd=REPO_ROOT / "datarecord-session",
            check=True,
        )
    return DATARECORD_SESSION_IMAGE


@pytest.fixture
def docker_datarecord_session_launcher(
    datarecord_session_image: str,
) -> Iterator[DockerDatarecordSessionLauncher]:
    """Starts real session containers on the test stack's network, and removes them after."""
    launcher = _ReachableDockerLauncher(
        docker.from_env(),
        image=datarecord_session_image,
        network=str(dotenv_values(DOCKER_ENV_TEST_FILE)["DATARECORD_SESSION_NETWORK"]),
        s3_endpoint="http://seaweedfs:8333",
    )
    yield launcher
    for ref in launcher.list():
        launcher.stop(ref)


@pytest.fixture
def session_faults() -> SessionFaults:
    return SessionFaults()


@pytest.fixture
def datarecord_api(
    db_engine: Engine,
    kc_oidc_client: KeycloakOpenID,
    docker_datarecord_session_launcher: DockerDatarecordSessionLauncher,
    s3_client: S3Client,
    workspace: Workspace,
    session_faults: SessionFaults,
) -> Iterator[TestClient]:
    """The app's routes in process, on the test stack's SeaweedFS, with real session
    containers reached through `session_faults`: `s3_client` is the app's own, so its
    events reach the app's writes."""
    with httpx2.Client(timeout=60, transport=session_faults) as http:
        overrides = {
            get_s3_client: lambda: s3_client,
            get_datarecord_workspace: lambda: workspace,
            get_datarecord_session_launcher: lambda: docker_datarecord_session_launcher,
            get_datarecord_session_http: lambda: http,
        }
        with TestClient(_routes_in_process(db_engine, kc_oidc_client, overrides)) as client:
            yield client
