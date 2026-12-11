# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Response, Security, status

from manta.routes.v1.datarecord_session_responses import (
    DELETE_REGISTRATION_RESPONSES,
    REGISTRATION_RESPONSES,
    SESSION_RESPONSES,
)
from manta.routes.v1.requests.datarecord_session_request import (
    PutDatarecordSessionRegistrationRequest,
    RegistrationName,
)
from manta.services.auth_service import authenticated_user, oauth2_scheme
from manta.services.datarecord_session_service import DatarecordSessionService
from manta.services.quack_auth_service import QuackAuthService
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.datarecord_session_result import (
    DatarecordSessionRegistrationResult,
    OpenDatarecordSessionResult,
)

router = APIRouter(
    prefix="/projects/{project_uuid}/datarecord-session", tags=["datarecord-session"]
)
quack_auth_router = APIRouter(prefix="/datarecord-session", tags=["datarecord-session"])


@router.post(
    "",
    response_model=OpenDatarecordSessionResult,
    responses={
        status.HTTP_207_MULTI_STATUS: {
            "model": OpenDatarecordSessionResult,
            "description": "The session is open, but the replay skipped the registrations "
            "in `skipped_registrations`",
        },
        **SESSION_RESPONSES,
    },
)
def open_datarecord_session(
    project_uuid: UUID,
    response: Response,
    service: DatarecordSessionService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> OpenDatarecordSessionResult:
    result = service.open(project_uuid, user=current_user)
    if result.skipped_registrations:
        response.status_code = status.HTTP_207_MULTI_STATUS
    return result


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
def suspend_datarecord_session(
    project_uuid: UUID,
    service: DatarecordSessionService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> None:
    service.suspend(project_uuid, user=current_user)


@router.get(
    "/registrations/{name}",
    response_model=DatarecordSessionRegistrationResult,
    responses=REGISTRATION_RESPONSES,
)
def get_datarecord_session_registration(
    project_uuid: UUID,
    name: RegistrationName,
    service: DatarecordSessionService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> DatarecordSessionRegistrationResult:
    return service.get_registration(project_uuid, user=current_user, name=name)


@router.put(
    "/registrations/{name}",
    response_model=DatarecordSessionRegistrationResult,
    responses=REGISTRATION_RESPONSES,
)
def put_datarecord_session_registration(
    project_uuid: UUID,
    name: RegistrationName,
    request: PutDatarecordSessionRegistrationRequest,
    service: DatarecordSessionService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> DatarecordSessionRegistrationResult:
    return service.put_registration(project_uuid, user=current_user, name=name, request=request)


@router.delete(
    "/registrations/{name}",
    status_code=status.HTTP_204_NO_CONTENT,
    responses=DELETE_REGISTRATION_RESPONSES,
)
def delete_datarecord_session_registration(
    project_uuid: UUID,
    name: RegistrationName,
    service: DatarecordSessionService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> None:
    service.delete_registration(project_uuid, user=current_user, name=name)


@quack_auth_router.get(
    "/quack-auth",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    responses={
        status.HTTP_204_NO_CONTENT: {
            "headers": {"X-Session-Upstream": {"schema": {"type": "string"}}}
        },
        status.HTTP_409_CONFLICT: {
            "description": "The project has no active session: open it with POST first"
        },
    },
)
def check_datarecord_session_quack_auth(
    x_manta_project: Annotated[UUID, Header()],
    service: QuackAuthService = Depends(),
    token: str = Security(oauth2_scheme),
) -> Response:
    upstream = service.upstream(x_manta_project, token)
    return Response(
        status_code=status.HTTP_204_NO_CONTENT, headers={"X-Session-Upstream": upstream}
    )
