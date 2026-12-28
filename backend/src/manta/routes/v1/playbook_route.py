# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from fastapi import APIRouter, Depends, Security

from manta.routes.v1.requests.playbook_request import ValidatePlaybookConfigRequest
from manta.services.auth_service import authenticated_user
from manta.services.datarecord_store_service import DatarecordStoreService
from manta.services.playbook_service import PlaybookService
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.playbook_result import (
    GetPlaybookResult,
    ListPlaybooksResult,
    ValidatePlaybookConfigResult,
)

router = APIRouter(prefix="/playbooks", tags=["playbooks"])


@router.get("", response_model=ListPlaybooksResult, dependencies=[Security(authenticated_user)])
def list_playbooks(service: PlaybookService = Depends()) -> ListPlaybooksResult:
    return service.list_playbooks()


@router.get(
    "/{playbook_id}",
    response_model=GetPlaybookResult,
    dependencies=[Security(authenticated_user)],
)
def get_playbook(playbook_id: str, service: PlaybookService = Depends()) -> GetPlaybookResult:
    return service.get_playbook(playbook_id)


@router.post("/{playbook_id}/validate", response_model=ValidatePlaybookConfigResult)
def validate_playbook_config(
    playbook_id: str,
    request: ValidatePlaybookConfigRequest,
    user: AuthenticatedUserResult = Security(authenticated_user),
    service: PlaybookService = Depends(),
    stores: DatarecordStoreService = Depends(),
) -> ValidatePlaybookConfigResult:
    # Issues are the expected answer here, since an editor calls this as the user
    # edits: inputs and settings with issues are a 200 listing them, not an error status.
    record = stores.record_contents(
        request.project_uuid,
        request.data_record.store_url,
        request.data_record.revision_uuid,
        service.coordinate_dims(playbook_id),
        user,
    )
    return service.validate_playbook_config(
        playbook_id, inputs=request.inputs, settings=request.settings, record=record
    )
