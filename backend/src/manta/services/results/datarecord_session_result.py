# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from typing import Annotated, Any, Literal, Self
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


class DatarecordSessionStepLine(BaseModel):
    """A line of an NDJSON stream that says a step starts. A step that counts also has `done`
    of `total` units, and sends a line again after each unit."""

    type: Literal["step"] = "step"
    step: str
    done: int | None = None
    total: int | None = None


class DatarecordSessionErrorLine(BaseModel):
    """The last line of a stream that failed after its first line: `step` is the step it
    stopped in."""

    type: Literal["error"] = "error"
    step: str
    detail: str


class OpenDatarecordSessionResultLine(BaseModel):
    """The last line of the stream of a session start that succeeded."""

    type: Literal["result"] = "result"
    result: OpenDatarecordSessionResult


class DatarecordSessionRegistrationResultLine(BaseModel):
    """The last line of the stream of a registration that succeeded."""

    type: Literal["result"] = "result"
    result: DatarecordSessionRegistrationResult


type OpenDatarecordSessionLine = Annotated[
    DatarecordSessionStepLine | OpenDatarecordSessionResultLine | DatarecordSessionErrorLine,
    Field(discriminator="type"),
]
type DatarecordSessionRegistrationLine = Annotated[
    DatarecordSessionStepLine
    | DatarecordSessionRegistrationResultLine
    | DatarecordSessionErrorLine,
    Field(discriminator="type"),
]


def encode_ndjson_line(line: BaseModel) -> bytes:
    """`line` as one compact JSON object and a newline. A step line leaves out the `done` and
    `total` it does not count with."""
    return (
        line.model_dump_json(exclude_none=isinstance(line, DatarecordSessionStepLine)).encode()
        + b"\n"
    )
