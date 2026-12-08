# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from uuid import UUID

from pydantic import BaseModel, ConfigDict

STORE_FILE = "store.json"

ROOT_REFERENCE = "base"


class StoreReference(BaseModel):
    model_config = ConfigDict(extra="allow")

    revision: UUID
    label: str
    base: str | None = None
    description: str | None = None
    kind: str | None = None
    run: UUID | None = None
    step: str | None = None


class StoreFile(BaseModel):
    model_config = ConfigDict(extra="allow")

    label: str
    description: str | None = None
    references: dict[str, StoreReference]


def store_file_key(project_uuid: UUID, store: str) -> str:
    return f"{project_uuid}/{store}/{STORE_FILE}"
