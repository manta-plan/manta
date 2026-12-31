# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel

from manta.entities.proposal import ProposalKind, ProposalSource, ProposalStatus


class StartRunChangeResult(BaseModel):
    playbook_id: str
    playbook_name: str
    store: str
    """The name of the data record the run starts from."""

    scenario: str | None
    revision_uuid: UUID
    """The revision the scenario had when the run was proposed. A scenario that has moved
    on since makes the proposal fail."""

    inputs: dict[str, Any]
    settings: dict[str, dict[str, Any]]
    """The settings the run sets, by step path (see PlaybookRequest.settings)."""


class DashboardElementChangeResult(BaseModel):
    id: str
    title: str


class DashboardTabChangeResult(BaseModel):
    label: str
    elements: list[DashboardElementChangeResult]


class CreateDashboardChangeResult(BaseModel):
    name: str
    result: str
    """The run it shows: `latest:<scenario>` for the newest one of a scenario, or a run's
    uuid."""

    tabs: list[DashboardTabChangeResult]


class ProposalResult(BaseModel):
    """A change that an AI proposed. All text in it can come from the AI."""

    uuid: UUID
    kind: ProposalKind
    source: ProposalSource
    source_name: str | None
    """The name of the personal token an outside assistant showed. None for Rai."""

    project_uuid: UUID
    project_name: str
    status: ProposalStatus
    error: str | None
    """Why a `failed` proposal failed."""

    result_uuid: UUID | None
    """The run or the dashboard an `accepted` proposal made."""

    created_at: datetime
    expires_at: datetime
    decided_at: datetime | None
    change: StartRunChangeResult | CreateDashboardChangeResult
    """What accepting it does, by `kind`."""


class ListProposalsResult(BaseModel):
    enabled: bool
    """Whether an AI may propose changes on this instance."""

    items: list[ProposalResult]
    """The pending proposals, then the last decided or expired ones, each newest first."""
