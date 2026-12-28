# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from uuid import uuid4

import httpx2
import psycopg

CONTENT = {"elements": [{"id": "w1", "type": "chart"}]}


def _create_project(app_server: str, headers: dict[str, str]) -> str:
    response = httpx2.post(
        f"{app_server}/v1/projects", json={"name": "North Sea Wind"}, headers=headers
    )
    assert response.status_code == 201
    return response.json()["uuid"]


def _put_dashboard(
    app_server: str,
    headers: dict[str, str],
    project: str,
    dashboard: str,
    name: str = "Overview",
    content: dict | None = None,
    version: int | None = None,
) -> httpx2.Response:
    return httpx2.put(
        f"{app_server}/v1/projects/{project}/dashboards/{dashboard}",
        json={"name": name, "content": CONTENT if content is None else content, "version": version},
        headers=headers,
    )


def _put_element(
    app_server: str, headers: dict[str, str], project: str, element: str, title: str = "Load curve"
) -> httpx2.Response:
    return httpx2.put(
        f"{app_server}/v1/projects/{project}/saved-elements/{element}",
        json={"title": title, "content": CONTENT},
        headers=headers,
    )


# --- dashboards ---------------------------------------------------------


def test_put_dashboard_creates_it(
    app_server: str, db_connection: psycopg.Connection, new_user_headers: dict[str, str]
) -> None:
    # Given
    headers = new_user_headers
    project = _create_project(app_server, headers)
    dashboard = str(uuid4())

    # When
    response = _put_dashboard(app_server, headers, project, dashboard)

    # Then
    assert response.status_code == 201
    body = response.json()
    assert body["uuid"] == dashboard
    assert (body["name"], body["content"], body["version"]) == ("Overview", CONTENT, 1)
    assert body["created_at"]
    assert body["updated_at"]
    with db_connection.cursor() as cursor:
        cursor.execute("SELECT name, version FROM dashboards WHERE uuid = %s", (dashboard,))
        assert cursor.fetchone() == ("Overview", 1)


def test_put_dashboard_updates_it_and_bumps_the_version(
    app_server: str, new_user_headers: dict[str, str]
) -> None:
    # Given
    headers = new_user_headers
    project = _create_project(app_server, headers)
    dashboard = str(uuid4())
    _put_dashboard(app_server, headers, project, dashboard)

    # When
    response = _put_dashboard(
        app_server, headers, project, dashboard, name="Renamed", content={"a": 1}, version=1
    )

    # Then
    assert response.status_code == 200
    body = response.json()
    assert (body["name"], body["content"], body["version"]) == ("Renamed", {"a": 1}, 2)
    stored = httpx2.get(
        f"{app_server}/v1/projects/{project}/dashboards/{dashboard}", headers=headers
    ).json()
    assert (stored["name"], stored["version"]) == ("Renamed", 2)


def test_put_dashboard_with_a_stale_version_is_a_409(
    app_server: str, new_user_headers: dict[str, str]
) -> None:
    # Given a dashboard saved twice
    headers = new_user_headers
    project = _create_project(app_server, headers)
    dashboard = str(uuid4())
    _put_dashboard(app_server, headers, project, dashboard)
    _put_dashboard(app_server, headers, project, dashboard, version=1)

    # When saving again from version 1
    response = _put_dashboard(app_server, headers, project, dashboard, name="Stale", version=1)

    # Then
    assert response.status_code == 409
    assert "version 2" in response.json()["detail"]["message"]
    stored = httpx2.get(
        f"{app_server}/v1/projects/{project}/dashboards/{dashboard}", headers=headers
    ).json()
    assert (stored["name"], stored["version"]) == ("Overview", 2)


def test_put_existing_dashboard_without_a_version_is_a_409(
    app_server: str, new_user_headers: dict[str, str]
) -> None:
    # Given
    headers = new_user_headers
    project = _create_project(app_server, headers)
    dashboard = str(uuid4())
    _put_dashboard(app_server, headers, project, dashboard)

    # When
    response = _put_dashboard(app_server, headers, project, dashboard)

    # Then
    assert response.status_code == 409


def test_put_dashboard_with_an_invalid_body_is_rejected(
    app_server: str, new_user_headers: dict[str, str]
) -> None:
    # Given
    headers = new_user_headers
    project = _create_project(app_server, headers)
    url = f"{app_server}/v1/projects/{project}/dashboards/{uuid4()}"

    # When
    responses = [
        httpx2.put(url, json={"name": "", "content": {}}, headers=headers),
        httpx2.put(url, json={"name": "x", "content": []}, headers=headers),
        httpx2.put(url, json={"name": "x", "content": {"b": "x" * (1024 * 1024)}}, headers=headers),
    ]

    # Then
    assert [response.status_code for response in responses] == [422, 422, 422]


def test_list_dashboards_is_oldest_first(app_server: str, new_user_headers: dict[str, str]) -> None:
    # Given
    headers = new_user_headers
    project = _create_project(app_server, headers)
    first, second = str(uuid4()), str(uuid4())
    _put_dashboard(app_server, headers, project, first, name="First")
    _put_dashboard(app_server, headers, project, second, name="Second")

    # When
    response = httpx2.get(f"{app_server}/v1/projects/{project}/dashboards", headers=headers)

    # Then
    assert response.status_code == 200
    body = response.json()
    assert body["total"] == 2
    assert [item["uuid"] for item in body["items"]] == [first, second]


def test_list_dashboards_of_a_new_project_is_empty(
    app_server: str, new_user_headers: dict[str, str]
) -> None:
    # Given
    headers = new_user_headers
    project = _create_project(app_server, headers)

    # When
    response = httpx2.get(f"{app_server}/v1/projects/{project}/dashboards", headers=headers)

    # Then
    assert response.json() == {"items": [], "total": 0}


def test_get_dashboard_that_does_not_exist_is_a_404(
    app_server: str, new_user_headers: dict[str, str]
) -> None:
    # Given
    headers = new_user_headers
    project = _create_project(app_server, headers)

    # When
    response = httpx2.get(
        f"{app_server}/v1/projects/{project}/dashboards/{uuid4()}", headers=headers
    )

    # Then
    assert response.status_code == 404


def test_dashboards_of_another_users_project_are_refused(
    app_server: str, new_user_headers: dict[str, str], second_user_headers: dict[str, str]
) -> None:
    # Given
    headers = new_user_headers
    project = _create_project(app_server, headers)
    dashboard = str(uuid4())
    _put_dashboard(app_server, headers, project, dashboard)
    base = f"{app_server}/v1/projects/{project}/dashboards"

    # When
    responses = [
        httpx2.get(base, headers=second_user_headers),
        httpx2.get(f"{base}/{dashboard}", headers=second_user_headers),
        _put_dashboard(app_server, second_user_headers, project, dashboard, version=1),
        _put_dashboard(app_server, second_user_headers, project, str(uuid4())),
        httpx2.delete(f"{base}/{dashboard}", headers=second_user_headers),
    ]

    # Then the project is not theirs, and the dashboard is untouched
    assert [response.status_code for response in responses] == [403, 403, 403, 403, 403]
    stored = httpx2.get(f"{base}/{dashboard}", headers=headers).json()
    assert (stored["name"], stored["version"]) == ("Overview", 1)


def test_put_dashboard_with_the_uuid_of_another_projects_dashboard_is_a_404(
    app_server: str, new_user_headers: dict[str, str], second_user_headers: dict[str, str]
) -> None:
    # Given a dashboard in the admin's project, and a project of the second user
    headers = new_user_headers
    admin_project = _create_project(app_server, headers)
    other_project = _create_project(app_server, second_user_headers)
    dashboard = str(uuid4())
    _put_dashboard(app_server, headers, admin_project, dashboard)

    # When the second user saves under the same uuid in their own project
    created = _put_dashboard(app_server, second_user_headers, other_project, dashboard)
    updated = _put_dashboard(
        app_server, second_user_headers, other_project, dashboard, name="Hijacked", version=1
    )

    # Then
    assert (created.status_code, updated.status_code) == (404, 404)
    stored = httpx2.get(
        f"{app_server}/v1/projects/{admin_project}/dashboards/{dashboard}", headers=headers
    ).json()
    assert (stored["name"], stored["version"]) == ("Overview", 1)


def test_delete_dashboard(app_server: str, new_user_headers: dict[str, str]) -> None:
    # Given
    headers = new_user_headers
    project = _create_project(app_server, headers)
    dashboard = str(uuid4())
    _put_dashboard(app_server, headers, project, dashboard)
    url = f"{app_server}/v1/projects/{project}/dashboards/{dashboard}"

    # When
    response = httpx2.delete(url, headers=headers)

    # Then
    assert response.status_code == 204
    assert response.content == b""
    assert httpx2.get(url, headers=headers).status_code == 404
    assert httpx2.delete(url, headers=headers).status_code == 404


def test_dashboards_require_a_token(app_server: str) -> None:
    # When
    response = httpx2.get(f"{app_server}/v1/projects/{uuid4()}/dashboards")

    # Then
    assert response.status_code == 401


def test_deleting_a_project_deletes_its_dashboards_and_saved_elements(
    app_server: str, db_connection: psycopg.Connection, new_user_headers: dict[str, str]
) -> None:
    # Given
    headers = new_user_headers
    project = _create_project(app_server, headers)
    dashboard, element = str(uuid4()), str(uuid4())
    _put_dashboard(app_server, headers, project, dashboard)
    _put_element(app_server, headers, project, element)

    # When
    response = httpx2.delete(f"{app_server}/v1/projects/{project}", headers=headers)

    # Then
    assert response.status_code == 204
    with db_connection.cursor() as cursor:
        cursor.execute("SELECT count(*) FROM dashboards WHERE uuid = %s", (dashboard,))
        assert cursor.fetchone() == (0,)
        cursor.execute("SELECT count(*) FROM saved_elements WHERE uuid = %s", (element,))
        assert cursor.fetchone() == (0,)


# --- saved elements ------------------------------------------------------


def test_put_saved_element_creates_then_replaces_it(
    app_server: str, new_user_headers: dict[str, str]
) -> None:
    # Given
    headers = new_user_headers
    project = _create_project(app_server, headers)
    element = str(uuid4())

    # When
    created = _put_element(app_server, headers, project, element)
    replaced = _put_element(app_server, headers, project, element, title="Renamed")

    # Then
    assert (created.status_code, replaced.status_code) == (201, 200)
    assert created.json()["uuid"] == element
    assert (replaced.json()["title"], replaced.json()["content"]) == ("Renamed", CONTENT)
    assert set(replaced.json()) == {"uuid", "title", "content", "created_at", "updated_at"}


def test_list_saved_elements_is_oldest_first(
    app_server: str, new_user_headers: dict[str, str]
) -> None:
    # Given
    headers = new_user_headers
    project = _create_project(app_server, headers)
    first, second = str(uuid4()), str(uuid4())
    _put_element(app_server, headers, project, first)
    _put_element(app_server, headers, project, second)

    # When
    response = httpx2.get(f"{app_server}/v1/projects/{project}/saved-elements", headers=headers)

    # Then
    body = response.json()
    assert body["total"] == 2
    assert [item["uuid"] for item in body["items"]] == [first, second]


def test_put_saved_element_with_an_invalid_body_is_rejected(
    app_server: str, new_user_headers: dict[str, str]
) -> None:
    # Given
    headers = new_user_headers
    project = _create_project(app_server, headers)
    url = f"{app_server}/v1/projects/{project}/saved-elements/{uuid4()}"

    # When
    responses = [
        httpx2.put(url, json={"title": "", "content": {}}, headers=headers),
        httpx2.put(url, json={"title": "x", "content": []}, headers=headers),
        httpx2.put(
            url, json={"title": "x", "content": {"b": "x" * (1024 * 1024)}}, headers=headers
        ),
    ]

    # Then
    assert [response.status_code for response in responses] == [422, 422, 422]


def test_saved_elements_of_another_users_project_are_refused(
    app_server: str, new_user_headers: dict[str, str], second_user_headers: dict[str, str]
) -> None:
    # Given
    headers = new_user_headers
    project = _create_project(app_server, headers)
    element = str(uuid4())
    _put_element(app_server, headers, project, element)
    base = f"{app_server}/v1/projects/{project}/saved-elements"

    # When
    responses = [
        httpx2.get(base, headers=second_user_headers),
        _put_element(app_server, second_user_headers, project, element, title="Hijacked"),
        httpx2.delete(f"{base}/{element}", headers=second_user_headers),
    ]

    # Then
    assert [response.status_code for response in responses] == [403, 403, 403]
    assert httpx2.get(base, headers=headers).json()["items"][0]["title"] == "Load curve"


def test_put_saved_element_with_the_uuid_of_another_projects_element_is_a_404(
    app_server: str, new_user_headers: dict[str, str], second_user_headers: dict[str, str]
) -> None:
    # Given
    headers = new_user_headers
    admin_project = _create_project(app_server, headers)
    other_project = _create_project(app_server, second_user_headers)
    element = str(uuid4())
    _put_element(app_server, headers, admin_project, element)

    # When
    response = _put_element(
        app_server, second_user_headers, other_project, element, title="Hijacked"
    )

    # Then
    assert response.status_code == 404
    items = httpx2.get(
        f"{app_server}/v1/projects/{admin_project}/saved-elements", headers=headers
    ).json()["items"]
    assert items[0]["title"] == "Load curve"


def test_delete_saved_element(app_server: str, new_user_headers: dict[str, str]) -> None:
    # Given
    headers = new_user_headers
    project = _create_project(app_server, headers)
    element = str(uuid4())
    _put_element(app_server, headers, project, element)
    url = f"{app_server}/v1/projects/{project}/saved-elements/{element}"

    # When
    response = httpx2.delete(url, headers=headers)

    # Then
    assert response.status_code == 204
    assert httpx2.delete(url, headers=headers).status_code == 404
