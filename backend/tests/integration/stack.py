# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The deployment the integration tests run against: the Compose stack and the app
server, shared by every test of a run.

The process that starts the run boots it: the xdist controller, or the only process
without xdist. The controller passes its description to each xdist worker in
`workerinput`. A pytest plugin that tests/conftest.py loads, so the controller has
these hooks even though it never collects tests/integration itself."""

import os
import socket
import subprocess
import sys
import tempfile
import time
from collections.abc import Generator, Iterator
from contextlib import ExitStack, contextmanager
from fnmatch import fnmatch
from pathlib import Path
from typing import IO, TypedDict

import httpx2
import pytest
from dotenv import dotenv_values
from testcontainers.compose import DockerCompose
from xdist import is_xdist_worker
from xdist.workermanage import WorkerController

INTEGRATION_DIR = Path(__file__).parent
REPO_ROOT = INTEGRATION_DIR.parents[2]
DOCKER_DIR = REPO_ROOT / "docker"
BACKEND_ENV_FILE = REPO_ROOT / "backend" / ".env"
DOCKER_ENV_TEST_FILE = DOCKER_DIR / ".env.test"
EXAMPLE_STORE = "HRV-SVN-aggregated"
TEST_BLOCK_LIBRARY = "manta_test_blocks"
"""The block library the app under test offers, instead of playbook_library: its blocks
do no modelling, so a playbook run takes seconds. Its job image is built by
docker/compose-test-services.yaml."""
TEST_BLOCK_LIBRARY_PATH = INTEGRATION_DIR / "block_library"
"""The folder TEST_BLOCK_LIBRARY is imported from."""
APP_STOP_TIMEOUT = 60.0
"""How long an app subprocess gets to stop. It writes its coverage data as it stops, which
takes a while when every core of the CI runner is busy."""
MAX_CONCURRENT_RUNS_PER_USER = 4
"""The app under test's MANTA_MAX_CONCURRENT_RUNS_PER_USER. Set here rather than left
to backend/.env, whose value suits a deployment: a test may start as many runs as this
and not wait for them to finish."""
SERVICE_PORTS = {
    "postgres": 5432,
    "vector-postgres": 5432,
    "seaweedfs": 8333,
    "prefect-server": 4200,
    "keycloak": 8080,
}
"""Each Compose service the tests reach, with the port it listens on in its container."""


class Deployment(TypedDict):
    services: dict[str, dict[str, str]]
    """The host and port of each service in SERVICE_PORTS, by its Compose name, and the
    auth string of prefect-server."""
    app_url: str


_DEPLOYMENT = pytest.StashKey[Deployment]()
_APP = pytest.StashKey[ExitStack]()
_SERVICES = pytest.StashKey[ExitStack]()
_WORKERINPUT_KEY = "manta_deployment"


def shared_deployment(request: pytest.FixtureRequest) -> Deployment:
    """The deployment the process that started the run booted."""
    config = request.config
    if is_xdist_worker(request):
        workerinput: dict = config.workerinput  # pyright: ignore[reportAttributeAccessIssue]
        booted = workerinput.get(_WORKERINPUT_KEY)
    else:
        booted = config.stash.get(_DEPLOYMENT, None)
    if booted is None:
        raise RuntimeError(
            f"No integration test stack was booted, since the pytest arguments {config.args} "
            f"name neither {INTEGRATION_DIR} nor a folder above it"
        )
    return booted


def app_environment(services: dict[str, dict[str, str]]) -> dict[str, str]:
    """The environment that points an app subprocess at the test stack."""
    python_path = filter(None, [str(TEST_BLOCK_LIBRARY_PATH), os.environ.get("PYTHONPATH")])
    return {
        **os.environ,
        "PYTHONPATH": os.pathsep.join(python_path),
        "MANTA_BLOCK_SOURCES": TEST_BLOCK_LIBRARY,
        "POSTGRES_HOST": services["postgres"]["host"],
        "POSTGRES_PORT": services["postgres"]["port"],
        "VECTOR_POSTGRES_HOST": services["vector-postgres"]["host"],
        "VECTOR_POSTGRES_PORT": services["vector-postgres"]["port"],
        "S3_HOST": services["seaweedfs"]["host"],
        "S3_PORT": services["seaweedfs"]["port"],
        "PREFECT_API_URL": (
            f"http://{services['prefect-server']['host']}:{services['prefect-server']['port']}/api"
        ),
        "PREFECT_API_AUTH_STRING": services["prefect-server"]["auth_string"],
        "KEYCLOAK_HOST": services["keycloak"]["host"],
        "KEYCLOAK_PORT": services["keycloak"]["port"],
        # Only the small store every test needs, instead of all of them.
        "EXAMPLE_DATA_STORES": EXAMPLE_STORE,
        # Each test logs in users of its own, and a copy of the example store for each
        # would load the shared app on every login. A test that needs it starts its own app.
        "EXAMPLE_PROJECT_FOR_NEW_USERS": "false",
        "MANTA_MAX_CONCURRENT_RUNS_PER_USER": str(MAX_CONCURRENT_RUNS_PER_USER),
        "DATARECORD_SESSION_SWEEP": "false",
        # More than one, so a limit that one worker alone kept shows as a failing test.
        "APP_WORKERS": "2",
    }


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _wait_until_healthy(base_url: str, process: subprocess.Popen, timeout: float = 120.0) -> None:  # pyright: ignore[reportMissingTypeArgument]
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


@contextmanager
def run_app(env: dict[str, str], log: IO[str] | None = None) -> Iterator[str]:
    """Runs the real app as a host subprocess on a free port, so the integration suite
    exercises an actual HTTP round trip instead of an in-process ASGI call. Writes its
    output to `log`, or to this process's own output without one."""
    port = free_port()
    base_url = f"http://127.0.0.1:{port}"
    process = subprocess.Popen(  # noqa: S603 — fixed args, no untrusted input
        [sys.executable, "-m", "manta"],
        env={**env, "APP_HOST": "127.0.0.1", "APP_PORT": str(port)},
        stdout=log,
        stderr=subprocess.STDOUT if log else None,
    )
    try:
        _wait_until_healthy(base_url, process)
        yield base_url
    finally:
        process.terminate()
        process.wait(timeout=APP_STOP_TIMEOUT)


def _print_logs(config: pytest.Config, label: str, stdout: str, stderr: str = "") -> None:
    """Prints past pytest's capture, so the logs show even when every test passed."""
    with config.pluginmanager.getplugin("capturemanager").global_and_fixture_disabled():
        print(f"\n----- {label} logs -----\n{stdout}", file=sys.stderr)
        if stderr:
            print(f"----- {label} stderr -----\n{stderr}", file=sys.stderr)


def _print_file(config: pytest.Config, label: str, log: IO[str]) -> None:
    log.seek(0)
    _print_logs(config, label, log.read())


def _runs_integration_tests(config: pytest.Config) -> bool:
    """Whether this pytest run collects integration tests, so the stack has to start.

    It does when the arguments name either of these:

    - A file or folder inside tests/integration, unless `--deselect` removes it.
      pytest collects a path named in its arguments even under an `--ignore`d folder.
    - tests/integration or a folder above it, unless `--ignore`, `--ignore-glob` or
      `--deselect` leaves out tests/integration.

    A `--collect-only` run never needs the stack. The answer comes from the arguments
    alone, because the controller starts the stack before anything is collected: only
    xdist's workers collect.
    """
    if config.getoption("collectonly"):
        return False
    invocation_dir = config.invocation_params.dir
    paths = [Path(invocation_dir, arg.split("::")[0]).resolve() for arg in config.args]
    deselected = [
        Path(config.rootpath, nodeid).resolve()
        for nodeid in config.getoption("deselect") or []
        if "::" not in nodeid
    ]
    named = [
        path
        for path in paths
        if path.is_relative_to(INTEGRATION_DIR)
        and not any(path.is_relative_to(gone) for gone in deselected)
    ]
    if named:
        return True
    excluded = deselected + [
        Path(invocation_dir, arg).resolve() for arg in config.getoption("ignore") or []
    ]
    globs = [str(Path(invocation_dir, glob)) for glob in config.getoption("ignore_glob") or []]
    if any(INTEGRATION_DIR.is_relative_to(path) for path in excluded) or any(
        fnmatch(str(INTEGRATION_DIR), glob) for glob in globs
    ):
        return False
    return any(INTEGRATION_DIR.is_relative_to(path) for path in paths)


def _migrate_vector_db(vector_postgres: dict[str, str]) -> None:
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
            "VECTOR_POSTGRES_HOST": vector_postgres["host"],
            "VECTOR_POSTGRES_PORT": vector_postgres["port"],
        },
        check=True,
    )


def _endpoint(compose: DockerCompose, service: str, port: int) -> dict[str, str]:
    host, host_port = compose.get_service_host_and_port(service, port)
    return {"host": str(host), "port": str(host_port)}


def _print_compose_logs(config: pytest.Config, compose: DockerCompose) -> None:
    """Fetched before `stop()` removes the containers, so it covers the whole session.
    Decoded here, as a log can contain bytes that are not UTF-8."""
    logs = subprocess.run(  # noqa: S603 — fixed args, no untrusted input
        [*compose.compose_command_property, "logs"],
        cwd=DOCKER_DIR,
        capture_output=True,
        check=True,
    )
    _print_logs(
        config,
        "docker services",
        logs.stdout.decode(errors="replace"),
        logs.stderr.decode(errors="replace"),
    )


def pytest_sessionstart(session: pytest.Session) -> None:
    """Boots the same stack dev uses, compose-dev-services.yaml, with
    compose-test-services.yaml on top: isolated under its own Compose project name and
    ephemeral host ports (see docker/.env.test), and running the test block library's
    blocks in a slim image. Then it starts the app on it.

    Compose prefers the process environment over its env files, which may hold
    backend/.env already, so docker/.env.test is set there as well.

    The app migrates the app database at startup, so it runs here before any other app
    subprocess a test starts."""
    config = session.config
    if is_xdist_worker(session) or not _runs_integration_tests(config):
        return
    with ExitStack() as services:
        env = services.enter_context(pytest.MonkeyPatch.context())
        for name, value in dotenv_values(DOCKER_ENV_TEST_FILE).items():
            env.setenv(name, value or "")
        compose = DockerCompose(
            DOCKER_DIR,
            compose_file_name=["compose-dev-services.yaml", "compose-test-services.yaml"],
            env_file=[str(BACKEND_ENV_FILE), str(DOCKER_ENV_TEST_FILE)],
            # Otherwise images built before a change to runner or the test blocks are
            # reused, and the tests silently run the old code.
            build=True,
        )
        services.enter_context(compose)
        services.callback(_print_compose_logs, config, compose)
        endpoints = {name: _endpoint(compose, name, port) for name, port in SERVICE_PORTS.items()}
        endpoints["prefect-server"]["auth_string"] = os.environ.get(
            "PREFECT_API_AUTH_STRING",
            str(dotenv_values(BACKEND_ENV_FILE)["PREFECT_API_AUTH_STRING"]),
        )
        _migrate_vector_db(endpoints["vector-postgres"])
        with ExitStack() as app:
            log = app.enter_context(tempfile.TemporaryFile("w+"))
            app.callback(_print_file, config, "app server", log)
            app_url = app.enter_context(run_app(app_environment(endpoints), log))
            config.stash[_DEPLOYMENT] = {"services": endpoints, "app_url": app_url}
            config.stash[_APP] = app.pop_all()
        config.stash[_SERVICES] = services.pop_all()


@pytest.hookimpl(optionalhook=True)
def pytest_configure_node(node: WorkerController) -> None:
    if _DEPLOYMENT in node.config.stash:
        node.workerinput[_WORKERINPUT_KEY] = node.config.stash[_DEPLOYMENT]


def _close(config: pytest.Config, key: pytest.StashKey[ExitStack]) -> None:
    if key in config.stash:
        config.stash[key].close()


@pytest.hookimpl(wrapper=True, trylast=True)
def pytest_runtestloop(session: pytest.Session) -> Generator[None, object, object]:
    """Stops the app once every test has run. Inside pytest-cov's own wrapper of this
    hook, which combines the coverage data when the tests are done: the app writes its
    data as it stops."""
    try:
        return (yield)
    finally:
        _close(session.config, _APP)


@pytest.hookimpl(trylast=True)
def pytest_sessionfinish(session: pytest.Session) -> None:
    """Stops the stack after every worker has finished, and after this process's session
    fixtures, which may still talk to it, are torn down."""
    _close(session.config, _APP)
    _close(session.config, _SERVICES)
