# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Security, status

from manta.routes.v1.requests.datarecord_store_request import StoreName
from manta.routes.v1.requests.list_runs_request import ListRunsRequest
from manta.routes.v1.requests.run_request import (
    CreateRunRequest,
    GetRunLogsRequest,
    UpdateRunRequest,
)
from manta.services.auth_service import authenticated_user
from manta.services.datarecord_store_file_service import DatarecordStoreFileService
from manta.services.datarecord_store_service import DatarecordStoreService
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.run_result import (
    CreateRunResult,
    GetResultSelectionResult,
    GetRunLogsResult,
    GetRunResult,
    GetRunStepsResult,
    GetRunSummaryResult,
    ListRunsResult,
    PublishRunResultsResult,
    RenameRunResult,
)
from manta.services.run_service import RunService

router = APIRouter(prefix="/runs", tags=["runs"])
project_runs_router = APIRouter(prefix="/projects", tags=["runs"])


@router.post("", response_model=CreateRunResult, status_code=status.HTTP_201_CREATED)
def create_run(
    request: CreateRunRequest,
    user: AuthenticatedUserResult = Security(authenticated_user),
    service: RunService = Depends(),
    stores: DatarecordStoreService = Depends(),
) -> CreateRunResult:
    return service.create_run(
        project_uuid=request.project_uuid,
        playbook=request.playbook.id,
        inputs=request.playbook.inputs,
        settings=request.playbook.settings,
        store_url=request.data_record.store_url,
        revision_uuid=request.data_record.revision_uuid,
        user=user,
        scenario=request.data_record.scenario,
        stores=stores,
    )


@router.get("", response_model=ListRunsResult)
def list_runs(
    request: Annotated[ListRunsRequest, Query()],
    user: AuthenticatedUserResult = Security(authenticated_user),
    service: RunService = Depends(),
    stores: DatarecordStoreService = Depends(),
) -> ListRunsResult:
    return service.list_runs(
        project_uuid=request.project_uuid,
        limit=request.limit,
        offset=request.offset,
        status_filters=request.statuses,
        search=request.search,
        user=user,
        scenario=request.scenario,
        stores=stores,
    )


@router.get("/summary", response_model=GetRunSummaryResult)
def get_run_summary(
    project_uuid: UUID,
    user: AuthenticatedUserResult = Security(authenticated_user),
    service: RunService = Depends(),
) -> GetRunSummaryResult:
    return service.get_run_summary(project_uuid, user=user)


@router.get("/{run_uuid}", response_model=GetRunResult)
def get_run(
    run_uuid: UUID,
    user: AuthenticatedUserResult = Security(authenticated_user),
    service: RunService = Depends(),
    stores: DatarecordStoreService = Depends(),
) -> GetRunResult:
    return service.get_run(run_uuid, user=user, stores=stores)


@router.patch("/{run_uuid}", response_model=RenameRunResult)
def update_run(
    run_uuid: UUID,
    request: UpdateRunRequest,
    user: AuthenticatedUserResult = Security(authenticated_user),
    service: RunService = Depends(),
) -> RenameRunResult:
    return service.rename_run(run_uuid, name=request.name, user=user)


@router.post("/{run_uuid}/cancel", response_model=GetRunResult)
def cancel_run(
    run_uuid: UUID,
    user: AuthenticatedUserResult = Security(authenticated_user),
    service: RunService = Depends(),
) -> GetRunResult:
    return service.cancel_run(run_uuid, user=user)


@router.get("/{run_uuid}/steps", response_model=GetRunStepsResult)
def get_run_steps(
    run_uuid: UUID,
    user: AuthenticatedUserResult = Security(authenticated_user),
    service: RunService = Depends(),
) -> GetRunStepsResult:
    return service.get_run_steps(run_uuid, user=user)


@router.get("/{run_uuid}/logs", response_model=GetRunLogsResult)
def get_run_logs(
    run_uuid: UUID,
    request: Annotated[GetRunLogsRequest, Query()],
    user: AuthenticatedUserResult = Security(authenticated_user),
    service: RunService = Depends(),
) -> GetRunLogsResult:
    return service.get_run_logs(run_uuid, user=user, step=request.step, offset=request.offset)


@project_runs_router.get(
    "/{project_uuid}/datarecord-stores/{store}/datarecord-revisions/{revision_uuid}/selection",
    response_model=GetResultSelectionResult,
)
def get_result_selection(
    project_uuid: UUID,
    store: StoreName,
    revision_uuid: UUID,
    user: AuthenticatedUserResult = Security(authenticated_user),
    service: RunService = Depends(),
    stores: DatarecordStoreService = Depends(),
) -> GetResultSelectionResult:
    return service.get_result_selection(project_uuid, store, revision_uuid, user, stores)


@project_runs_router.post(
    "/{project_uuid}/runs/{run_uuid}/results", response_model=PublishRunResultsResult
)
def publish_run_results(
    project_uuid: UUID,
    run_uuid: UUID,
    user: AuthenticatedUserResult = Security(authenticated_user),
    service: RunService = Depends(),
    store_files: DatarecordStoreFileService = Depends(),
    stores: DatarecordStoreService = Depends(),
) -> PublishRunResultsResult:
    return service.publish_results(
        project_uuid, run_uuid, user=user, store_files=store_files, stores=stores
    )
