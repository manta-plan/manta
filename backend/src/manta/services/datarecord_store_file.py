# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from uuid import UUID

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict

STORE_FILE = "store.json"

ROOT_REFERENCE = "base"


class StoreReference(BaseModel):
    model_config = ConfigDict(extra="allow")

    revision: UUID
    label: str
    base: str | None = None
    description: str | None = None


class StoreFile(BaseModel):
    model_config = ConfigDict(extra="allow")

    label: str
    description: str | None = None
    references: dict[str, StoreReference]


def store_file_key(project_uuid: UUID, store: str) -> str:
    return f"{project_uuid}/{store}/{STORE_FILE}"


def store_not_found(project_uuid: UUID, store: str) -> HTTPException:
    return HTTPException(
        status_code=404,
        detail=f"Store {store!r} not found in project {project_uuid}, list its stores "
        f"at /v1/projects/{project_uuid}/datarecord-stores",
    )
