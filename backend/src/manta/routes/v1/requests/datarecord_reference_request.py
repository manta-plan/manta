# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import re
from typing import Annotated, Self
from uuid import UUID

from fastapi import Path
from pydantic import BaseModel, Field, model_validator

REFERENCE_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*(/[A-Za-z0-9][A-Za-z0-9._-]*)*$")

ReferenceName = Annotated[str, Field(pattern=REFERENCE_NAME.pattern)]

ReferencePath = Annotated[str, Path(pattern=REFERENCE_NAME.pattern)]


class CreateDatarecordReferenceRequest(BaseModel):
    """A new reference made from the reference `base`. `revision` is the revision the
    caller expects `base` to point to, and the new reference points to it."""

    name: ReferenceName
    base: str
    revision: UUID
    label: str = Field(min_length=1)
    description: str | None = None


class UpdateDatarecordReferenceRequest(BaseModel):
    """A partial update: only the fields sent change. Sending `"description": null` clears
    the description; `name` and `label` cannot be cleared. A new `name` also renames the
    `base` of every reference made from this one."""

    name: ReferenceName | None = None
    label: Annotated[str, Field(min_length=1)] | None = None
    description: str | None = None

    @model_validator(mode="after")
    def _check_fields(self) -> Self:
        if not self.model_fields_set:
            raise ValueError("at least one of name, label or description is required")
        if "name" in self.model_fields_set and self.name is None:
            raise ValueError("name cannot be null")
        if "label" in self.model_fields_set and self.label is None:
            raise ValueError("label cannot be null")
        return self
