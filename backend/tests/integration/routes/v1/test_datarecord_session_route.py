# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import json
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import httpx2
import pytest
from datarecord_session_fake import DATARECORD_SESSIONS, FakeDatarecordSessionLauncher, ndjson
from fastapi.testclient import TestClient
from sqlalchemy import Engine, inspect, select, update
from sqlalchemy.orm import Session

from manta.entities import DatarecordSession, Project
from manta.services import datarecord_session_service

pytestmark = DATARECORD_SESSIONS

STORE = "HRV-SVN-aggregated"
REGISTRATION = {"kind": "view", "store": STORE, "revision": str(uuid4()), "packs": ["pypsa-eur"]}


QUACK_AUTH_URL = "/v1/datarecord-session/quack-auth"


@pytest.fixture
def project_uuid(app_server: str, new_user_headers: dict[str, str]) -> str:
    response = httpx2.post(
        f"{app_server}/v1/projects", json={"name": "Sessions"}, headers=new_user_headers
    )
    assert response.status_code == 201
    return response.json()["uuid"]


@pytest.fixture
def session_url(project_uuid: str) -> str:
    return f"/v1/projects/{project_uuid}/datarecord-session"


def _lines(response: httpx2.Response) -> list[dict]:
    """The lines of a streamed answer, which must be a 200 of compact JSON lines with no
    blank line."""
    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/x-ndjson"
    assert response.text == "" or response.text.endswith("\n"), "every line ends with a newline"
    lines = response.text.split("\n")[:-1]
    assert all(lines), "no blank line"
    return [json.loads(line) for line in lines]


def _result(response: httpx2.Response) -> dict:
    """The result of a streamed answer, which must end with its `result` line."""
    last = _lines(response)[-1]
    assert last["type"] == "result", f"the stream ends with {last}"
    return last["result"]


def _open(api: TestClient, headers: dict[str, str], session_url: str) -> dict:
    return _result(api.post(session_url, headers=headers))


def _assert_no_session(response: httpx2.Response, project_uuid: str) -> None:
    assert response.status_code == 409, response.text
    detail = response.json()["detail"]
    assert detail["code"] == "session.not_running"
    assert f"POST /v1/projects/{project_uuid}/datarecord-session" in detail["message"]
    assert project_uuid in detail["message"]


def test_open_starts_one_instance_and_returns_the_quack_connection(
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    new_user_headers: dict[str, str],
    session_url: str,
) -> None:
    # When the session is opened twice
    first = datarecord_session_api.post(session_url, headers=new_user_headers)
    second = datarecord_session_api.post(session_url, headers=new_user_headers)

    # Then the first answers its two steps and the result, the second the result alone
    token = datarecord_session_launcher.started[0].quack_token
    result = {
        "type": "result",
        "result": {"status": "active", "generation": 1, "quack": {"uri": "/quack", "token": token}},
    }
    assert _lines(first) == [
        {"type": "step", "step": "start"},
        {"type": "step", "step": "health"},
        result,
    ]
    assert _lines(second) == [result]
    assert len(datarecord_session_launcher.started) == 1


def test_registrations_do_not_survive_a_suspend(
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    new_user_headers: dict[str, str],
    project_uuid: str,
    session_url: str,
) -> None:
    # Given a registration in an open session
    _open(datarecord_session_api, new_user_headers, session_url)
    registration_url = f"{session_url}/registrations/base"
    put = datarecord_session_api.put(registration_url, json=REGISTRATION, headers=new_user_headers)
    assert _result(put) == {
        "name": "base",
        "prefix": 'manta."base"',
        **REGISTRATION,
        "after": None,
        "before": None,
        "manifest": {},
        "views": {},
    }

    # When the session is suspended, and the registration read, then the session opened again
    suspended = datarecord_session_api.delete(session_url, headers=new_user_headers)
    running_after_suspend = dict(datarecord_session_launcher.running)
    get = datarecord_session_api.get(registration_url, headers=new_user_headers)
    reopened = datarecord_session_api.post(session_url, headers=new_user_headers)

    # Then the read answers 409, and the new instance starts with no registration to replay
    assert suspended.status_code == 204
    assert running_after_suspend == {}
    _assert_no_session(get, project_uuid)
    assert _result(reopened)["generation"] == 2
    [session] = datarecord_session_launcher.running.values()
    assert session.registrations == {}
    assert datarecord_session_api.get(registration_url, headers=new_user_headers).status_code == 404


def test_deleted_registration_is_gone(
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    new_user_headers: dict[str, str],
    session_url: str,
) -> None:
    # Given a registration
    _open(datarecord_session_api, new_user_headers, session_url)
    registration_url = f"{session_url}/registrations/base"
    datarecord_session_api.put(registration_url, json=REGISTRATION, headers=new_user_headers)

    # When it is deleted
    deleted = datarecord_session_api.delete(registration_url, headers=new_user_headers)

    # Then the session no longer knows it
    assert deleted.status_code == 204
    assert datarecord_session_api.get(registration_url, headers=new_user_headers).status_code == 404
    [session] = datarecord_session_launcher.running.values()
    assert session.registrations == {}


def test_registration_the_session_refuses_is_not_held(
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    new_user_headers: dict[str, str],
    session_url: str,
) -> None:
    # Given a registration of a store the session does not find
    _open(datarecord_session_api, new_user_headers, session_url)
    registration_url = f"{session_url}/registrations/base"
    body = {**REGISTRATION, "store": "missing"}

    # When it is put
    put = datarecord_session_api.put(registration_url, json=body, headers=new_user_headers)

    # Then the session's answer is passed on, and the session holds no registration
    assert put.status_code == 404
    assert put.json() == {
        "detail": {"code": "record.not_found", "message": "Store missing not found"}
    }
    assert datarecord_session_api.get(registration_url, headers=new_user_headers).status_code == 404
    assert (
        _result(datarecord_session_api.post(session_url, headers=new_user_headers))["generation"]
        == 1
    )
    assert len(datarecord_session_launcher.started) == 1


def test_registration_the_session_rejects_answers_its_status_before_any_line(
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    new_user_headers: dict[str, str],
    session_url: str,
) -> None:
    # Given a store that the session refuses with a 422
    _open(datarecord_session_api, new_user_headers, session_url)
    datarecord_session_launcher.refusals[STORE] = 422

    # When a registration of it is put
    put = datarecord_session_api.put(
        f"{session_url}/registrations/base", json=REGISTRATION, headers=new_user_headers
    )

    # Then the status and detail of the session pass on, and no stream starts
    assert put.status_code == 422
    assert put.headers["content-type"] == "application/json"
    assert put.json() == {"detail": {"code": "record.refused", "message": f"Store {STORE} refused"}}


def test_a_refusal_with_a_null_code_and_message_takes_the_code_of_its_status(
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    new_user_headers: dict[str, str],
    session_url: str,
) -> None:
    # Given a session that refuses the registration with a null code and message
    _open(datarecord_session_api, new_user_headers, session_url)
    detail = {"code": None, "message": None, "store": STORE}
    datarecord_session_launcher.answers["/registrations/base"] = lambda request: httpx2.Response(
        422, json={"detail": detail}
    )

    # When it is put
    put = datarecord_session_api.put(
        f"{session_url}/registrations/base", json=REGISTRATION, headers=new_user_headers
    )

    # Then
    assert put.status_code == 422
    assert put.json()["detail"]["code"] == "record.refused", "a null code is no code"
    assert put.json()["detail"]["message"] == json.dumps(detail), "a null message is no message"


@pytest.mark.parametrize("status_code", [404, 422])
def test_registration_answer_without_a_json_detail_is_a_bad_gateway(
    status_code: int,
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    new_user_headers: dict[str, str],
    session_url: str,
) -> None:
    # Given a session that answers the registration with a body that is not JSON
    _open(datarecord_session_api, new_user_headers, session_url)
    registration_url = f"{session_url}/registrations/base"
    datarecord_session_launcher.answers["/registrations/base"] = lambda request: httpx2.Response(
        status_code, text="Not JSON"
    )

    # When it is put
    put = datarecord_session_api.put(registration_url, json=REGISTRATION, headers=new_user_headers)

    # Then the backend names the session's fault
    assert put.status_code == 502
    assert f"with {status_code} but no JSON detail: Not JSON" in put.json()["detail"]["message"]


def test_put_of_an_existing_name_replaces_the_registration(
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    new_user_headers: dict[str, str],
    session_url: str,
) -> None:
    # Given a registration
    _open(datarecord_session_api, new_user_headers, session_url)
    registration_url = f"{session_url}/registrations/base"
    datarecord_session_api.put(registration_url, json=REGISTRATION, headers=new_user_headers)

    # When the name is put again with another revision and packs
    body = {**REGISTRATION, "revision": str(uuid4()), "packs": []}
    put = datarecord_session_api.put(registration_url, json=body, headers=new_user_headers)

    # Then the session holds the new registration
    assert datarecord_session_api.get(registration_url, headers=new_user_headers).json() == _result(
        put
    )
    [session] = datarecord_session_launcher.running.values()
    assert session.registrations == {"base": body}


@pytest.mark.parametrize("suspend", [False, True], ids=["reopen", "suspend-and-reopen"])
def test_a_dead_instance_is_restarted_by_open_without_its_registrations(
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    new_user_headers: dict[str, str],
    project_uuid: str,
    session_url: str,
    suspend: bool,
) -> None:
    # Given a registration, and an instance that died and was removed
    _open(datarecord_session_api, new_user_headers, session_url)
    registration_url = f"{session_url}/registrations/base"
    datarecord_session_api.put(registration_url, json=REGISTRATION, headers=new_user_headers)
    datarecord_session_launcher.running.clear()

    # When the session is (suspended and) read again, then opened
    if suspend:
        assert (
            datarecord_session_api.delete(session_url, headers=new_user_headers).status_code == 204
        )
    get = datarecord_session_api.get(registration_url, headers=new_user_headers)
    reopened = datarecord_session_api.post(session_url, headers=new_user_headers)

    # Then the read answers 409 and starts nothing, and the open starts an empty instance
    _assert_no_session(get, project_uuid)
    assert len(datarecord_session_launcher.started) == 2, "only the open starts an instance"
    assert _result(reopened)["generation"] == 2
    [session] = datarecord_session_launcher.running.values()
    assert session.registrations == {}


def test_every_start_has_a_new_quack_token(
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    new_user_headers: dict[str, str],
    session_url: str,
) -> None:
    # Given an open session, then suspended
    first = _open(datarecord_session_api, new_user_headers, session_url)
    datarecord_session_api.delete(session_url, headers=new_user_headers)

    # When the session is opened again
    second = _open(datarecord_session_api, new_user_headers, session_url)

    # Then the new start hands out a new token, so an attach with the old one fails
    tokens = [spec.quack_token for spec in datarecord_session_launcher.started]
    assert tokens == [first["quack"]["token"], second["quack"]["token"]]
    assert tokens[0] != tokens[1], "a restart must not keep the token of the session before"


REGISTRATION_ROUTES = [
    ("PUT", "/registrations/base"),
    ("GET", "/registrations/base"),
    ("DELETE", "/registrations/base"),
]


@pytest.mark.parametrize(("method", "path"), REGISTRATION_ROUTES)
def test_a_registration_route_does_not_restart_a_session_that_fails_its_health_check(
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    new_user_headers: dict[str, str],
    project_uuid: str,
    session_url: str,
    method: str,
    path: str,
) -> None:
    # Given an open session whose instance stops answering
    _open(datarecord_session_api, new_user_headers, session_url)
    datarecord_session_launcher.healthy = False

    # When a registration route is called
    response = datarecord_session_api.request(
        method, f"{session_url}{path}", json=REGISTRATION, headers=new_user_headers
    )

    # Then the answer is the 409 session.not_running, and nothing restarted or stopped the instance
    _assert_no_session(response, project_uuid)
    assert len(datarecord_session_launcher.started) == 1, "only the open starts an instance"
    assert len(datarecord_session_launcher.running) == 1, "the check leaves the instance as it is"

    # And the session is the same one once it answers again
    datarecord_session_launcher.healthy = True
    assert _open(datarecord_session_api, new_user_headers, session_url)["generation"] == 1


@pytest.mark.parametrize(("method", "path"), REGISTRATION_ROUTES)
@pytest.mark.parametrize("suspended", [False, True], ids=["never-opened", "suspended"])
def test_a_registration_route_without_a_session_answers_no_session_and_starts_none(
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    new_user_headers: dict[str, str],
    project_uuid: str,
    session_url: str,
    method: str,
    path: str,
    suspended: bool,
) -> None:
    # Given a session that was never opened, or opened and suspended
    if suspended:
        _open(datarecord_session_api, new_user_headers, session_url)
        datarecord_session_api.delete(session_url, headers=new_user_headers)

    # When a registration route is called
    response = datarecord_session_api.request(
        method, f"{session_url}{path}", json=REGISTRATION, headers=new_user_headers
    )

    # Then the answer is the 409 session.not_running, and no instance started for it
    _assert_no_session(response, project_uuid)
    assert len(datarecord_session_launcher.started) == suspended
    assert datarecord_session_launcher.running == {}


def test_the_backend_keeps_no_table_of_registrations(db_engine: Engine) -> None:
    # When the tables of the backend's database are listed
    tables = inspect(db_engine).get_table_names()

    # Then the session's row is there, and the registrations are not
    assert "datarecord_sessions" in tables
    assert "datarecord_session_registrations" not in tables


def test_suspend_without_a_session_answers_204(
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    new_user_headers: dict[str, str],
    session_url: str,
) -> None:
    # When a project that never opened a session is suspended, twice
    first = datarecord_session_api.delete(session_url, headers=new_user_headers)
    second = datarecord_session_api.delete(session_url, headers=new_user_headers)

    # Then both answer 204
    assert (first.status_code, second.status_code) == (204, 204)
    assert datarecord_session_launcher.started == []


@pytest.mark.parametrize(("method", "path"), REGISTRATION_ROUTES)
@pytest.mark.parametrize(
    "error", [httpx2.ConnectError, httpx2.ReadError, httpx2.RemoteProtocolError]
)
def test_a_registration_route_whose_session_drops_the_connection_answers_no_session(
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    new_user_headers: dict[str, str],
    project_uuid: str,
    session_url: str,
    method: str,
    path: str,
    error: type[httpx2.TransportError],
) -> None:
    # Given an open session whose instance drops the connection of the registration
    _open(datarecord_session_api, new_user_headers, session_url)

    def drop(request: httpx2.Request) -> httpx2.Response:
        raise error("the instance dropped the connection", request=request)

    datarecord_session_launcher.answers["/registrations/base"] = drop

    # When a registration route is called
    response = datarecord_session_api.request(
        method, f"{session_url}{path}", json=REGISTRATION, headers=new_user_headers
    )

    # Then the answer is the 409 session.not_running
    _assert_no_session(response, project_uuid)
    assert len(datarecord_session_launcher.started) == 1


def test_a_registration_the_session_takes_too_long_for_is_a_gateway_timeout(
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    new_user_headers: dict[str, str],
    session_url: str,
) -> None:
    # Given an open session that does not answer the registration in time
    _open(datarecord_session_api, new_user_headers, session_url)

    def too_slow(request: httpx2.Request) -> httpx2.Response:
        raise httpx2.ReadTimeout("the session is busy", request=request)

    datarecord_session_launcher.answers["/registrations/base"] = too_slow

    # When the registration is put
    response = datarecord_session_api.put(
        f"{session_url}/registrations/base", json=REGISTRATION, headers=new_user_headers
    )

    # Then the answer is the 504, not a 409
    assert response.status_code == 504
    assert "ReadTimeout" in response.json()["detail"]["message"]


def test_an_instance_that_does_not_become_healthy_is_removed(
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    new_user_headers: dict[str, str],
    session_url: str,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given instances that never answer, and a short health timeout
    datarecord_session_launcher.healthy = False
    monkeypatch.setattr(datarecord_session_service, "HEALTH_TIMEOUT", 0.5)

    # When the session is opened
    response = datarecord_session_api.post(session_url, headers=new_user_headers)

    # Then the 200 went out with the first line, the stream ends with the error line of the
    # health step, and the started instance is removed again
    assert _lines(response) == [
        {"type": "step", "step": "start"},
        {"type": "step", "step": "health"},
        {
            "type": "error",
            "step": "health",
            "detail": "The datarecord session did not become healthy",
        },
    ]
    assert len(datarecord_session_launcher.started) == 1
    assert datarecord_session_launcher.running == {}


@pytest.mark.parametrize("name", ["Upper", "_staged", "a.b", "x" * 64])
def test_put_registration_rejects_a_bad_name(
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    new_user_headers: dict[str, str],
    session_url: str,
    name: str,
) -> None:
    # When a registration with a name the session cannot use is put
    response = datarecord_session_api.put(
        f"{session_url}/registrations/{name}", json=REGISTRATION, headers=new_user_headers
    )

    # Then it is refused before any session starts
    assert response.status_code == 422
    assert datarecord_session_launcher.started == []


ROUTES = [
    ("POST", ""),
    ("DELETE", ""),
    ("GET", "/registrations/base"),
    ("PUT", "/registrations/base"),
    ("DELETE", "/registrations/base"),
]


@pytest.mark.parametrize(("method", "path"), ROUTES)
def test_routes_require_authentication(
    datarecord_session_api: TestClient, session_url: str, method: str, path: str
) -> None:
    # When a route is called without credentials
    response = datarecord_session_api.request(method, f"{session_url}{path}", json=REGISTRATION)

    # Then it is refused as unauthenticated
    assert response.status_code == 401


@pytest.mark.parametrize(("method", "path"), ROUTES)
def test_routes_reject_a_non_owner(
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    second_user_headers: dict[str, str],
    session_url: str,
    method: str,
    path: str,
) -> None:
    # When another user calls a route on the project
    response = datarecord_session_api.request(
        method, f"{session_url}{path}", json=REGISTRATION, headers=second_user_headers
    )

    # Then they are refused, and no session starts
    assert response.status_code == 403
    assert datarecord_session_launcher.started == []


def test_open_unknown_project_returns_404(
    datarecord_session_api: TestClient, new_user_headers: dict[str, str]
) -> None:
    # When a session is opened for a project that does not exist
    response = datarecord_session_api.post(
        f"/v1/projects/{uuid4()}/datarecord-session", headers=new_user_headers
    )

    # Then it is not found
    assert response.status_code == 404


@pytest.mark.parametrize(
    "spoofed", [{}, {"X-Session-Upstream": "attacker:9494"}], ids=["plain", "spoofed"]
)
@pytest.mark.parametrize("healthy", [True, False], ids=["alive", "dead"])
def test_quack_auth_returns_the_upstream_of_the_active_session_without_asking_it(
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    new_user_headers: dict[str, str],
    project_uuid: str,
    session_url: str,
    spoofed: dict[str, str],
    healthy: bool,
) -> None:
    # Given an open session, whose instance may have stopped answering
    datarecord_session_api.post(session_url, headers=new_user_headers)
    datarecord_session_launcher.healthy = healthy

    # When Caddy checks a Quack request for the project
    response = datarecord_session_api.get(
        QUACK_AUTH_URL, headers={**new_user_headers, "X-Manta-Project": project_uuid, **spoofed}
    )

    # Then the session's Quack address is the upstream, and no instance was restarted
    assert response.status_code == 204
    [endpoint] = datarecord_session_launcher.running
    assert response.headers["X-Session-Upstream"] == f"{endpoint}:9494"
    assert len(datarecord_session_launcher.started) == 1


@pytest.mark.parametrize("suspended", [False, True], ids=["never-opened", "suspended"])
def test_quack_auth_refuses_a_project_without_an_active_session(
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    new_user_headers: dict[str, str],
    project_uuid: str,
    session_url: str,
    suspended: bool,
) -> None:
    # Given a session that was never opened, or opened and suspended
    if suspended:
        datarecord_session_api.post(session_url, headers=new_user_headers)
        datarecord_session_api.delete(session_url, headers=new_user_headers)

    # When Caddy checks a Quack request for the project
    response = datarecord_session_api.get(
        QUACK_AUTH_URL, headers={**new_user_headers, "X-Manta-Project": project_uuid}
    )

    # Then it is refused with a pointer to open the session, and no instance starts
    _assert_no_session(response, project_uuid)
    assert "X-Session-Upstream" not in response.headers
    assert len(datarecord_session_launcher.started) == suspended
    assert datarecord_session_launcher.running == {}


@pytest.mark.parametrize(
    ("ago", "advanced"), [(timedelta(minutes=2), True), (timedelta(seconds=30), False)]
)
def test_quack_auth_advances_last_used_at_at_most_once_a_minute(
    datarecord_session_api: TestClient,
    db_engine: Engine,
    new_user_headers: dict[str, str],
    project_uuid: str,
    session_url: str,
    ago: timedelta,
    advanced: bool,
) -> None:
    # Given an open session, last used some time ago
    datarecord_session_api.post(session_url, headers=new_user_headers)
    last_used = datetime.now(UTC) - ago
    project_id = select(Project.id).filter_by(uuid=project_uuid).scalar_subquery()
    of_project = DatarecordSession.project_id == project_id
    with Session(db_engine) as db:
        db.execute(update(DatarecordSession).where(of_project).values(last_used_at=last_used))
        db.commit()

    # When Caddy checks a Quack request for the project
    response = datarecord_session_api.get(
        QUACK_AUTH_URL, headers={**new_user_headers, "X-Manta-Project": project_uuid}
    )

    # Then the last use advances only when it is older than a minute
    assert response.status_code == 204
    with Session(db_engine) as db:
        stored = db.scalar(select(DatarecordSession.last_used_at).where(of_project))
    assert (stored > last_used) == advanced


def test_quack_auth_answers_a_repeated_check_without_the_database(
    datarecord_session_api: TestClient,
    db_engine: Engine,
    new_user_headers: dict[str, str],
    project_uuid: str,
    session_url: str,
) -> None:
    # Given an open session that Caddy checked once, and then last used two minutes ago
    datarecord_session_api.post(session_url, headers=new_user_headers)
    headers = {**new_user_headers, "X-Manta-Project": project_uuid}
    first = datarecord_session_api.get(QUACK_AUTH_URL, headers=headers)
    last_used = datetime.now(UTC) - timedelta(minutes=2)
    project_id = select(Project.id).filter_by(uuid=project_uuid).scalar_subquery()
    of_project = DatarecordSession.project_id == project_id
    with Session(db_engine) as db:
        db.execute(update(DatarecordSession).where(of_project).values(last_used_at=last_used))
        db.commit()

    # When Caddy checks the next Quack request with the same token
    second = datarecord_session_api.get(QUACK_AUTH_URL, headers=headers)

    # Then the answer is the remembered one, and the session's row was not written
    assert second.status_code == 204
    assert second.headers["X-Session-Upstream"] == first.headers["X-Session-Upstream"]
    with Session(db_engine) as db:
        stored = db.scalar(select(DatarecordSession.last_used_at).where(of_project))
    assert stored == last_used, "a remembered answer does not touch the session"


@pytest.mark.parametrize("reopened", [False, True], ids=["suspended", "reopened"])
def test_quack_auth_forgets_the_container_of_a_stopped_session(
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    new_user_headers: dict[str, str],
    project_uuid: str,
    session_url: str,
    reopened: bool,
) -> None:
    # Given an open session that Caddy checked, then suspended, and maybe opened again
    datarecord_session_api.post(session_url, headers=new_user_headers)
    headers = {**new_user_headers, "X-Manta-Project": project_uuid}
    first = datarecord_session_api.get(QUACK_AUTH_URL, headers=headers)
    datarecord_session_api.delete(session_url, headers=new_user_headers)
    if reopened:
        datarecord_session_api.post(session_url, headers=new_user_headers)

    # When Caddy checks the next Quack request with the same token
    second = datarecord_session_api.get(QUACK_AUTH_URL, headers=headers)

    # Then the stopped container is never the upstream
    assert first.status_code == 204
    if reopened:
        [endpoint] = datarecord_session_launcher.running
        assert second.headers["X-Session-Upstream"] == f"{endpoint}:9494"
        assert second.headers["X-Session-Upstream"] != first.headers["X-Session-Upstream"]
    else:
        assert second.status_code == 409
        assert "X-Session-Upstream" not in second.headers


def test_quack_auth_remembers_an_answer_for_its_token_only(
    datarecord_session_api: TestClient,
    new_user_headers: dict[str, str],
    second_user_headers: dict[str, str],
    project_uuid: str,
    session_url: str,
) -> None:
    # Given an open session that Caddy checked for its owner
    datarecord_session_api.post(session_url, headers=new_user_headers)
    datarecord_session_api.get(
        QUACK_AUTH_URL, headers={**new_user_headers, "X-Manta-Project": project_uuid}
    )

    # When Caddy checks a Quack request of another user for the same project
    response = datarecord_session_api.get(
        QUACK_AUTH_URL, headers={**second_user_headers, "X-Manta-Project": project_uuid}
    )

    # Then it is refused without an upstream
    assert response.status_code == 403
    assert "X-Session-Upstream" not in response.headers


@pytest.mark.parametrize(
    ("auth", "project", "status_code"),
    [
        ("none", "own", 401),
        ("invalid", "own", 401),
        ("second_user", "own", 403),
        ("owner", "unknown", 404),
        ("owner", "missing", 422),
        ("owner", "malformed", 422),
    ],
)
def test_quack_auth_refuses(
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    new_user_headers: dict[str, str],
    second_user_headers: dict[str, str],
    project_uuid: str,
    auth: str,
    project: str,
    status_code: int,
) -> None:
    # Given the request's credentials and project header
    auth_headers = {
        "none": {},
        "invalid": {"Authorization": "Bearer not-a-token"},
        "second_user": second_user_headers,
        "owner": new_user_headers,
    }[auth]
    project_headers = {
        "own": {"X-Manta-Project": project_uuid},
        "unknown": {"X-Manta-Project": str(uuid4())},
        "missing": {},
        "malformed": {"X-Manta-Project": "not-a-uuid"},
    }[project]
    headers = {**auth_headers, **project_headers, "X-Session-Upstream": "attacker:9494"}

    # When Caddy checks a Quack request
    response = datarecord_session_api.get(QUACK_AUTH_URL, headers=headers)

    # Then it is refused without an upstream, and no session starts
    assert response.status_code == status_code
    assert "X-Session-Upstream" not in response.headers
    assert datarecord_session_launcher.started == []


def test_a_diff_registration_is_put_and_not_replayed(
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    new_user_headers: dict[str, str],
    session_url: str,
) -> None:
    # Given a diff registration
    _open(datarecord_session_api, new_user_headers, session_url)
    after, before = str(uuid4()), str(uuid4())
    body = {"kind": "diff", "store": STORE, "after": after, "before": before}
    url = f"{session_url}/registrations/diff-wind"
    put = datarecord_session_api.put(url, json=body, headers=new_user_headers)

    # When the session is suspended and opened again
    datarecord_session_api.delete(session_url, headers=new_user_headers)
    datarecord_session_api.post(session_url, headers=new_user_headers)

    # Then the answer named both revisions, and the new instance holds no registration
    assert [line["type"] for line in _lines(put)] == ["step", "result"]
    result = _result(put)
    assert (result["revision"], result["after"], result["before"]) == (None, after, before)
    assert result["views"] == {"diff": ["changes"]}
    assert _lines(put)[0] == {"type": "step", "step": "diff"}
    [session] = datarecord_session_launcher.running.values()
    assert session.registrations == {}


def test_a_diff_registration_needs_both_revisions(
    datarecord_session_api: TestClient, new_user_headers: dict[str, str], session_url: str
) -> None:
    body = {"kind": "diff", "store": STORE, "after": str(uuid4())}

    response = datarecord_session_api.put(
        f"{session_url}/registrations/diff", json=body, headers=new_user_headers
    )

    assert response.status_code == 422


def test_a_registration_streams_its_steps_and_ends_with_the_result(
    datarecord_session_api: TestClient, new_user_headers: dict[str, str], session_url: str
) -> None:
    # Given an open session
    _open(datarecord_session_api, new_user_headers, session_url)

    # When a view with packs is put
    put = datarecord_session_api.put(
        f"{session_url}/registrations/base", json=REGISTRATION, headers=new_user_headers
    )

    # Then the lines of the session arrive in order, and the result has the registration's shape
    lines = _lines(put)
    assert lines[:-1] == [
        {"type": "step", "step": "views"},
        {"type": "step", "step": "static"},
        {"type": "step", "step": "summary", "done": 0, "total": 1},
        {"type": "step", "step": "summary", "done": 1, "total": 1},
        {"type": "step", "step": "packs"},
    ]
    assert lines[-1] == {
        "type": "result",
        "result": {
            "name": "base",
            "prefix": 'manta."base"',
            **REGISTRATION,
            "after": None,
            "before": None,
            "manifest": {},
            "views": {},
        },
    }


@pytest.mark.parametrize(
    "error", [httpx2.ReadError, httpx2.ReadTimeout, httpx2.RemoteProtocolError]
)
def test_a_connection_that_drops_after_the_first_line_ends_the_stream_with_an_error_line(
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    new_user_headers: dict[str, str],
    session_url: str,
    error: type[httpx2.TransportError],
) -> None:
    # Given a session whose stream breaks after its steps
    _open(datarecord_session_api, new_user_headers, session_url)
    datarecord_session_launcher.put_fault = error("the instance dropped the stream")

    # When a registration is put
    put = datarecord_session_api.put(
        f"{session_url}/registrations/base", json=REGISTRATION, headers=new_user_headers
    )

    # Then the 200 stands, the steps arrived, and the last line names the step it stopped in
    lines = _lines(put)
    steps = [line["step"] for line in lines[:-1]]
    assert steps == ["views", "static", "summary", "summary", "packs"]
    assert lines[-1]["step"] == "packs"
    assert lines[-1]["type"] == "error"
    assert error.__name__ in lines[-1]["detail"]


def test_a_stream_that_the_session_ends_without_a_final_line_is_passed_on_as_it_is(
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    new_user_headers: dict[str, str],
    session_url: str,
) -> None:
    # Given a session that closes the stream after its steps
    _open(datarecord_session_api, new_user_headers, session_url)
    datarecord_session_launcher.put_ends_early = True

    # When a registration is put
    put = datarecord_session_api.put(
        f"{session_url}/registrations/base", json=REGISTRATION, headers=new_user_headers
    )

    # Then the answer has the steps and no result or error line, for the frontend to count lost
    types = [line["type"] for line in _lines(put)]
    assert types == ["step"] * 5, "the backend adds no final line"


def test_an_error_line_of_the_session_is_passed_on(
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    new_user_headers: dict[str, str],
    session_url: str,
) -> None:
    # Given a session whose build fails in the summary
    _open(datarecord_session_api, new_user_headers, session_url)
    lines = [
        {"type": "step", "step": "summary", "done": 0, "total": 2},
        {"type": "error", "step": "summary", "detail": "Out of memory"},
    ]
    datarecord_session_launcher.answers["/registrations/base"] = lambda request: httpx2.Response(
        200, content=ndjson(*lines)
    )

    # When a registration is put
    put = datarecord_session_api.put(
        f"{session_url}/registrations/base", json=REGISTRATION, headers=new_user_headers
    )

    # Then both lines arrive as they are
    assert _lines(put) == lines


@pytest.mark.parametrize(
    ("content", "lines_before"),
    [
        (b"not json\n", 0),
        (b'{"type":"unknown"}\n', 0),
        (b'{"type":"step","step":"views"}\n{"type":"result","result":{"name":1}}\n', 1),
    ],
    ids=["not-json", "unknown-type", "unreadable-result-after-a-step"],
)
def test_a_line_the_backend_cannot_read_is_a_bad_gateway_or_an_error_line(
    datarecord_session_api: TestClient,
    datarecord_session_launcher: FakeDatarecordSessionLauncher,
    new_user_headers: dict[str, str],
    session_url: str,
    content: bytes,
    lines_before: int,
) -> None:
    # Given a session that answers a line of no known shape
    _open(datarecord_session_api, new_user_headers, session_url)
    datarecord_session_launcher.answers["/registrations/base"] = lambda request: httpx2.Response(
        200, content=content
    )

    # When a registration is put
    put = datarecord_session_api.put(
        f"{session_url}/registrations/base", json=REGISTRATION, headers=new_user_headers
    )

    # Then before the first line the status is 502, and after it the stream ends in an error line
    if lines_before == 0:
        assert put.status_code == 502
        assert "cannot read" in put.json()["detail"]["message"]
    else:
        lines = _lines(put)
        assert lines[0] == {"type": "step", "step": "views"}
        assert lines[-1]["type"] == "error"
        assert lines[-1]["step"] == "views"
        assert "cannot read" in lines[-1]["detail"]
