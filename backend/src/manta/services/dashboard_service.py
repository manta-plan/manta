# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import logging
from typing import Any
from uuid import UUID

from fastapi import Depends, HTTPException
from sqlalchemy.orm import Session

from manta.config.database_config import get_db_session
from manta.entities import Dashboard, Project
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.dashboard_result import (
    DashboardResult,
    ListDashboardsResult,
    SaveDashboardResult,
)
from manta.services.user_service import UserService

logger = logging.getLogger(__name__)


class DashboardService:
    """The dashboards of a project, reached only through its owner."""

    def __init__(
        self,
        db: Session = Depends(get_db_session),
        user_service: UserService = Depends(),
    ) -> None:
        self.db = db
        self.user_service = user_service

    def list_dashboards(
        self, project_uuid: UUID, user: AuthenticatedUserResult
    ) -> ListDashboardsResult:
        """The project's dashboards, oldest first."""
        project = self.user_service.get_owned_project(project_uuid, user)
        dashboards = (
            self.db.query(Dashboard)
            .filter(Dashboard.project_id == project.id)
            .order_by(Dashboard.created_at, Dashboard.id)
            .all()
        )
        return ListDashboardsResult(
            items=[_to_result(dashboard) for dashboard in dashboards], total=len(dashboards)
        )

    def get_dashboard(
        self, project_uuid: UUID, dashboard_uuid: UUID, user: AuthenticatedUserResult
    ) -> DashboardResult:
        project = self.user_service.get_owned_project(project_uuid, user)
        dashboard = self._find(project, dashboard_uuid)
        if dashboard is None:
            raise _not_found(dashboard_uuid)
        return _to_result(dashboard)

    def save_dashboard(
        self,
        project_uuid: UUID,
        dashboard_uuid: UUID,
        name: str,
        content: dict[str, Any],
        version: int | None,
        user: AuthenticatedUserResult,
    ) -> SaveDashboardResult:
        """Creates the dashboard at version 1, ignoring `version`, or replaces its name
        and content and bumps its version. Replacing needs the stored `version`: a
        missing or different one is refused with a 409, so a stale editor cannot
        overwrite a newer save."""
        project = self.user_service.get_owned_project(project_uuid, user)
        dashboard = self._find(project, dashboard_uuid, lock=True)
        created = dashboard is None
        if dashboard is None:
            dashboard = Dashboard(
                uuid=dashboard_uuid, project_id=project.id, name=name, content=content, version=1
            )
            self.db.add(dashboard)
        else:
            _ensure_current(dashboard, version)
            dashboard.name = name
            dashboard.content = content
            dashboard.version += 1
        self.db.flush()
        self.db.refresh(dashboard)
        saved = _to_result(dashboard)
        self.db.commit()

        logger.info(
            "Saved dashboard %r (uuid=%s, version=%d)", saved.name, dashboard_uuid, saved.version
        )

        return SaveDashboardResult(dashboard=saved, created=created)

    def delete_dashboard(
        self, project_uuid: UUID, dashboard_uuid: UUID, user: AuthenticatedUserResult
    ) -> None:
        project = self.user_service.get_owned_project(project_uuid, user)
        dashboard = self._find(project, dashboard_uuid)
        if dashboard is None:
            raise _not_found(dashboard_uuid)
        self.db.delete(dashboard)
        self.db.commit()

        logger.info("Deleted dashboard %r (uuid=%s)", dashboard.name, dashboard_uuid)

    def _find(self, project: Project, dashboard_uuid: UUID, lock: bool = False) -> Dashboard | None:
        """The dashboard with this uuid, or None when there is none. One that belongs to
        another project raises the same 404 as an absent one in a get, so its existence
        does not leak and a save cannot overwrite it. With `lock`, the row stays locked
        until the commit, so two saves cannot both pass the version check."""
        query = self.db.query(Dashboard).filter(Dashboard.uuid == dashboard_uuid)
        if lock:
            query = query.with_for_update()
        dashboard = query.one_or_none()
        if dashboard is not None and dashboard.project_id != project.id:
            raise _not_found(dashboard_uuid)
        return dashboard


def _ensure_current(dashboard: Dashboard, version: int | None) -> None:
    if version is None:
        raise HTTPException(
            status_code=409,
            detail=(
                f"Dashboard {dashboard.uuid} already exists: send its current version "
                f"({dashboard.version}) to replace it"
            ),
        )
    if version != dashboard.version:
        raise HTTPException(
            status_code=409,
            detail=(
                f"Dashboard {dashboard.uuid} is at version {dashboard.version}, "
                f"not {version}: it was changed since you loaded it"
            ),
        )


def _not_found(dashboard_uuid: UUID) -> HTTPException:
    return HTTPException(status_code=404, detail=f"Dashboard {dashboard_uuid} not found")


def _to_result(dashboard: Dashboard) -> DashboardResult:
    return DashboardResult(
        uuid=dashboard.uuid,
        name=dashboard.name,
        content=dashboard.content,
        version=dashboard.version,
        created_at=dashboard.created_at,
        updated_at=dashboard.updated_at,
    )
