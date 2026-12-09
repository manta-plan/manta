# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Security, status
from fastapi.responses import StreamingResponse

from manta.routes.v1.requests.list_runs_request import ListRunsRequest
from manta.routes.v1.requests.run_request import (
    CreateDebugFilesLinkRequest,
    CreateRunRequest,
    GetRunLogsRequest,
)
from manta.services.auth_service import authenticated_user
from manta.services.datarecord_store_file_service import DatarecordStoreFileService
from manta.services.datarecord_store_service import DatarecordStoreService
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.run_result import (
    CreateRunResult,
    DebugFilesLinkResult,
    GetRunDebugFilesResult,
    GetRunLogsResult,
    GetRunResult,
    GetRunStepsResult,
    GetRunSummaryResult,
    ListRunsResult,
    PublishRunResultsResult,
)
from manta.services.run_service import RunService

router = APIRouter(prefix="/runs", tags=["runs"])
project_runs_router = APIRouter(prefix="/projects", tags=["runs"])
debug_download_router = APIRouter(prefix="/debug-downloads", tags=["runs"])


@router.post("", response_model=CreateRunResult, status_code=status.HTTP_201_CREATED)
def create_run(
    request: CreateRunRequest,
    user: AuthenticatedUserResult = Security(authenticated_user),
    service: RunService = Depends(),
) -> CreateRunResult:
    return service.create_run(
        project_uuid=request.project_uuid,
        playbook=request.playbook.name,
        inputs=request.playbook.inputs,
        settings=request.playbook.settings,
        store_url=request.data_record.store_url,
        revision_uuid=request.data_record.revision_uuid,
        user=user,
        debug=request.debug,
    )


@router.get("", response_model=ListRunsResult)
def list_runs(
    request: Annotated[ListRunsRequest, Query()],
    user: AuthenticatedUserResult = Security(authenticated_user),
    service: RunService = Depends(),
) -> ListRunsResult:
    return service.list_runs(
        project_uuid=request.project_uuid,
        limit=request.limit,
        offset=request.offset,
        status_filters=request.statuses,
        user=user,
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
) -> GetRunResult:
    return service.get_run(run_uuid, user=user)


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


@router.get("/{run_uuid}/steps/{step}/debug-files", response_model=GetRunDebugFilesResult)
def get_run_debug_files(
    run_uuid: UUID,
    step: str,
    user: AuthenticatedUserResult = Security(authenticated_user),
    service: RunService = Depends(),
) -> GetRunDebugFilesResult:
    return service.get_run_debug_files(run_uuid, step, user=user)


@router.post("/{run_uuid}/steps/{step}/debug-files/link", response_model=DebugFilesLinkResult)
def create_debug_files_link(
    run_uuid: UUID,
    step: str,
    request: CreateDebugFilesLinkRequest,
    http_request: Request,
    user: AuthenticatedUserResult = Security(authenticated_user),
    service: RunService = Depends(),
) -> DebugFilesLinkResult:
    token = service.create_debug_files_link(run_uuid, step, request.name, user=user)
    return DebugFilesLinkResult(
        url=str(http_request.app.url_path_for("download_debug_files", token=token))
    )


@debug_download_router.get(
    "/{token}",
    response_class=StreamingResponse,
    responses={
        200: {"content": {"application/gzip": {}, "application/zip": {}}},
        403: {"description": "The link is not signed by this backend"},
        410: {"description": "The link expired: request a new one"},
    },
)
def download_debug_files(token: str, service: RunService = Depends()) -> StreamingResponse:
    download = service.download_debug_files(token)
    headers = {"Content-Disposition": f'attachment; filename="{download.filename}"'}
    if download.size is not None:
        headers["Content-Length"] = str(download.size)
    return StreamingResponse(download.content, media_type=download.media_type, headers=headers)
