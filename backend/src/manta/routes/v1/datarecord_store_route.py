# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from uuid import UUID

from fastapi import APIRouter, Depends, Security, status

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

router = APIRouter(prefix="/projects", tags=["datarecord-stores"])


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


@router.post(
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
