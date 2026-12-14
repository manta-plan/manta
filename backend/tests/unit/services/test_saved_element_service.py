# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from datetime import UTC, datetime
from uuid import uuid4

import pytest
from fastapi import HTTPException

from manta.entities import Project, SavedElement
from manta.services.errors import AuthorizationError
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.saved_element_service import SavedElementService
from manta.services.user_service import UserService

CONTENT = {"kind": "chart"}


def _user(user_id: int = 1) -> AuthenticatedUserResult:
    return AuthenticatedUserResult(id=user_id, uuid=uuid4(), username="alice")


def _project(owner_id: int = 1, project_id: int = 10) -> Project:
    project = Project(name="North Sea Wind", description=None, owner_id=owner_id)
    project.id = project_id
    project.uuid = uuid4()
    return project


def _element(project_id: int = 10, title: str = "Load curve") -> SavedElement:
    element = SavedElement(project_id=project_id, title=title, content={"old": True})
    element.id = 5
    element.uuid = uuid4()
    element.created_at = datetime.now(UTC)
    element.updated_at = element.created_at
    return element


def _service(mock_db_class, project: Project | None, element=None) -> tuple:
    db = mock_db_class({Project: project, SavedElement: element})
    return SavedElementService(db=db, user_service=UserService(db)), db


def test_list_saved_elements_returns_the_projects_elements(mock_db_class) -> None:
    # Given
    project = _project()
    service, _ = _service(mock_db_class, project, [_element(title="A"), _element(title="B")])

    # When
    result = service.list_saved_elements(project.uuid, _user())

    # Then
    assert [item.title for item in result.items] == ["A", "B"]
    assert result.total == 2


def test_list_saved_elements_is_scoped_to_the_project_oldest_first(mock_db_class) -> None:
    # Given
    project = _project()
    service, db = _service(mock_db_class, project, [])

    # When
    service.list_saved_elements(project.uuid, _user())

    # Then
    assert [str(f) for f in db.last_query.filters] == ["saved_elements.project_id = :project_id_1"]
    assert list(db.last_query.order_by_args) == [SavedElement.created_at, SavedElement.id]


def test_list_saved_elements_of_a_project_that_does_not_exist_is_a_404(mock_db_class) -> None:
    # Given
    service, _ = _service(mock_db_class, None)

    # When/Then
    with pytest.raises(HTTPException) as error:
        service.list_saved_elements(uuid4(), _user())
    assert error.value.status_code == 404


def test_saved_elements_of_a_project_of_another_user_are_refused(mock_db_class) -> None:
    # Given
    project = _project(owner_id=2)
    service, db = _service(mock_db_class, project, _element())

    # When/Then
    with pytest.raises(AuthorizationError):
        service.list_saved_elements(project.uuid, _user())
    with pytest.raises(AuthorizationError):
        service.save_saved_element(project.uuid, uuid4(), "x", CONTENT, _user())
    with pytest.raises(AuthorizationError):
        service.delete_saved_element(project.uuid, uuid4(), _user())
    db.add.assert_not_called()
    db.delete.assert_not_called()


def test_save_saved_element_creates_it(mock_db_class) -> None:
    # Given
    project = _project()
    service, db = _service(mock_db_class, project, None)
    element_uuid = uuid4()
    db.uuid = element_uuid

    # When
    result = service.save_saved_element(project.uuid, element_uuid, "Load curve", CONTENT, _user())

    # Then
    db.commit.assert_called_once()
    added = db.add.call_args.args[0]
    assert (added.project_id, added.title, added.content) == (10, "Load curve", CONTENT)
    assert result.created is True
    assert result.element.uuid == element_uuid


def test_save_saved_element_replaces_it(mock_db_class) -> None:
    # Given
    project = _project()
    element = _element()
    service, db = _service(mock_db_class, project, element)

    # When
    result = service.save_saved_element(project.uuid, element.uuid, "Renamed", CONTENT, _user())

    # Then
    db.add.assert_not_called()
    db.commit.assert_called_once()
    assert (element.title, element.content) == ("Renamed", CONTENT)
    assert result.created is False


def test_save_saved_element_whose_uuid_belongs_to_another_project_is_a_404(mock_db_class) -> None:
    # Given
    project = _project(project_id=10)
    other = _element(project_id=99)
    service, db = _service(mock_db_class, project, other)

    # When/Then
    with pytest.raises(HTTPException) as error:
        service.save_saved_element(project.uuid, other.uuid, "Hijacked", CONTENT, _user())

    assert error.value.status_code == 404
    db.commit.assert_not_called()
    assert other.title == "Load curve"


def test_delete_saved_element(mock_db_class) -> None:
    # Given
    project = _project()
    element = _element()
    service, db = _service(mock_db_class, project, element)

    # When
    service.delete_saved_element(project.uuid, element.uuid, _user())

    # Then
    db.delete.assert_called_once_with(element)
    db.commit.assert_called_once()


@pytest.mark.parametrize("project_id", [None, 99], ids=["absent", "other_project"])
def test_delete_saved_element_that_is_not_in_the_project_is_a_404(
    project_id, mock_db_class
) -> None:
    # Given
    project = _project(project_id=10)
    element = None if project_id is None else _element(project_id=project_id)
    service, db = _service(mock_db_class, project, element)

    # When/Then
    with pytest.raises(HTTPException) as error:
        service.delete_saved_element(project.uuid, uuid4(), _user())
    assert error.value.status_code == 404
    db.delete.assert_not_called()
