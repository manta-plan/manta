# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel


class SavedElementResult(BaseModel):
    uuid: UUID
    title: str
    content: dict[str, Any]
    created_at: datetime
    updated_at: datetime


class ListSavedElementsResult(BaseModel):
    items: list[SavedElementResult]
    total: int


class SaveSavedElementResult(BaseModel):
    """The saved element, and whether the save created it."""

    element: SavedElementResult
    created: bool
