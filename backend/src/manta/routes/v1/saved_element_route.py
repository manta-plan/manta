# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from uuid import UUID

from fastapi import APIRouter, Depends, Response, Security, status

from manta.routes.v1.requests.saved_element_request import SaveSavedElementRequest
from manta.services.auth_service import authenticated_user
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.saved_element_result import ListSavedElementsResult, SavedElementResult
from manta.services.saved_element_service import SavedElementService

router = APIRouter(prefix="/projects/{project_uuid}/saved-elements", tags=["dashboards"])


@router.get("", response_model=ListSavedElementsResult)
def list_saved_elements(
    project_uuid: UUID,
    service: SavedElementService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> ListSavedElementsResult:
    return service.list_saved_elements(project_uuid, user=current_user)


@router.put(
    "/{element_uuid}",
    response_model=SavedElementResult,
    responses={status.HTTP_201_CREATED: {"model": SavedElementResult}},
)
def save_saved_element(
    project_uuid: UUID,
    element_uuid: UUID,
    request: SaveSavedElementRequest,
    response: Response,
    service: SavedElementService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> SavedElementResult:
    saved = service.save_saved_element(
        project_uuid,
        element_uuid,
        title=request.title,
        content=request.content,
        user=current_user,
    )
    if saved.created:
        response.status_code = status.HTTP_201_CREATED
    return saved.element


@router.delete("/{element_uuid}", status_code=status.HTTP_204_NO_CONTENT)
def delete_saved_element(
    project_uuid: UUID,
    element_uuid: UUID,
    service: SavedElementService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> None:
    service.delete_saved_element(project_uuid, element_uuid, user=current_user)
