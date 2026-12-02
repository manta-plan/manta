# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from typing import Annotated, Literal
from uuid import UUID

from fastapi import Path
from pydantic import BaseModel, Field

RegistrationName = Annotated[str, Path(pattern=r"^[a-z0-9][a-z0-9_-]{0,62}$")]


class PutDatarecordSessionViewRequest(BaseModel):
    kind: Literal["view"]
    store: str
    revision: UUID
    packs: list[str] = []


class PutDatarecordSessionDiffRequest(BaseModel):
    kind: Literal["diff"]
    store: str
    after: UUID
    before: UUID


PutDatarecordSessionRegistrationRequest = Annotated[
    PutDatarecordSessionViewRequest | PutDatarecordSessionDiffRequest, Field(discriminator="kind")
]
