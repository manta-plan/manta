# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from collections.abc import Callable, Coroutine
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response, Security, status
from fastapi.routing import APIRoute
from starlette.types import Message, Receive

from manta.routes.v1.datarecord_session_responses import COMMIT_RESPONSES
from manta.routes.v1.requests.datarecord_reference_request import (
    CreateDatarecordReferenceRequest,
    ReferencePath,
    UpdateDatarecordReferenceRequest,
)
from manta.routes.v1.requests.datarecord_revision_request import CommitDatarecordRevisionRequest
from manta.routes.v1.requests.datarecord_store_request import StoreName
from manta.services.auth_service import authenticated_user
from manta.services.datarecord_commit_service import DatarecordCommitService
from manta.services.datarecord_reference_service import DatarecordReferenceService
from manta.services.datarecord_store_service import DatarecordStoreService
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.datarecord_store_result import (
    CommitDatarecordRevisionResult,
    ListDatarecordRevisionsResult,
    ListDatarecordStoresResult,
    StoreReferenceResult,
)

MAX_COMMIT_BODY_BYTES = 10_000_000


class _BoundedBodyRoute(APIRoute):
    """A route that refuses a request body over MAX_COMMIT_BODY_BYTES with 413, by its
    Content-Length and again while reading it, so that a missing or lying header does
    not get past the limit."""

    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        handler = super().get_route_handler()

        async def bounded(request: Request) -> Response:
            declared = int(request.headers.get("content-length", 0))
            return await handler(Request(request.scope, _bounded(request.receive, declared)))

        return bounded


def _bounded(receive: Receive, declared: int) -> Receive:
    read = 0

    async def bounded() -> Message:
        nonlocal read
        message = await receive()
        read += len(message.get("body", b""))
        if max(declared, read) > MAX_COMMIT_BODY_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail=f"The request body exceeds {MAX_COMMIT_BODY_BYTES} bytes, split the "
                "changeset into several commits",
            )
        return message

    return bounded


router = APIRouter(prefix="/projects", tags=["datarecord-stores"])
commit_router = APIRouter(route_class=_BoundedBodyRoute)


@router.get("/{project_uuid}/datarecord-stores", response_model=ListDatarecordStoresResult)
def list_datarecord_stores(
    project_uuid: UUID,
    service: DatarecordStoreService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> ListDatarecordStoresResult:
    return service.list_stores(project_uuid, user=current_user)


@router.get(
    "/{project_uuid}/datarecord-stores/{store}/datarecord-revisions",
    response_model=ListDatarecordRevisionsResult,
)
def list_datarecord_revisions(
    project_uuid: UUID,
    store: StoreName,
    service: DatarecordStoreService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> ListDatarecordRevisionsResult:
    return service.list_revisions(project_uuid, store, user=current_user)


@commit_router.post(
    "/{project_uuid}/datarecord-stores/{store}/datarecord-revisions",
    response_model=CommitDatarecordRevisionResult,
    status_code=status.HTTP_201_CREATED,
    responses=COMMIT_RESPONSES,
)
def commit_datarecord_revision(
    project_uuid: UUID,
    store: StoreName,
    request: CommitDatarecordRevisionRequest,
    service: DatarecordCommitService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> CommitDatarecordRevisionResult:
    return service.commit(project_uuid, store, request, user=current_user)


router.include_router(commit_router)


@router.post(
    "/{project_uuid}/datarecord-stores/{store}/datarecord-references",
    response_model=StoreReferenceResult,
    status_code=status.HTTP_201_CREATED,
)
def create_datarecord_reference(
    project_uuid: UUID,
    store: StoreName,
    request: CreateDatarecordReferenceRequest,
    service: DatarecordReferenceService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> StoreReferenceResult:
    return service.create_reference(project_uuid, store, request, user=current_user)


@router.patch(
    "/{project_uuid}/datarecord-stores/{store}/datarecord-references/{name:path}",
    response_model=StoreReferenceResult,
)
def update_datarecord_reference(
    project_uuid: UUID,
    store: StoreName,
    name: ReferencePath,
    request: UpdateDatarecordReferenceRequest,
    service: DatarecordReferenceService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> StoreReferenceResult:
    return service.update_reference(project_uuid, store, name, request, user=current_user)


@router.delete(
    "/{project_uuid}/datarecord-stores/{store}/datarecord-references/{name:path}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_datarecord_reference(
    project_uuid: UUID,
    store: StoreName,
    name: ReferencePath,
    service: DatarecordReferenceService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> None:
    service.delete_reference(project_uuid, store, name, user=current_user)
