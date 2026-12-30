# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import json
import subprocess
import threading
from collections.abc import Callable, Iterator
from functools import cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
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
from integration.stack import (
    BACKEND_ENV_FILE,
    DOCKER_ENV_TEST_FILE,
    EXAMPLE_STORE,
    MAX_CONCURRENT_RUNS_PER_USER,
    REPO_ROOT,
    Deployment,
    app_environment,
    free_port,
    run_app,
    shared_deployment,
)
from keycloak import KeycloakAdmin, KeycloakOpenIDConnection
from keycloak.openid_connection import KeycloakOpenID
from mypy_boto3_s3.client import S3Client
from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import Session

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

DATARECORD_SESSION_IMAGE = "manta-datarecord-session:test"
MCP_RESOURCE_URL = "https://manta.example.org/v1/mcp"


@pytest.fixture(scope="session")
def max_concurrent_runs_per_user() -> int:
    """How many active runs the app under test allows one user."""
    return MAX_CONCURRENT_RUNS_PER_USER


@pytest.fixture(scope="session")
def deployment(request: pytest.FixtureRequest) -> Deployment:
    """The Compose stack and app server every test of the run shares (see stack.py)."""
    return shared_deployment(request)


@pytest.fixture(scope="session")
def docker_services(deployment: Deployment) -> dict[str, dict[str, str]]:
    """The host and port of each service of the shared Compose stack."""
    return deployment["services"]


@pytest.fixture(scope="session")
def postgres_service(docker_services: dict[str, dict[str, str]]) -> dict[str, str]:
    return docker_services["postgres"]


@pytest.fixture(scope="session")
def vector_postgres_service(docker_services: dict[str, dict[str, str]]) -> dict[str, str]:
    """The test vector database, migrated when the stack boots."""
    return docker_services["vector-postgres"]


@pytest.fixture(scope="session")
def seaweedfs_service(docker_services: dict[str, dict[str, str]]) -> dict[str, str]:
    return docker_services["seaweedfs"]


@pytest.fixture(scope="session")
def prefect_service(docker_services: dict[str, dict[str, str]]) -> dict[str, str]:
    return docker_services["prefect-server"]


@pytest.fixture(scope="session")
def keycloak_service(docker_services: dict[str, dict[str, str]]) -> dict[str, str | None]:
    env = dotenv_values(BACKEND_ENV_FILE)
    return {
        **docker_services["keycloak"],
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


@pytest.fixture(scope="session")
def create_user_headers(
    app_server: str, kc_admin_client: KeycloakAdmin, kc_oidc_client: KeycloakOpenID
) -> Callable[[], dict[str, str]]:
    """Returns a function that creates a user and returns their auth headers — for a test
    that needs several users of its own."""

    def create() -> dict[str, str]:
        token = kc_oidc_client.token(*_create_user(app_server, kc_admin_client, "trent"))
        return {"Authorization": f"Bearer {token['access_token']}"}

    return create


@pytest.fixture
def new_user_headers(create_user_headers: Callable[[], dict[str, str]]) -> dict[str, str]:
    """The auth headers of a user created for this test alone — for a test that depends
    on everything the user has ever done, such as how many runs they have active. Tests
    on other xdist workers share the stack, so a shared user's state is not the test's."""
    return create_user_headers()


@pytest.fixture
def second_user_headers(
    second_user: tuple[str, str], kc_oidc_client: KeycloakOpenID
) -> dict[str, str]:
    """The second user's auth headers. A fresh token per test: access tokens expire after
    a few minutes, well within a single integration session."""
    token = kc_oidc_client.token(*second_user)
    return {"Authorization": f"Bearer {token['access_token']}"}


@pytest.fixture(scope="session")
def app_env(docker_services: dict[str, dict[str, str]]) -> dict[str, str]:
    """The environment that points an app subprocess at the test stack."""
    return app_environment(docker_services)


@pytest.fixture(scope="session")
def app_server(deployment: Deployment) -> str:
    """The URL of the app the stack runs (see stack.py)."""
    return deployment["app_url"]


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
    own. Started after it, so migrations and example data are already in place. One
    per xdist worker, so only the tests of one worker share its slots and counts.

    The fake model is not Vertex AI, so the app sends it no token and looks up no
    Google Cloud credentials, whatever credentials the machine has.

    One answer at a time, so a test can fill the only slot, and a daily limit low
    enough for a test to reach. That limit is counted per user for as long as the app
    runs, so a test that counts messages uses a user of its own."""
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
    with run_app(env) as base_url:
        yield base_url


@pytest.fixture(scope="session")
def mcp_app_server(app_env: dict[str, str], app_server: str) -> Iterator[str]:
    """An app subprocess with the MCP server on, two workers and the chat off.
    `app_server` keeps MCP off, which is the default. Started after it, so migrations and
    example data are already in place."""
    env = {**app_env, "EXAMPLE_DATA_SEED": "false", "MCP_ENABLED": "true", "APP_WORKERS": "2"}
    with run_app(env) as base_url:
        yield base_url


@pytest.fixture(scope="session")
def mcp_oauth_app_server(app_env: dict[str, str], app_server: str) -> Iterator[str]:
    """`mcp_app_server`, with users able to sign in to MCP through Keycloak too."""
    env = {
        **app_env,
        "EXAMPLE_DATA_SEED": "false",
        "MCP_ENABLED": "true",
        "MCP_OAUTH_RESOURCE_URL": MCP_RESOURCE_URL,
    }
    with run_app(env) as base_url:
        yield base_url


@pytest.fixture(scope="session")
def mcp_oauth_tokens(
    kc_admin_client: KeycloakAdmin,
    keycloak_service: dict[str, str],
    second_user: tuple[str, str],
) -> dict[str, str]:
    """The tokens Keycloak issues `second_user` for MCP. They come from a client of the
    tests' own, with a password login in place of the browser that `manta-mcp` needs."""
    kc_admin_client.create_client_scope(
        {
            "name": "mcp:read",
            "protocol": "openid-connect",
            "attributes": {"include.in.token.scope": "true"},
        },
        skip_exists=True,
    )
    client_id = f"mcp-test-{uuid4()}"
    kc_admin_client.create_client(
        {
            "clientId": client_id,
            "publicClient": True,
            "standardFlowEnabled": False,
            "directAccessGrantsEnabled": True,
            "fullScopeAllowed": False,
            "defaultClientScopes": ["basic", "mcp:read"],
            "protocolMappers": [
                {
                    "name": "mcp-audience",
                    "protocol": "openid-connect",
                    "protocolMapper": "oidc-audience-mapper",
                    "config": {
                        "included.custom.audience": MCP_RESOURCE_URL,
                        "access.token.claim": "true",
                        "id.token.claim": "false",
                    },
                }
            ],
        }
    )
    client = KeycloakOpenID(
        server_url=f"http://{keycloak_service['host']}:{keycloak_service['port']}",
        realm_name=keycloak_service["realm"],
        client_id=client_id,
    )
    return client.token(*second_user, scope="openid")


@pytest.fixture(scope="session")
def app_server_with_example_projects(app_env: dict[str, str], app_server: str) -> Iterator[str]:
    """An app subprocess that gives each new user an example project, as a deployment does.
    Started after `app_server`, so migrations and example data are already in place."""
    env = {**app_env, "EXAMPLE_DATA_SEED": "false", "EXAMPLE_PROJECT_FOR_NEW_USERS": "true"}
    with run_app(env) as base_url:
        yield base_url


@pytest.fixture
def app_server_without_vector_db(app_env: dict[str, str], app_server: str) -> Iterator[str]:
    """An app subprocess whose vector database is down: nothing listens on its port.
    Started after `app_server`, so migrations and example data are already in place."""
    env = {
        **app_env,
        "EXAMPLE_DATA_SEED": "false",
        "VECTOR_POSTGRES_HOST": "127.0.0.1",
        "VECTOR_POSTGRES_PORT": str(free_port()),
    }
    with run_app(env) as base_url:
        yield base_url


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
def datarecord_session_image(docker_services: dict[str, dict[str, str]]) -> str:
    """The datarecord session's image, built from the working tree."""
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
