# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from collections.abc import Iterator
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Response, Security, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from manta.routes.v1.datarecord_session_responses import (
    DELETE_REGISTRATION_RESPONSES,
    NO_SESSION_RESPONSE,
    OPEN_RESPONSES,
    PUT_REGISTRATION_RESPONSES,
    REGISTRATION_RESPONSES,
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
    DatarecordSessionRegistrationLine,
    DatarecordSessionRegistrationResult,
    OpenDatarecordSessionLine,
    encode_ndjson_line,
)

router = APIRouter(
    prefix="/projects/{project_uuid}/datarecord-session", tags=["datarecord-session"]
)
quack_auth_router = APIRouter(prefix="/datarecord-session", tags=["datarecord-session"])


class NdjsonResponse(StreamingResponse):
    """The lines of a stream, each sent as it arrives, as one JSON object per line."""

    media_type = "application/x-ndjson"

    def __init__(self, lines: Iterator[BaseModel]) -> None:
        super().__init__(encode_ndjson_line(line) for line in lines)


@router.post(
    "",
    status_code=status.HTTP_200_OK,
    response_class=NdjsonResponse,
    response_model=OpenDatarecordSessionLine,
    responses=OPEN_RESPONSES,
)
def open_datarecord_session(
    project_uuid: UUID,
    service: DatarecordSessionService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> NdjsonResponse:
    return NdjsonResponse(service.open(project_uuid, user=current_user))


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
    status_code=status.HTTP_200_OK,
    response_class=NdjsonResponse,
    response_model=DatarecordSessionRegistrationLine,
    responses=PUT_REGISTRATION_RESPONSES,
)
def put_datarecord_session_registration(
    project_uuid: UUID,
    name: RegistrationName,
    request: PutDatarecordSessionRegistrationRequest,
    service: DatarecordSessionService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> NdjsonResponse:
    return NdjsonResponse(
        service.put_registration(project_uuid, user=current_user, name=name, request=request)
    )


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
        status.HTTP_409_CONFLICT: NO_SESSION_RESPONSE,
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
