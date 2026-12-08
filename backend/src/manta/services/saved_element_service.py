# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import logging
from typing import Any
from uuid import UUID

from fastapi import Depends, HTTPException
from sqlalchemy.orm import Session

from manta.config.database_config import get_db_session
from manta.entities import Project, SavedElement
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.saved_element_result import (
    ListSavedElementsResult,
    SavedElementResult,
    SaveSavedElementResult,
)
from manta.services.user_service import UserService

logger = logging.getLogger(__name__)


class SavedElementService:
    """The saved elements of a project, reached only through its owner."""

    def __init__(
        self,
        db: Session = Depends(get_db_session),
        user_service: UserService = Depends(),
    ) -> None:
        self.db = db
        self.user_service = user_service

    def list_saved_elements(
        self, project_uuid: UUID, user: AuthenticatedUserResult
    ) -> ListSavedElementsResult:
        """The project's saved elements, oldest first."""
        project = self.user_service.get_owned_project(project_uuid, user)
        elements = (
            self.db.query(SavedElement)
            .filter(SavedElement.project_id == project.id)
            .order_by(SavedElement.created_at, SavedElement.id)
            .all()
        )
        return ListSavedElementsResult(
            items=[_to_result(element) for element in elements], total=len(elements)
        )

    def save_saved_element(
        self,
        project_uuid: UUID,
        element_uuid: UUID,
        title: str,
        content: dict[str, Any],
        user: AuthenticatedUserResult,
    ) -> SaveSavedElementResult:
        """Creates the element or replaces its title and content: the last write wins."""
        project = self.user_service.get_owned_project(project_uuid, user)
        element = self._find(project, element_uuid)
        created = element is None
        if element is None:
            element = SavedElement(
                uuid=element_uuid, project_id=project.id, title=title, content=content
            )
            self.db.add(element)
        else:
            element.title = title
            element.content = content
        self.db.commit()

        logger.info("Saved element %r (uuid=%s)", element.title, element_uuid)

        return SaveSavedElementResult(element=_to_result(element), created=created)

    def delete_saved_element(
        self, project_uuid: UUID, element_uuid: UUID, user: AuthenticatedUserResult
    ) -> None:
        project = self.user_service.get_owned_project(project_uuid, user)
        element = self._find(project, element_uuid)
        if element is None:
            raise _not_found(element_uuid)
        self.db.delete(element)
        self.db.commit()

        logger.info("Deleted element %r (uuid=%s)", element.title, element_uuid)

    def _find(self, project: Project, element_uuid: UUID) -> SavedElement | None:
        """The element with this uuid, or None when there is none. One that belongs to
        another project raises the same 404 as an absent one in a delete, so its
        existence does not leak and a save cannot overwrite it."""
        element = (
            self.db.query(SavedElement).filter(SavedElement.uuid == element_uuid).one_or_none()
        )
        if element is not None and element.project_id != project.id:
            raise _not_found(element_uuid)
        return element


def _not_found(element_uuid: UUID) -> HTTPException:
    return HTTPException(status_code=404, detail=f"Saved element {element_uuid} not found")


def _to_result(element: SavedElement) -> SavedElementResult:
    return SavedElementResult(
        uuid=element.uuid,
        title=element.title,
        content=element.content,
        created_at=element.created_at,
        updated_at=element.updated_at,
    )
