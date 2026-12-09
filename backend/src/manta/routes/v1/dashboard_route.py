# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from uuid import UUID

from fastapi import APIRouter, Depends, Response, Security, status

from manta.routes.v1.requests.dashboard_request import SaveDashboardRequest
from manta.services.auth_service import authenticated_user
from manta.services.dashboard_service import DashboardService
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.dashboard_result import DashboardResult, ListDashboardsResult

router = APIRouter(prefix="/projects/{project_uuid}/dashboards", tags=["dashboards"])


@router.get("", response_model=ListDashboardsResult)
def list_dashboards(
    project_uuid: UUID,
    service: DashboardService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> ListDashboardsResult:
    return service.list_dashboards(project_uuid, user=current_user)


@router.put(
    "/{dashboard_uuid}",
    response_model=DashboardResult,
    responses={status.HTTP_201_CREATED: {"model": DashboardResult}},
)
def save_dashboard(
    project_uuid: UUID,
    dashboard_uuid: UUID,
    request: SaveDashboardRequest,
    response: Response,
    service: DashboardService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> DashboardResult:
    saved = service.save_dashboard(
        project_uuid,
        dashboard_uuid,
        name=request.name,
        content=request.content,
        version=request.version,
        user=current_user,
    )
    if saved.created:
        response.status_code = status.HTTP_201_CREATED
    return saved.dashboard


@router.get("/{dashboard_uuid}", response_model=DashboardResult)
def get_dashboard(
    project_uuid: UUID,
    dashboard_uuid: UUID,
    service: DashboardService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> DashboardResult:
    return service.get_dashboard(project_uuid, dashboard_uuid, user=current_user)


@router.delete("/{dashboard_uuid}", status_code=status.HTTP_204_NO_CONTENT)
def delete_dashboard(
    project_uuid: UUID,
    dashboard_uuid: UUID,
    service: DashboardService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> None:
    service.delete_dashboard(project_uuid, dashboard_uuid, user=current_user)
