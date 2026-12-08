# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import logging
from typing import Any
from uuid import UUID

from fastapi import Depends, HTTPException
from sqlalchemy.orm import Session

from manta.config.database_config import get_db_session
from manta.entities import Project, SavedWidget
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.saved_widget_result import (
    ListSavedWidgetsResult,
    SavedWidgetResult,
    SaveSavedWidgetResult,
)
from manta.services.user_service import UserService

logger = logging.getLogger(__name__)


class SavedWidgetService:
    """The saved widgets of a project, reached only through its owner."""

    def __init__(
        self,
        db: Session = Depends(get_db_session),
        user_service: UserService = Depends(),
    ) -> None:
        self.db = db
        self.user_service = user_service

    def list_saved_widgets(
        self, project_uuid: UUID, user: AuthenticatedUserResult
    ) -> ListSavedWidgetsResult:
        """The project's saved widgets, oldest first."""
        project = self.user_service.get_owned_project(project_uuid, user)
        widgets = (
            self.db.query(SavedWidget)
            .filter(SavedWidget.project_id == project.id)
            .order_by(SavedWidget.created_at, SavedWidget.id)
            .all()
        )
        return ListSavedWidgetsResult(
            items=[_to_result(widget) for widget in widgets], total=len(widgets)
        )

    def save_saved_widget(
        self,
        project_uuid: UUID,
        widget_uuid: UUID,
        title: str,
        content: dict[str, Any],
        user: AuthenticatedUserResult,
    ) -> SaveSavedWidgetResult:
        """Creates the widget or replaces its title and content: the last write wins."""
        project = self.user_service.get_owned_project(project_uuid, user)
        widget = self._find(project, widget_uuid)
        created = widget is None
        if widget is None:
            widget = SavedWidget(
                uuid=widget_uuid, project_id=project.id, title=title, content=content
            )
            self.db.add(widget)
        else:
            widget.title = title
            widget.content = content
        self.db.commit()

        logger.info("Saved widget %r (uuid=%s)", widget.title, widget_uuid)

        return SaveSavedWidgetResult(widget=_to_result(widget), created=created)

    def delete_saved_widget(
        self, project_uuid: UUID, widget_uuid: UUID, user: AuthenticatedUserResult
    ) -> None:
        project = self.user_service.get_owned_project(project_uuid, user)
        widget = self._find(project, widget_uuid)
        if widget is None:
            raise _not_found(widget_uuid)
        self.db.delete(widget)
        self.db.commit()

        logger.info("Deleted widget %r (uuid=%s)", widget.title, widget_uuid)

    def _find(self, project: Project, widget_uuid: UUID) -> SavedWidget | None:
        """The widget with this uuid, or None when there is none. One that belongs to
        another project raises the same 404 as an absent one in a delete, so its
        existence does not leak and a save cannot overwrite it."""
        widget = self.db.query(SavedWidget).filter(SavedWidget.uuid == widget_uuid).one_or_none()
        if widget is not None and widget.project_id != project.id:
            raise _not_found(widget_uuid)
        return widget


def _not_found(widget_uuid: UUID) -> HTTPException:
    return HTTPException(status_code=404, detail=f"Saved widget {widget_uuid} not found")


def _to_result(widget: SavedWidget) -> SavedWidgetResult:
    return SavedWidgetResult(
        uuid=widget.uuid,
        title=widget.title,
        content=widget.content,
        created_at=widget.created_at,
        updated_at=widget.updated_at,
    )
