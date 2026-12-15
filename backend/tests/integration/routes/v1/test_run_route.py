# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import time
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from uuid import UUID, uuid4

import httpx2
import psycopg
import pytest
from keycloak.openid_connection import KeycloakOpenID
from prefect.client.orchestration import SyncPrefectClient
from prefect.client.schemas.filters import DeploymentFilter, DeploymentFilterId
from prefect.exceptions import ObjectNotFound
from runner.flows import PLAYBOOK_DEPLOYMENT

_LIBRARY_PLAYBOOK = "capacity-expansion"
"""Runs cluster and expansion_overnight with the library's own default inputs
(inputs.expansion_mode: overnight) — two real blocks, a real PyPSA/HiGHS solve,
dispatched through the actual docker work pool."""
_STEP_NAMES = ["cluster", "expansion_overnight", "expansion_myopic", "expansion_perfect"]
"""Every step of _LIBRARY_PLAYBOOK, in playbook order — including the myopic
and perfect branches, which its default inputs skip."""

# The provisioner registers this deployment as part of bringing the stack up
# (see docker_services in conftest.py, which waits on it via `--wait`), so this
# is normally instant — a defensive check with a clear failure message rather
# than a hard requirement.
_DEPLOYMENT_REGISTRATION_TIMEOUT = 30.0
# A real playbook run: two blocks, each in its own throwaway container (image
# pull is a no-op — already built locally — but container start/stop and a real
# PyPSA/HiGHS solve of the example store add up).
_RUN_COMPLETION_TIMEOUT = 240.0
# Prefect ships flow-run logs to the API asynchronously in batches
# (`PREFECT_LOGGING_TO_API_BATCH_INTERVAL`, 2s by default on the playbook
# worker), so the final log lines can still be in flight for a moment after
# the flow's state already reports COMPLETED. Poll for logs to actually show
# up rather than assuming they're there the instant the run finishes.
_LOGS_AVAILABLE_TIMEOUT = 15.0
_FEW_SEGMENTS = {"time_segments": 4}
"""Inputs for a run that only has to end, not be checked step by step: 4 segments a
period instead of the playbook's 730, so that runs started together leave each other
more CPU."""


def _auth_headers(app_server: str, kc_oidc_client: KeycloakOpenID) -> dict[str, str]:
    # Logging in through the app, not Keycloak directly, also creates the manta user.
    response = httpx2.post(
        f"{app_server}/v1/auth/login",
        json={"username": "manta-admin", "password": "manta-admin"},
    )
    assert response.status_code == 200
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def _create_project(app_server: str, headers: dict[str, str]) -> str:
    response = httpx2.post(
        f"{app_server}/v1/projects",
        json={"name": "Expand Project", "description": "Integration test project"},
        headers=headers,
    )
    assert response.status_code == 201
    return response.json()["uuid"]


def _wait_for_deployment_registered(
    prefect_service: dict[str, str], timeout: float = _DEPLOYMENT_REGISTRATION_TIMEOUT
) -> None:
    """Poll Prefect's API for the flow deployment's existence."""
    api_url = f"http://{prefect_service['host']}:{prefect_service['port']}/api"
    deadline = time.monotonic() + timeout
    with SyncPrefectClient(api=api_url, auth_string=prefect_service["auth_string"]) as client:
        while time.monotonic() < deadline:
            try:
                client.read_deployment_by_name(PLAYBOOK_DEPLOYMENT)
                return
            except ObjectNotFound:
                time.sleep(0.25)
    raise TimeoutError(f"Deployment {PLAYBOOK_DEPLOYMENT} was not registered within {timeout}s")


def _count_playbook_flow_runs(prefect_service: dict[str, str]) -> int:
    """How many playbook runs have ever been dispatched to Prefect."""
    api_url = f"http://{prefect_service['host']}:{prefect_service['port']}/api"
    with SyncPrefectClient(api=api_url, auth_string=prefect_service["auth_string"]) as client:
        deployment = client.read_deployment_by_name(PLAYBOOK_DEPLOYMENT)
        return client.count_flow_runs(
            deployment_filter=DeploymentFilter(id=DeploymentFilterId(any_=[deployment.id]))
        )


def _create_run(
    app_server: str,
    project_uuid: str,
    example_store: Callable[[str], dict[str, dict[str, str]]],
    headers: dict[str, str],
    inputs: dict | None = None,
    settings: dict | None = None,
) -> dict:
    payload = {
        "project_uuid": project_uuid,
        "playbook": {
            "id": _LIBRARY_PLAYBOOK,
            "inputs": inputs or {},
            "settings": settings or {},
        },
        **example_store(project_uuid),
    }
    response = httpx2.post(f"{app_server}/v1/runs", json=payload, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def _get_steps(app_server: str, run_uuid: str, headers: dict[str, str]) -> list[dict]:
    response = httpx2.get(f"{app_server}/v1/runs/{run_uuid}/steps", headers=headers)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["uuid"] == run_uuid
    return body["steps"]


def _wait_for_terminal_status(
    app_server: str,
    run_uuid: str,
    headers: dict[str, str],
    timeout: float = _RUN_COMPLETION_TIMEOUT,
) -> str:
    deadline = time.monotonic() + timeout
    last_status = None
    while time.monotonic() < deadline:
        response = httpx2.get(f"{app_server}/v1/runs/{run_uuid}", headers=headers)
        assert response.status_code == 200
        last_status = response.json()["status"]
        if last_status in ("COMPLETED", "FAILED", "CRASHED", "CANCELLED"):
            return last_status
        time.sleep(0.5)
    raise TimeoutError(
        f"Run {run_uuid} did not reach a terminal status within {timeout}s "
        f"(last status: {last_status})"
    )


def _wait_for_completion(app_server: str, run_uuid: str, headers: dict[str, str]) -> None:
    status = _wait_for_terminal_status(app_server, run_uuid, headers)
    steps = [
        (step["name"], step["status"], step["message"])
        for step in _get_steps(app_server, run_uuid, headers)
    ]
    assert status == "COMPLETED", f"run {run_uuid} ended {status}; (step, status, message): {steps}"


def _wait_for_logs(
    app_server: str,
    run_uuid: str,
    headers: dict[str, str],
    timeout: float = _LOGS_AVAILABLE_TIMEOUT,
    step: str | None = None,
    min_lines: int = 1,
) -> dict:
    deadline = time.monotonic() + timeout
    last_body = None
    params = {} if step is None else {"step": step}
    while time.monotonic() < deadline:
        response = httpx2.get(
            f"{app_server}/v1/runs/{run_uuid}/logs", params=params, headers=headers
        )
        assert response.status_code == 200
        last_body = response.json()
        if len(last_body["logs"]) >= min_lines:
            return last_body
        time.sleep(0.25)
    raise TimeoutError(
        f"Run {run_uuid} did not have {min_lines} log lines within {timeout}s "
        f"(last response: {last_body})"
    )


def _request_stop(app_server: str, run_uuid: str, headers: dict[str, str]) -> None:
    """Asks for the run to be stopped, unless it has already ended."""
    response = httpx2.post(f"{app_server}/v1/runs/{run_uuid}/cancel", headers=headers)
    assert response.status_code in (200, 409), response.text


def _stop(app_server: str, run_uuid: str, headers: dict[str, str]) -> None:
    """Stops the run unless it has already ended, and waits until it has."""
    _request_stop(app_server, run_uuid, headers)
    _wait_for_terminal_status(app_server, run_uuid, headers)


@pytest.fixture
def stop_after_test(app_server: str) -> Iterator[Callable[[str, dict[str, str]], None]]:
    """Returns a function that has a run stopped once the test is over, so that a run
    the test does not wait for leaves the CPU, and its user's run slot, to the tests
    after it. Every stop is asked for before any is waited for, so they overlap."""
    runs: list[tuple[str, dict[str, str]]] = []
    yield lambda run_uuid, headers: runs.append((run_uuid, headers))
    for run_uuid, headers in runs:
        _request_stop(app_server, run_uuid, headers)
    for run_uuid, headers in runs:
        _wait_for_terminal_status(app_server, run_uuid, headers)


@dataclass(frozen=True)
class _FinishedRuns:
    """Runs that have completed, shared by the tests that only read finished runs."""

    headers: dict[str, str]
    project_uuid: str
    created: dict
    """The answer to creating `run_uuids[0]`, the run with the playbook's own inputs."""
    early_steps: list[dict]
    """The steps of `run_uuids[0]` as reported straight after it was created."""
    run_uuids: list[str]
    other_headers: dict[str, str]
    """The second user's, who has a project of their own with one run in it."""
    other_project_uuid: str
    other_run_uuid: str


@pytest.fixture(scope="module")
def finished_runs(
    app_server: str,
    kc_oidc_client: KeycloakOpenID,
    second_user: tuple[str, str],
    prefect_service: dict[str, str],
    example_store: Callable[[str], dict[str, dict[str, str]]],
) -> _FinishedRuns:
    """Three completed runs in one project of manta-admin's, and one in a project of the
    second user's. Started together, which takes little longer than one run alone, and
    waited for once for every test that reads them."""
    headers = _auth_headers(app_server, kc_oidc_client)
    project_uuid = _create_project(app_server, headers)
    _wait_for_deployment_registered(prefect_service)
    created = _create_run(app_server, project_uuid, example_store, headers)
    early_steps = _get_steps(app_server, created["uuid"], headers)
    others = [
        _create_run(app_server, project_uuid, example_store, headers, inputs=_FEW_SEGMENTS)
        for _ in range(2)
    ]

    token = kc_oidc_client.token(*second_user)
    other_headers = {"Authorization": f"Bearer {token['access_token']}"}
    other_project_uuid = _create_project(app_server, other_headers)
    other_run = _create_run(
        app_server, other_project_uuid, example_store, other_headers, inputs=_FEW_SEGMENTS
    )

    run_uuids = [created["uuid"], *(run["uuid"] for run in others)]
    for run_uuid in run_uuids:
        _wait_for_completion(app_server, run_uuid, headers)
    _wait_for_completion(app_server, other_run["uuid"], other_headers)
    return _FinishedRuns(
        headers=headers,
        project_uuid=project_uuid,
        created=created,
        early_steps=early_steps,
        run_uuids=run_uuids,
        other_headers=other_headers,
        other_project_uuid=other_project_uuid,
        other_run_uuid=other_run["uuid"],
    )


def test_create_and_run_a_playbook(
    app_server: str,
    db_connection: psycopg.Connection,
    prefect_db_connection: psycopg.Connection,
    example_store: Callable[[str], dict[str, dict[str, str]]],
    finished_runs: _FinishedRuns,
) -> None:
    # Given a project, and the provisioner's deployment registered with the
    # Prefect server
    headers = finished_runs.headers
    project_uuid = finished_runs.project_uuid

    # When a run is created against it
    body = finished_runs.created

    # Then it's accepted and returns a run uuid linked to the project and playbook
    run_uuid = body["uuid"]
    assert UUID(run_uuid)
    assert body["project_uuid"] == project_uuid
    assert body["playbook"] == _LIBRARY_PLAYBOOK

    # And its steps are reported straight away, before any has finished: every
    # step of the playbook in order, with the myopic and perfect branches skipped
    # with the default inputs (inputs.expansion_mode: overnight)
    early_steps = finished_runs.early_steps
    assert [step["name"] for step in early_steps] == _STEP_NAMES
    assert [step["status"] for step in early_steps[2:]] == ["SKIPPED", "SKIPPED"]

    # And it eventually completes: dispatched through a real Prefect server,
    # the playbook worker walking the playbook, and a real
    # time_partition block container clustering the example network and an
    # overnight_capacity_expansion one solving it (waited for by finished_runs)

    # And the playbook flow run's own logs are reachable
    logs_body = _wait_for_logs(app_server, run_uuid, headers)
    assert logs_body["uuid"] == run_uuid
    assert logs_body["run_status"] == "COMPLETED"
    assert logs_body["logs"]

    # And so are those of the step that ran, which live on its own flow run
    step_logs_body = _wait_for_logs(app_server, run_uuid, headers, step=_STEP_NAMES[0], min_lines=2)
    assert step_logs_body["uuid"] == run_uuid
    assert step_logs_body["run_status"] == "COMPLETED"
    assert step_logs_body["logs"] != logs_body["logs"], "a step's log is its own block run's"

    # And an offset leaves out the lines a caller already has
    rest = httpx2.get(
        f"{app_server}/v1/runs/{run_uuid}/logs",
        params={"step": _STEP_NAMES[0], "offset": 1},
        headers=headers,
    ).json()["logs"]
    already_read = step_logs_body["logs"]
    assert already_read[1:] != already_read[:-1], "the lines differ, so a shifted page shows"
    assert rest[: len(already_read) - 1] == already_read[1:], (
        "offset counts lines from the start of the log"
    )

    # And a step that never ran has no lines, while a step the playbook lacks is a 404
    skipped = httpx2.get(
        f"{app_server}/v1/runs/{run_uuid}/logs", params={"step": _STEP_NAMES[2]}, headers=headers
    )
    assert skipped.status_code == 200
    assert skipped.json()["logs"] == []
    unknown = httpx2.get(
        f"{app_server}/v1/runs/{run_uuid}/logs", params={"step": "no_such_step"}, headers=headers
    )
    assert unknown.status_code == 404

    # And each step reports its own block run's outcome, not just the playbook's
    steps = _get_steps(app_server, run_uuid, headers)
    assert [(step["name"], step["block"], step["status"]) for step in steps] == [
        ("cluster", "time_partition", "COMPLETED"),
        ("expansion_overnight", "overnight_capacity_expansion", "COMPLETED"),
        ("expansion_myopic", "myopic_capacity_expansion", "SKIPPED"),
        ("expansion_perfect", "perfect_capacity_expansion", "SKIPPED"),
    ]
    for step in steps:
        ran = step["status"] == "COMPLETED"
        assert (step["start_time"] is not None) == ran
        assert (step["end_time"] is not None) == ran
        assert (step["output"] is not None) == ran
        assert step["message"] is None

    # And each step that ran reports the new revision it wrote into the run's store
    data_record = example_store(project_uuid)["data_record"]
    outputs = [step["output"] for step in steps[:2]]
    assert {output["store_url"] for output in outputs} == {data_record["store_url"]}
    revisions = {data_record["revision_uuid"], *(output["revision_uuid"] for output in outputs)}
    assert len(revisions) == 3

    # And the run reports which playbook it ran, the inputs and settings it was
    # started with, and its record
    run_body = httpx2.get(f"{app_server}/v1/runs/{run_uuid}", headers=headers).json()
    assert run_body["playbook"] == _LIBRARY_PLAYBOOK
    assert run_body["inputs"] == {}
    assert run_body["settings"] == {}
    assert run_body["data_record"] == data_record

    # And the Run row is persisted with the right linkage
    with db_connection.cursor() as cursor:
        cursor.execute("SELECT id FROM projects WHERE uuid = %s", (project_uuid,))
        project_row = cursor.fetchone()
        cursor.execute(
            "SELECT project_id, prefect_flow_run_id, playbook FROM runs WHERE uuid = %s",
            (run_uuid,),
        )
        run_row = cursor.fetchone()

    assert project_row is not None
    assert run_row is not None
    run_project_id, prefect_flow_run_id, run_playbook = run_row
    assert run_project_id == project_row[0]
    assert prefect_flow_run_id is not None
    assert run_playbook == _LIBRARY_PLAYBOOK

    # And the flow run is persisted in Prefect's own Postgres database — proof
    # it's actually backed by Postgres rather than an ephemeral/SQLite store
    with prefect_db_connection.cursor() as cursor:
        cursor.execute("SELECT id FROM flow_run WHERE id = %s", (prefect_flow_run_id,))
        flow_run_row = cursor.fetchone()

    assert flow_run_row is not None


def test_create_run_with_unknown_playbook_returns_404(
    app_server: str,
    kc_oidc_client: KeycloakOpenID,
    example_store: Callable[[str], dict[str, dict[str, str]]],
) -> None:
    # Given a project
    headers = _auth_headers(app_server, kc_oidc_client)
    project_uuid = _create_project(app_server, headers)

    # When a run is requested against a playbook that doesn't exist
    response = httpx2.post(
        f"{app_server}/v1/runs",
        json={
            "project_uuid": project_uuid,
            "playbook": {"id": "does-not-exist"},
            **example_store(project_uuid),
        },
        headers=headers,
    )

    # Then the API reports that the playbook does not exist, and nothing is dispatched
    assert response.status_code == 404


def test_create_run_with_another_projects_store_returns_403(
    app_server: str,
    kc_oidc_client: KeycloakOpenID,
    example_store: Callable[[str], dict[str, dict[str, str]]],
) -> None:
    # Given two projects of the same user, with a store in the first one
    headers = _auth_headers(app_server, kc_oidc_client)
    project_uuid = _create_project(app_server, headers)
    other_project_uuid = _create_project(app_server, headers)

    # When a run in the second project is requested against that store
    response = httpx2.post(
        f"{app_server}/v1/runs",
        json={
            "project_uuid": other_project_uuid,
            "playbook": {"id": _LIBRARY_PLAYBOOK},
            **example_store(project_uuid),
        },
        headers=headers,
    )

    # Then it is refused, since the run would write into the other project's store
    assert response.status_code == 403, response.text


def test_create_run_with_unknown_revision_returns_404(
    app_server: str,
    kc_oidc_client: KeycloakOpenID,
    example_store: Callable[[str], dict[str, dict[str, str]]],
) -> None:
    # Given a project with a store
    headers = _auth_headers(app_server, kc_oidc_client)
    project_uuid = _create_project(app_server, headers)
    data_record = example_store(project_uuid)["data_record"]

    # When a run is requested from a revision that store doesn't have
    response = httpx2.post(
        f"{app_server}/v1/runs",
        json={
            "project_uuid": project_uuid,
            "playbook": {"id": _LIBRARY_PLAYBOOK},
            "data_record": {**data_record, "revision_uuid": str(uuid4())},
        },
        headers=headers,
    )

    # Then the API reports that the revision does not exist
    assert response.status_code == 404, response.text


def test_create_run_refuses_inputs_with_issues_with_a_422(
    app_server: str,
    prefect_service: dict[str, str],
    kc_oidc_client: KeycloakOpenID,
    example_store: Callable[[str], dict[str, dict[str, str]]],
) -> None:
    # Given a project, and an expansion mode the library playbook does not offer
    headers = _auth_headers(app_server, kc_oidc_client)
    project_uuid = _create_project(app_server, headers)
    _wait_for_deployment_registered(prefect_service)
    flow_runs_before = _count_playbook_flow_runs(prefect_service)

    # When a run is requested with it
    response = httpx2.post(
        f"{app_server}/v1/runs",
        json={
            "project_uuid": project_uuid,
            "playbook": {"id": _LIBRARY_PLAYBOOK, "inputs": {"expansion_mode": "greenfield"}},
            **example_store(project_uuid),
        },
        headers=headers,
    )

    # Then it is refused, with the issue pointing at the step it is about...
    assert response.status_code == 422, response.text
    detail = response.json()["detail"]
    assert detail["message"] == (
        f"Playbook {_LIBRARY_PLAYBOOK!r} cannot run with these inputs and settings"
    )
    assert [
        (issue["kind"], issue["step_path"], issue["input_path"], issue["setting_path"])
        for issue in detail["issues"]
    ] == [("inputs", [], ["expansion_mode"], None)]
    # ...and nothing was dispatched to Prefect, nor recorded as a run.
    assert _count_playbook_flow_runs(prefect_service) == flow_runs_before
    runs_response = httpx2.get(
        f"{app_server}/v1/runs", params={"project_uuid": project_uuid}, headers=headers
    )
    assert runs_response.status_code == 200
    assert runs_response.json()["total"] == 0


def test_create_run_beyond_the_users_active_run_limit_returns_429(
    app_server: str,
    prefect_service: dict[str, str],
    new_user_headers: dict[str, str],
    second_user_headers: dict[str, str],
    example_store: Callable[[str], dict[str, dict[str, str]]],
    max_concurrent_runs_per_user: int,
    stop_after_test: Callable[[str, dict[str, str]], None],
) -> None:
    # Given a user with two projects and no runs yet
    limit = max_concurrent_runs_per_user
    projects = [_create_project(app_server, new_user_headers) for _ in range(2)]
    _wait_for_deployment_registered(prefect_service)
    payloads = [
        {
            "project_uuid": project_uuid,
            "playbook": {"id": _LIBRARY_PLAYBOOK},
            **example_store(project_uuid),
        }
        for project_uuid in projects
    ]

    def start_run(index: int) -> httpx2.Response:
        response = httpx2.post(
            f"{app_server}/v1/runs",
            json=payloads[index % len(payloads)],
            headers=new_user_headers,
            timeout=60.0,
        )
        if response.status_code == 201:
            stop_after_test(response.json()["uuid"], new_user_headers)
        return response

    # When they start one run more than the limit, all at once and spread over both projects
    with ThreadPoolExecutor(max_workers=limit + 1) as pool:
        responses = list(pool.map(start_run, range(limit + 1)))

    # Then each is accepted or refused, and no more are accepted than the limit
    at_limit = (
        f"Active run limit reached ({limit}). "
        "Wait for one of your runs to finish, or stop one, then try again."
    )
    in_flight = "Another run of yours is still being started. Try again in a moment."
    accepted = [response for response in responses if response.status_code == 201]
    refused = [response for response in responses if response.status_code == 429]
    assert len(accepted) + len(refused) == limit + 1, [response.text for response in responses]
    assert 1 <= len(accepted) <= limit, (
        "a request made while another of the user's is being started is refused, "
        "so between one and the limit are accepted"
    )
    assert {response.json()["detail"] for response in refused} <= {at_limit, in_flight}

    # And once they have as many active runs as the limit, one more is refused for that
    for index in range(limit - len(accepted)):
        assert start_run(index).status_code == 201
    over_the_limit = start_run(0)
    assert over_the_limit.status_code == 429
    assert over_the_limit.json()["detail"] == at_limit

    # And another user can still start a run
    other_project_uuid = _create_project(app_server, second_user_headers)
    other_run = _create_run(app_server, other_project_uuid, example_store, second_user_headers)
    stop_after_test(other_run["uuid"], second_user_headers)

    # And once one of their runs has ended, the user can start another
    _stop(app_server, accepted[0].json()["uuid"], new_user_headers)
    assert start_run(0).status_code == 201


def _wait_for_no_active_step(
    app_server: str,
    run_uuid: str,
    headers: dict[str, str],
    timeout: float = _RUN_COMPLETION_TIMEOUT,
) -> list[str]:
    """Waits until no step of the run is queued, running or being cancelled, and returns
    the status of each step."""
    deadline = time.monotonic() + timeout
    statuses: list[str] = []
    while time.monotonic() < deadline:
        statuses = [step["status"] for step in _get_steps(app_server, run_uuid, headers)]
        if not {"SCHEDULED", "PENDING", "RUNNING", "CANCELLING"} & set(statuses):
            return statuses
        time.sleep(0.5)
    raise TimeoutError(f"Run {run_uuid} still has an active step after {timeout}s: {statuses}")


def test_cancel_run_stops_the_users_active_runs_and_frees_their_slots(
    app_server: str,
    prefect_service: dict[str, str],
    new_user_headers: dict[str, str],
    example_store: Callable[[str], dict[str, dict[str, str]]],
    max_concurrent_runs_per_user: int,
    stop_after_test: Callable[[str, dict[str, str]], None],
) -> None:
    # Given a user with as many active runs as they may have at once
    headers = new_user_headers
    project_uuid = _create_project(app_server, headers)
    _wait_for_deployment_registered(prefect_service)
    run_uuids = [
        _create_run(app_server, project_uuid, example_store, headers)["uuid"]
        for _ in range(max_concurrent_runs_per_user)
    ]
    refused = httpx2.post(
        f"{app_server}/v1/runs",
        json={
            "project_uuid": project_uuid,
            "playbook": {"id": _LIBRARY_PLAYBOOK},
            **example_store(project_uuid),
        },
        headers=headers,
    )
    assert refused.status_code == 429, refused.text

    # When they stop each of them
    responses = [
        httpx2.post(f"{app_server}/v1/runs/{run_uuid}/cancel", headers=headers)
        for run_uuid in run_uuids
    ]

    # Then each is accepted, and is cancelled at once or on its way there
    for run_uuid, response in zip(run_uuids, responses, strict=True):
        assert response.status_code == 200, response.text
        assert response.json()["uuid"] == run_uuid
        assert response.json()["status"] in ("CANCELLING", "CANCELLED")

    # And every run ends as cancelled, with no step left running
    for run_uuid in run_uuids:
        assert _wait_for_terminal_status(app_server, run_uuid, headers) == "CANCELLED"
        statuses = _wait_for_no_active_step(app_server, run_uuid, headers)
        assert "COMPLETED" not in statuses[-1:], "a stopped run does not finish its last step"

    # And the user can start a run again
    stop_after_test(_create_run(app_server, project_uuid, example_store, headers)["uuid"], headers)

    # And a run that has ended cannot be stopped again
    again = httpx2.post(f"{app_server}/v1/runs/{run_uuids[0]}/cancel", headers=headers)
    assert again.status_code == 409
    assert again.json()["detail"] == (
        "The run has already finished (CANCELLED), so it cannot be stopped"
    )


def test_get_run_returns_the_inputs_and_settings_it_was_started_with(
    app_server: str,
    prefect_service: dict[str, str],
    kc_oidc_client: KeycloakOpenID,
    example_store: Callable[[str], dict[str, dict[str, str]]],
    stop_after_test: Callable[[str, dict[str, str]], None],
) -> None:
    # Given a run started with an input and a setting of its own
    headers = _auth_headers(app_server, kc_oidc_client)
    project_uuid = _create_project(app_server, headers)
    _wait_for_deployment_registered(prefect_service)
    inputs = {"expansion_mode": "overnight"}
    settings = {"expansion_overnight": {"aggregation": {"ungrouped": "drop"}}}
    run_uuid = _create_run(
        app_server, project_uuid, example_store, headers, inputs=inputs, settings=settings
    )["uuid"]
    stop_after_test(run_uuid, headers)

    # When it is fetched, alone and as part of its project's runs
    run_response = httpx2.get(f"{app_server}/v1/runs/{run_uuid}", headers=headers)
    list_response = httpx2.get(
        f"{app_server}/v1/runs", params={"project_uuid": project_uuid}, headers=headers
    )

    # Then both report the inputs and settings exactly as they were sent
    assert run_response.status_code == 200
    assert (run_response.json()["inputs"], run_response.json()["settings"]) == (inputs, settings)
    assert list_response.status_code == 200
    assert [(item["inputs"], item["settings"]) for item in list_response.json()["items"]] == [
        (inputs, settings)
    ]


def test_run_is_cascade_deleted_when_project_is_deleted(
    app_server: str,
    db_connection: psycopg.Connection,
    prefect_service: dict[str, str],
    kc_oidc_client: KeycloakOpenID,
    example_store: Callable[[str], dict[str, dict[str, str]]],
) -> None:
    # Given a project with a run against it
    headers = _auth_headers(app_server, kc_oidc_client)
    project_uuid = _create_project(app_server, headers)
    _wait_for_deployment_registered(prefect_service)
    body = _create_run(app_server, project_uuid, example_store, headers)
    run_uuid = body["uuid"]
    _stop(app_server, run_uuid, headers)

    # When the project is deleted
    with db_connection.cursor() as cursor:
        cursor.execute("DELETE FROM projects WHERE uuid = %s", (project_uuid,))

    # Then the run row is cascade-deleted along with it
    with db_connection.cursor() as cursor:
        cursor.execute("SELECT 1 FROM runs WHERE uuid = %s", (run_uuid,))
        run_row = cursor.fetchone()

    assert run_row is None

    # And the run is no longer reachable via the API, even for the project's
    # former owner, since the run row itself is gone
    response = httpx2.get(f"{app_server}/v1/runs/{run_uuid}", headers=headers)
    assert response.status_code == 404


def test_delete_project_with_an_active_run_is_a_409_until_the_run_finishes(
    app_server: str,
    prefect_service: dict[str, str],
    kc_oidc_client: KeycloakOpenID,
    example_store: Callable[[str], dict[str, dict[str, str]]],
) -> None:
    # Given a project whose run has just been dispatched, so it is not in a final state
    headers = _auth_headers(app_server, kc_oidc_client)
    project_uuid = _create_project(app_server, headers)
    _wait_for_deployment_registered(prefect_service)
    run_uuid = _create_run(app_server, project_uuid, example_store, headers)["uuid"]

    # When the project is deleted
    response = httpx2.delete(f"{app_server}/v1/projects/{project_uuid}", headers=headers)

    # Then it is refused and the project and its run are untouched
    assert response.status_code == 409
    assert response.json()["detail"] == "Only projects without active runs can be deleted"
    assert (
        httpx2.get(f"{app_server}/v1/projects/{project_uuid}", headers=headers).status_code == 200
    )
    assert httpx2.get(f"{app_server}/v1/runs/{run_uuid}", headers=headers).status_code == 200

    # And once the run has ended, the delete goes through
    _stop(app_server, run_uuid, headers)
    response = httpx2.delete(f"{app_server}/v1/projects/{project_uuid}", headers=headers)
    assert response.status_code == 204


def test_delete_project_again_after_its_flow_runs_were_already_deleted_is_a_204(
    app_server: str,
    db_connection: psycopg.Connection,
    prefect_service: dict[str, str],
    kc_oidc_client: KeycloakOpenID,
    example_store: Callable[[str], dict[str, dict[str, str]]],
) -> None:
    # Given a project with an ended run whose Prefect flow run is already gone, as
    # after a first DELETE that cleaned up Prefect and then failed (for example in S3).
    # The failure itself can't be injected into the app subprocess, so the half-done
    # state is set up directly.
    headers = _auth_headers(app_server, kc_oidc_client)
    project_uuid = _create_project(app_server, headers)
    _wait_for_deployment_registered(prefect_service)
    run_uuid = _create_run(app_server, project_uuid, example_store, headers)["uuid"]
    _stop(app_server, run_uuid, headers)
    _wait_for_no_active_step(app_server, run_uuid, headers)
    with db_connection.cursor() as cursor:
        cursor.execute("SELECT prefect_flow_run_id FROM runs WHERE uuid = %s", (run_uuid,))
        [(flow_run_id,)] = cursor.fetchall()
    api_url = f"http://{prefect_service['host']}:{prefect_service['port']}/api"
    with SyncPrefectClient(api=api_url, auth_string=prefect_service["auth_string"]) as client:
        client.delete_flow_run(flow_run_id)

    # When the project is deleted
    response = httpx2.delete(f"{app_server}/v1/projects/{project_uuid}", headers=headers)

    # Then the missing flow run does not block it, and the project and its run are gone
    assert response.status_code == 204
    assert (
        httpx2.get(f"{app_server}/v1/projects/{project_uuid}", headers=headers).status_code == 404
    )
    with db_connection.cursor() as cursor:
        cursor.execute("SELECT 1 FROM runs WHERE uuid = %s", (run_uuid,))
        assert cursor.fetchone() is None


def test_list_runs_returns_project_runs_with_pagination_and_summary(
    app_server: str, finished_runs: _FinishedRuns
) -> None:
    # Given a project with multiple completed runs
    headers = finished_runs.headers
    project_uuid = finished_runs.project_uuid
    run_uuids = finished_runs.run_uuids

    # When fetching the first page
    first_page_response = httpx2.get(
        f"{app_server}/v1/runs",
        params={"project_uuid": project_uuid, "limit": 2, "offset": 0},
        headers=headers,
    )

    # Then pagination metadata, project scoping, and summary counts are returned
    assert first_page_response.status_code == 200
    first_page = first_page_response.json()
    assert first_page["total"] == 3
    assert first_page["limit"] == 2
    assert first_page["offset"] == 0
    assert len(first_page["items"]) == 2
    assert {item["uuid"] for item in first_page["items"]}.issubset(set(run_uuids))
    assert {item["project_uuid"] for item in first_page["items"]} == {project_uuid}
    assert {item["playbook"] for item in first_page["items"]} == {_LIBRARY_PLAYBOOK}
    assert {item["status"] for item in first_page["items"]} == {"COMPLETED"}
    assert first_page["summary"] == {
        "total": 3,
        "statuses": {"COMPLETED": 3},
    }

    # And the second page returns the remaining run
    second_page_response = httpx2.get(
        f"{app_server}/v1/runs",
        params={"project_uuid": project_uuid, "limit": 2, "offset": 2},
        headers=headers,
    )
    assert second_page_response.status_code == 200
    second_page = second_page_response.json()
    assert second_page["total"] == 3
    assert second_page["offset"] == 2
    assert len(second_page["items"]) == 1
    assert second_page["items"][0]["uuid"] in run_uuids


def test_list_runs_filters_project_runs_by_status(
    app_server: str, finished_runs: _FinishedRuns
) -> None:
    # Given a project with completed runs
    headers = finished_runs.headers
    project_uuid = finished_runs.project_uuid
    run_uuids = finished_runs.run_uuids

    # When filtering by completed status
    completed_response = httpx2.get(
        f"{app_server}/v1/runs",
        params={"project_uuid": project_uuid, "statuses": "COMPLETED", "limit": 10, "offset": 0},
        headers=headers,
    )

    # Then matching runs are returned
    assert completed_response.status_code == 200
    completed_body = completed_response.json()
    assert completed_body["total"] == 3
    assert {item["uuid"] for item in completed_body["items"]} == set(run_uuids)
    assert {item["status"] for item in completed_body["items"]} == {"COMPLETED"}

    # And non-matching filters return an empty page while preserving project summary
    running_response = httpx2.get(
        f"{app_server}/v1/runs",
        params={"project_uuid": project_uuid, "statuses": "RUNNING", "limit": 10, "offset": 0},
        headers=headers,
    )
    assert running_response.status_code == 200
    running_body = running_response.json()
    assert running_body["items"] == []
    assert running_body["total"] == 0
    assert running_body["summary"]["total"] == 3
    assert running_body["summary"]["statuses"] == {"COMPLETED": 3}

    # And filtering is case-insensitive end-to-end, not just at the unit level
    lowercase_response = httpx2.get(
        f"{app_server}/v1/runs",
        params={"project_uuid": project_uuid, "statuses": "completed", "limit": 10, "offset": 0},
        headers=headers,
    )
    assert lowercase_response.status_code == 200
    lowercase_body = lowercase_response.json()
    assert lowercase_body["total"] == 3
    assert {item["uuid"] for item in lowercase_body["items"]} == set(run_uuids)


def test_list_runs_searches_project_runs(app_server: str, finished_runs: _FinishedRuns) -> None:
    # Given a project with completed runs
    headers = finished_runs.headers
    project_uuid = finished_runs.project_uuid
    run_uuids = finished_runs.run_uuids

    def search(text: str) -> dict:
        response = httpx2.get(
            f"{app_server}/v1/runs",
            params={"project_uuid": project_uuid, "search": text},
            headers=headers,
        )
        assert response.status_code == 200, f"a search for {text!r} is not a validation error"
        return response.json()

    # When/Then part of the playbook's name finds every run of it
    assert {item["uuid"] for item in search("CAPAC")["items"]} == set(run_uuids)

    # And part of a run's UUID finds that run
    assert [item["uuid"] for item in search(run_uuids[0][:13])["items"]] == [run_uuids[0]]

    # And text no run has gives an empty page, with the project's summary
    no_match = search("no such run")
    assert no_match["items"] == []
    assert no_match["total"] == 0
    assert no_match["summary"]["total"] == 3


def test_get_run_summary_returns_project_counts(
    app_server: str, finished_runs: _FinishedRuns
) -> None:
    # Given a project with completed runs
    headers = finished_runs.headers
    project_uuid = finished_runs.project_uuid

    # When fetching its summary
    response = httpx2.get(
        f"{app_server}/v1/runs/summary", params={"project_uuid": project_uuid}, headers=headers
    )

    # Then counts are scoped to that project
    assert response.status_code == 200
    assert response.json() == {
        "total": 3,
        "statuses": {"COMPLETED": 3},
    }


def test_list_runs_with_unknown_project_returns_404(
    app_server: str, kc_oidc_client: KeycloakOpenID
) -> None:
    # Given an unknown project UUID
    project_uuid = "00000000-0000-0000-0000-000000000000"
    headers = _auth_headers(app_server, kc_oidc_client)

    # When listing its runs
    response = httpx2.get(
        f"{app_server}/v1/runs", params={"project_uuid": project_uuid}, headers=headers
    )

    # Then the API reports that the project does not exist
    assert response.status_code == 404


def test_run_endpoints_return_empty_for_project_with_no_runs(
    app_server: str, kc_oidc_client: KeycloakOpenID
) -> None:
    # Given a project with no runs against it
    headers = _auth_headers(app_server, kc_oidc_client)
    project_uuid = _create_project(app_server, headers)

    # When listing its runs
    list_response = httpx2.get(
        f"{app_server}/v1/runs", params={"project_uuid": project_uuid}, headers=headers
    )

    # Then the list is empty, not an error
    assert list_response.status_code == 200
    list_body = list_response.json()
    assert list_body["items"] == []
    assert list_body["total"] == 0
    assert list_body["summary"] == {"total": 0, "statuses": {}}

    # And the summary endpoint agrees
    summary_response = httpx2.get(
        f"{app_server}/v1/runs/summary", params={"project_uuid": project_uuid}, headers=headers
    )
    assert summary_response.status_code == 200
    assert summary_response.json() == {"total": 0, "statuses": {}}


def test_run_endpoints_require_authentication(app_server: str) -> None:
    # Given no Authorization header at all
    project_uuid = "00000000-0000-0000-0000-000000000000"
    run_uuid = "00000000-0000-0000-0000-000000000000"

    # Then every endpoint rejects the request before doing any work
    create_response = httpx2.post(
        f"{app_server}/v1/runs",
        json={
            "project_uuid": project_uuid,
            "playbook": {"id": _LIBRARY_PLAYBOOK},
            "data_record": {"store_url": "s3://unused/record", "revision_uuid": str(uuid4())},
        },
    )
    assert create_response.status_code == 401

    list_response = httpx2.get(f"{app_server}/v1/runs", params={"project_uuid": project_uuid})
    assert list_response.status_code == 401

    summary_response = httpx2.get(
        f"{app_server}/v1/runs/summary", params={"project_uuid": project_uuid}
    )
    assert summary_response.status_code == 401

    get_response = httpx2.get(f"{app_server}/v1/runs/{run_uuid}")
    assert get_response.status_code == 401

    logs_response = httpx2.get(f"{app_server}/v1/runs/{run_uuid}/logs")
    assert logs_response.status_code == 401

    steps_response = httpx2.get(f"{app_server}/v1/runs/{run_uuid}/steps")
    assert steps_response.status_code == 401

    cancel_response = httpx2.post(f"{app_server}/v1/runs/{run_uuid}/cancel")
    assert cancel_response.status_code == 401


def test_run_endpoints_reject_malformed_uuid(
    app_server: str, kc_oidc_client: KeycloakOpenID
) -> None:
    # Given a well-formed request, but a UUID-shaped field that isn't one
    headers = _auth_headers(app_server, kc_oidc_client)

    # Then FastAPI's own UUID coercion rejects it before any service logic runs
    create_response = httpx2.post(
        f"{app_server}/v1/runs",
        json={
            "project_uuid": "not-a-uuid",
            "playbook": {"id": _LIBRARY_PLAYBOOK},
            "data_record": {"store_url": "s3://unused/record", "revision_uuid": str(uuid4())},
        },
        headers=headers,
    )
    assert create_response.status_code == 422

    list_response = httpx2.get(
        f"{app_server}/v1/runs", params={"project_uuid": "not-a-uuid"}, headers=headers
    )
    assert list_response.status_code == 422

    summary_response = httpx2.get(
        f"{app_server}/v1/runs/summary", params={"project_uuid": "not-a-uuid"}, headers=headers
    )
    assert summary_response.status_code == 422

    get_response = httpx2.get(f"{app_server}/v1/runs/not-a-uuid", headers=headers)
    assert get_response.status_code == 422

    logs_response = httpx2.get(f"{app_server}/v1/runs/not-a-uuid/logs", headers=headers)
    assert logs_response.status_code == 422

    steps_response = httpx2.get(f"{app_server}/v1/runs/not-a-uuid/steps", headers=headers)
    assert steps_response.status_code == 422

    cancel_response = httpx2.post(f"{app_server}/v1/runs/not-a-uuid/cancel", headers=headers)
    assert cancel_response.status_code == 422


def test_list_runs_rejects_invalid_pagination_params(
    app_server: str, kc_oidc_client: KeycloakOpenID
) -> None:
    # Given a real project
    headers = _auth_headers(app_server, kc_oidc_client)
    project_uuid = _create_project(app_server, headers)

    # Then out-of-bounds limit/offset values are rejected, per ListRunsRequest's
    # declared bounds (limit: 1-100, offset: >=0)
    zero_limit_response = httpx2.get(
        f"{app_server}/v1/runs", params={"project_uuid": project_uuid, "limit": 0}, headers=headers
    )
    assert zero_limit_response.status_code == 422

    oversized_limit_response = httpx2.get(
        f"{app_server}/v1/runs",
        params={"project_uuid": project_uuid, "limit": 101},
        headers=headers,
    )
    assert oversized_limit_response.status_code == 422

    negative_offset_response = httpx2.get(
        f"{app_server}/v1/runs",
        params={"project_uuid": project_uuid, "offset": -1},
        headers=headers,
    )
    assert negative_offset_response.status_code == 422


def test_run_endpoints_return_404_for_unknown_ids(
    app_server: str, kc_oidc_client: KeycloakOpenID
) -> None:
    # Given a syntactically valid but nonexistent project/run UUID. Covers:
    #   POST   /runs
    #   GET    /runs/summary
    #   GET    /runs/{run_uuid}
    #   GET    /runs/{run_uuid}/logs
    #   GET    /runs/{run_uuid}/steps
    #   POST   /runs/{run_uuid}/cancel
    # (list_runs's equivalent is covered by test_list_runs_with_unknown_project_returns_404)
    headers = _auth_headers(app_server, kc_oidc_client)
    unknown_uuid = str(uuid4())

    create_response = httpx2.post(
        f"{app_server}/v1/runs",
        json={
            "project_uuid": unknown_uuid,
            "playbook": {"id": _LIBRARY_PLAYBOOK},
            "data_record": {"store_url": "s3://unused/record", "revision_uuid": str(uuid4())},
        },
        headers=headers,
    )
    assert create_response.status_code == 404

    summary_response = httpx2.get(
        f"{app_server}/v1/runs/summary", params={"project_uuid": unknown_uuid}, headers=headers
    )
    assert summary_response.status_code == 404

    get_response = httpx2.get(f"{app_server}/v1/runs/{unknown_uuid}", headers=headers)
    assert get_response.status_code == 404

    logs_response = httpx2.get(f"{app_server}/v1/runs/{unknown_uuid}/logs", headers=headers)
    assert logs_response.status_code == 404

    steps_response = httpx2.get(f"{app_server}/v1/runs/{unknown_uuid}/steps", headers=headers)
    assert steps_response.status_code == 404

    cancel_response = httpx2.post(f"{app_server}/v1/runs/{unknown_uuid}/cancel", headers=headers)
    assert cancel_response.status_code == 404


def test_get_run_rejects_non_owner(
    app_server: str,
    kc_oidc_client: KeycloakOpenID,
    second_user_headers: dict[str, str],
    example_store: Callable[[str], dict[str, dict[str, str]]],
    stop_after_test: Callable[[str, dict[str, str]], None],
) -> None:
    # Ownership-denial logic itself is exhaustively unit-tested in
    # test_run_service.py; this single endpoint proves the real wiring —
    # that Security(authenticated_user) resolves the right user and the
    # route actually threads it through to RunService — end to end.

    # Given a run owned by one user
    headers = _auth_headers(app_server, kc_oidc_client)
    project_uuid = _create_project(app_server, headers)
    body = _create_run(app_server, project_uuid, example_store, headers)
    run_uuid = body["uuid"]
    stop_after_test(run_uuid, headers)

    # When a different, authenticated-but-unrelated user requests it
    response = httpx2.get(f"{app_server}/v1/runs/{run_uuid}", headers=second_user_headers)

    # Then they're rejected, not just an unauthenticated caller
    assert response.status_code == 403


def test_list_runs_does_not_leak_other_users_runs(
    app_server: str, finished_runs: _FinishedRuns
) -> None:
    # This isn't testing the ownership gate (see test_get_run_rejects_non_owner
    # and the unit-level *_rejects_non_owner tests) — it's testing that the
    # query behind a *legitimate* access is actually scoped to the requested
    # project, not just any project the caller happens to own. A mocked
    # `.filter()` can't distinguish "filtered correctly" from "not filtered
    # at all", so this can only be proven against a real database.

    # Given two users, each with their own project and completed runs in it
    project_b = finished_runs.other_project_uuid
    second_user_headers = finished_runs.other_headers

    # When user B lists runs for their own project (legitimate access)
    response = httpx2.get(
        f"{app_server}/v1/runs",
        params={"project_uuid": project_b},
        headers=second_user_headers,
    )

    # Then only user B's own run is returned — user A's never leaks in
    assert response.status_code == 200
    body = response.json()
    assert body["total"] == 1
    assert {item["uuid"] for item in body["items"]} == {finished_runs.other_run_uuid}
