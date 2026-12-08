# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from datetime import datetime
from typing import Any
from uuid import UUID

from pydantic import BaseModel


class SavedWidgetResult(BaseModel):
    uuid: UUID
    title: str
    content: dict[str, Any]
    created_at: datetime
    updated_at: datetime


class ListSavedWidgetsResult(BaseModel):
    items: list[SavedWidgetResult]
    total: int


class SaveSavedWidgetResult(BaseModel):
    """The saved widget, and whether the save created it."""

    widget: SavedWidgetResult
    created: bool
