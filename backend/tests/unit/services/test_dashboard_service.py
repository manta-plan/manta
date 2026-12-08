# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from datetime import UTC, datetime
from uuid import uuid4

import pytest
from fastapi import HTTPException

from manta.entities import Dashboard, Project
from manta.services.dashboard_service import DashboardService
from manta.services.errors import AuthorizationError
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.user_service import UserService

CONTENT = {"elements": [{"id": "w1"}]}


def _user(user_id: int = 1) -> AuthenticatedUserResult:
    return AuthenticatedUserResult(id=user_id, uuid=uuid4(), username="alice")


def _project(owner_id: int = 1, project_id: int = 10) -> Project:
    project = Project(name="North Sea Wind", description=None, owner_id=owner_id)
    project.id = project_id
    project.uuid = uuid4()
    return project


def _dashboard(project_id: int = 10, version: int = 3, name: str = "Overview") -> Dashboard:
    dashboard = Dashboard(project_id=project_id, name=name, content={"old": True}, version=version)
    dashboard.id = 5
    dashboard.uuid = uuid4()
    dashboard.created_at = datetime.now(UTC)
    dashboard.updated_at = dashboard.created_at
    return dashboard


def _service(mock_db_class, project: Project | None, dashboard=None) -> tuple:
    db = mock_db_class({Project: project, Dashboard: dashboard})
    return DashboardService(db=db, user_service=UserService(db)), db


def test_list_dashboards_returns_the_projects_dashboards(mock_db_class) -> None:
    # Given
    project = _project()
    dashboards = [_dashboard(name="First"), _dashboard(name="Second")]
    service, _ = _service(mock_db_class, project, dashboards)

    # When
    result = service.list_dashboards(project.uuid, _user())

    # Then
    assert [item.name for item in result.items] == ["First", "Second"]
    assert result.total == 2


def test_list_dashboards_is_scoped_to_the_project_oldest_first(mock_db_class) -> None:
    # Given
    project = _project(project_id=42)
    service, db = _service(mock_db_class, project, [])

    # When
    service.list_dashboards(project.uuid, _user())

    # Then
    query = db.last_query
    assert [str(f) for f in query.filters] == ["dashboards.project_id = :project_id_1"]
    assert list(query.order_by_args) == [Dashboard.created_at, Dashboard.id]


def test_list_dashboards_of_a_project_that_does_not_exist_is_a_404(mock_db_class) -> None:
    # Given
    service, _ = _service(mock_db_class, None)

    # When/Then
    with pytest.raises(HTTPException) as error:
        service.list_dashboards(uuid4(), _user())
    assert error.value.status_code == 404


def test_dashboards_of_a_project_of_another_user_are_refused(mock_db_class) -> None:
    # Given
    project = _project(owner_id=2)
    service, db = _service(mock_db_class, project, _dashboard())

    # When/Then
    with pytest.raises(AuthorizationError):
        service.get_dashboard(project.uuid, uuid4(), _user(user_id=1))
    with pytest.raises(AuthorizationError):
        service.save_dashboard(project.uuid, uuid4(), "x", CONTENT, None, _user(user_id=1))
    with pytest.raises(AuthorizationError):
        service.delete_dashboard(project.uuid, uuid4(), _user(user_id=1))
    db.add.assert_not_called()
    db.delete.assert_not_called()
    db.commit.assert_not_called()


def test_get_dashboard(mock_db_class) -> None:
    # Given
    project = _project()
    dashboard = _dashboard()
    service, _ = _service(mock_db_class, project, dashboard)

    # When
    result = service.get_dashboard(project.uuid, dashboard.uuid, _user())

    # Then
    assert result.uuid == dashboard.uuid
    assert (result.name, result.content, result.version) == ("Overview", {"old": True}, 3)


def test_get_dashboard_that_does_not_exist_is_a_404(mock_db_class) -> None:
    # Given
    project = _project()
    service, _ = _service(mock_db_class, project, None)

    # When/Then
    with pytest.raises(HTTPException) as error:
        service.get_dashboard(project.uuid, uuid4(), _user())
    assert error.value.status_code == 404


def test_get_dashboard_of_another_project_is_a_404(mock_db_class) -> None:
    # Given
    project = _project(project_id=10)
    service, _ = _service(mock_db_class, project, _dashboard(project_id=99))

    # When/Then
    with pytest.raises(HTTPException) as error:
        service.get_dashboard(project.uuid, uuid4(), _user())
    assert error.value.status_code == 404


@pytest.mark.parametrize("version", [None, 7], ids=["no_version", "any_version"])
def test_save_dashboard_creates_it_at_version_1(version, mock_db_class) -> None:
    # Given
    project = _project()
    service, db = _service(mock_db_class, project, None)
    dashboard_uuid = uuid4()
    db.uuid = dashboard_uuid

    # When
    result = service.save_dashboard(
        project.uuid, dashboard_uuid, "Overview", CONTENT, version, _user()
    )

    # Then
    db.add.assert_called_once()
    db.commit.assert_called_once()
    added = db.add.call_args.args[0]
    assert (added.project_id, added.name, added.content, added.version) == (
        10,
        "Overview",
        CONTENT,
        1,
    )
    assert result.created is True
    assert result.dashboard.uuid == dashboard_uuid
    assert result.dashboard.version == 1


def test_save_dashboard_locks_the_row_it_checks(mock_db_class) -> None:
    # Given
    project = _project()
    service, db = _service(mock_db_class, project, None)

    # When
    service.save_dashboard(project.uuid, uuid4(), "Overview", CONTENT, None, _user())

    # Then
    assert db.last_query.locked is True


def test_save_dashboard_replaces_it_and_bumps_the_version(mock_db_class) -> None:
    # Given
    project = _project()
    dashboard = _dashboard(version=3)
    service, db = _service(mock_db_class, project, dashboard)

    # When
    result = service.save_dashboard(project.uuid, dashboard.uuid, "Renamed", CONTENT, 3, _user())

    # Then
    db.add.assert_not_called()
    db.commit.assert_called_once()
    assert (dashboard.name, dashboard.content, dashboard.version) == ("Renamed", CONTENT, 4)
    assert result.created is False
    assert result.dashboard.version == 4


@pytest.mark.parametrize("version", [2, 4], ids=["older", "newer"])
def test_save_dashboard_with_a_stale_version_is_a_409(version, mock_db_class) -> None:
    # Given
    project = _project()
    dashboard = _dashboard(version=3)
    service, db = _service(mock_db_class, project, dashboard)

    # When/Then
    with pytest.raises(HTTPException) as error:
        service.save_dashboard(project.uuid, dashboard.uuid, "Renamed", CONTENT, version, _user())
    assert error.value.status_code == 409
    assert "version 3" in error.value.detail
    db.commit.assert_not_called()
    assert (dashboard.name, dashboard.version) == ("Overview", 3)


def test_save_existing_dashboard_without_a_version_is_a_409(mock_db_class) -> None:
    # Given
    project = _project()
    dashboard = _dashboard(version=3)
    service, db = _service(mock_db_class, project, dashboard)

    # When/Then
    with pytest.raises(HTTPException) as error:
        service.save_dashboard(project.uuid, dashboard.uuid, "Renamed", CONTENT, None, _user())
    assert error.value.status_code == 409
    db.commit.assert_not_called()


def test_save_dashboard_whose_uuid_belongs_to_another_project_is_a_404(mock_db_class) -> None:
    # Given
    project = _project(project_id=10)
    other = _dashboard(project_id=99, version=3)
    service, db = _service(mock_db_class, project, other)

    # When/Then
    with pytest.raises(HTTPException) as error:
        service.save_dashboard(project.uuid, other.uuid, "Hijacked", CONTENT, 3, _user())
    assert error.value.status_code == 404
    db.add.assert_not_called()
    db.commit.assert_not_called()
    assert other.name == "Overview"


def test_delete_dashboard(mock_db_class) -> None:
    # Given
    project = _project()
    dashboard = _dashboard()
    service, db = _service(mock_db_class, project, dashboard)

    # When
    service.delete_dashboard(project.uuid, dashboard.uuid, _user())

    # Then
    db.delete.assert_called_once_with(dashboard)
    db.commit.assert_called_once()


@pytest.mark.parametrize("project_id", [None, 99], ids=["absent", "other_project"])
def test_delete_dashboard_that_is_not_in_the_project_is_a_404(project_id, mock_db_class) -> None:
    # Given
    project = _project(project_id=10)
    dashboard = None if project_id is None else _dashboard(project_id=project_id)
    service, db = _service(mock_db_class, project, dashboard)

    # When/Then
    with pytest.raises(HTTPException) as error:
        service.delete_dashboard(project.uuid, uuid4(), _user())
    assert error.value.status_code == 404
    db.delete.assert_not_called()
