# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel


class DashboardResult(BaseModel):
    uuid: UUID
    name: str
    content: dict[str, Any]
    version: int
    created_at: datetime
    updated_at: datetime


class ListDashboardsResult(BaseModel):
    items: list[DashboardResult]
    total: int


class SaveDashboardResult(BaseModel):
    """The saved dashboard, and whether the save created it."""

    dashboard: DashboardResult
    created: bool
