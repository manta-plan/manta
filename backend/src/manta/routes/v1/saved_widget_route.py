# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from uuid import UUID

from fastapi import APIRouter, Depends, Response, Security, status

from manta.routes.v1.requests.saved_widget_request import SaveSavedWidgetRequest
from manta.services.auth_service import authenticated_user
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.saved_widget_result import ListSavedWidgetsResult, SavedWidgetResult
from manta.services.saved_widget_service import SavedWidgetService

router = APIRouter(prefix="/projects/{project_uuid}/saved-widgets", tags=["dashboards"])


@router.get("", response_model=ListSavedWidgetsResult)
def list_saved_widgets(
    project_uuid: UUID,
    service: SavedWidgetService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> ListSavedWidgetsResult:
    return service.list_saved_widgets(project_uuid, user=current_user)


@router.put(
    "/{widget_uuid}",
    response_model=SavedWidgetResult,
    responses={status.HTTP_201_CREATED: {"model": SavedWidgetResult}},
)
def save_saved_widget(
    project_uuid: UUID,
    widget_uuid: UUID,
    request: SaveSavedWidgetRequest,
    response: Response,
    service: SavedWidgetService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> SavedWidgetResult:
    saved = service.save_saved_widget(
        project_uuid,
        widget_uuid,
        title=request.title,
        content=request.content,
        user=current_user,
    )
    if saved.created:
        response.status_code = status.HTTP_201_CREATED
    return saved.widget


@router.delete("/{widget_uuid}", status_code=status.HTTP_204_NO_CONTENT)
def delete_saved_widget(
    project_uuid: UUID,
    widget_uuid: UUID,
    service: SavedWidgetService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> None:
    service.delete_saved_widget(project_uuid, widget_uuid, user=current_user)
