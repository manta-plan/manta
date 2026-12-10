# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from typing import Any, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from manta.services.results.datarecord_store_result import ManifestSummary


class QuackConnectionResult(BaseModel):
    uri: str
    token: str


class QuackUpstreamResult(BaseModel):
    upstream: str


class OpenDatarecordSessionResult(BaseModel):
    status: str
    generation: int
    quack: QuackConnectionResult


class DatarecordSessionRegistrationResult(BaseModel):
    name: str
    prefix: str
    kind: str
    store: str
    revision: UUID | None = None
    after: UUID | None = None
    before: UUID | None = None
    packs: list[str] = []
    manifest: dict[str, Any]
    views: dict[str, list[str]]

    @classmethod
    def from_session(cls, detail: Any) -> Self:
        """`detail` is the session's description of the registration."""
        return cls.model_validate(detail)


class DatarecordSessionApiResult(BaseModel):
    """The API of a running session, read while its row was locked. A call to it holds no
    lock, so another request may stop the session meanwhile, and the call then fails as a
    transport error."""

    model_config = ConfigDict(frozen=True)

    session: UUID
    project: UUID
    url: str
    secret: str = Field(repr=False)


class CommitDatarecordSessionResult(BaseModel):
    """The session's answer to a commit: the manifest of the revision it committed."""

    manifest: ManifestSummary
