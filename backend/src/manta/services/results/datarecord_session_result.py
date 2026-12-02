# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from typing import Any, Self
from uuid import UUID

from pydantic import BaseModel

from manta.entities import DatarecordSessionRegistration


class QuackConnectionResult(BaseModel):
    uri: str
    token: str


class QuackUpstreamResult(BaseModel):
    upstream: str


class OpenDatarecordSessionResult(BaseModel):
    status: str
    generation: int
    quack: QuackConnectionResult
    skipped_registrations: list[str]


class DatarecordSessionRegistrationResult(BaseModel):
    name: str
    prefix: str
    kind: str
    store: str
    revision: UUID | None
    after: UUID | None
    before: UUID | None
    packs: list[str]
    manifest: dict[str, Any]
    views: dict[str, list[str]]

    @classmethod
    def from_session(cls, registration: DatarecordSessionRegistration, detail: dict) -> Self:
        """`detail` is the session's description of the registration."""
        is_diff = registration.kind == "diff"
        return cls(
            name=registration.name,
            prefix=detail["prefix"],
            kind=registration.kind,
            store=registration.store,
            revision=None if is_diff else registration.revision_uuid,
            after=registration.revision_uuid if is_diff else None,
            before=registration.before_revision_uuid,
            packs=registration.packs,
            manifest=detail["manifest"],
            views=detail["views"],
        )
