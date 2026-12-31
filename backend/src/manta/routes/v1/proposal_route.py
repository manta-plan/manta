# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from uuid import UUID

from fastapi import APIRouter, Depends, Security

from manta.services.auth_service import authenticated_user
from manta.services.proposal_service import ProposalService
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.proposal_result import ListProposalsResult, ProposalResult

router = APIRouter(prefix="/proposals", tags=["proposals"])

_NOT_FOUND = {
    404: {"description": "There is no such proposal, or AI changes are off on this instance."}
}
_NOT_PENDING = {409: {"description": "The proposal is already decided, or it has expired."}}


@router.get("", response_model=ListProposalsResult)
def list_proposals(
    service: ProposalService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> ListProposalsResult:
    return service.list_proposals(user=current_user)


@router.get("/{proposal_uuid}", response_model=ProposalResult, responses=_NOT_FOUND)
def get_proposal(
    proposal_uuid: UUID,
    service: ProposalService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> ProposalResult:
    return service.get_proposal(proposal_uuid, user=current_user)


@router.post(
    "/{proposal_uuid}/accept",
    response_model=ProposalResult,
    responses={**_NOT_FOUND, **_NOT_PENDING},
)
def accept_proposal(
    proposal_uuid: UUID,
    service: ProposalService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> ProposalResult:
    """Applies the change as if the user made it by hand. A change that Manta refuses is
    still a 200: its `status` is then `failed`, and `error` says why."""
    return service.accept_proposal(proposal_uuid, user=current_user)


@router.post(
    "/{proposal_uuid}/reject",
    response_model=ProposalResult,
    responses={**_NOT_FOUND, **_NOT_PENDING},
)
def reject_proposal(
    proposal_uuid: UUID,
    service: ProposalService = Depends(),
    current_user: AuthenticatedUserResult = Security(authenticated_user),
) -> ProposalResult:
    return service.reject_proposal(proposal_uuid, user=current_user)
