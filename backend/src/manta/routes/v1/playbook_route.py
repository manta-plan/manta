# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from fastapi import APIRouter, Depends, Security

from manta.routes.v1.requests.playbook_request import ValidatePlaybookConfigRequest
from manta.services.auth_service import authenticated_user
from manta.services.playbook_service import PlaybookService
from manta.services.results.error_result import NOT_SUPPORTED_RESPONSE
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
    responses=NOT_SUPPORTED_RESPONSE,
    dependencies=[Security(authenticated_user)],
)
def get_playbook(playbook_id: str, service: PlaybookService = Depends()) -> GetPlaybookResult:
    return service.get_playbook(playbook_id)


@router.post(
    "/{playbook_id}/validate",
    response_model=ValidatePlaybookConfigResult,
    responses=NOT_SUPPORTED_RESPONSE,
    dependencies=[Security(authenticated_user)],
)
def validate_playbook_config(
    playbook_id: str,
    request: ValidatePlaybookConfigRequest,
    service: PlaybookService = Depends(),
) -> ValidatePlaybookConfigResult:
    # Issues are the expected answer here, since an editor calls this as the user
    # edits: inputs and settings with issues are a 200 listing them, not an error status.
    return service.validate_playbook_config(
        playbook_id, inputs=request.inputs, settings=request.settings
    )
