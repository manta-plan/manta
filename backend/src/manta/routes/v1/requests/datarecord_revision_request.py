# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field, JsonValue

from manta.routes.v1.requests.datarecord_reference_request import ReferenceName


class DatarecordChangeset(BaseModel):
    """The ordered operations of a commit, in the datarecord session's format 1. The
    session checks each operation against the schema of the parent revision."""

    format: Literal[1]
    operations: Annotated[list[dict[str, JsonValue]], Field(min_length=1)]


class CommitDatarecordRevisionRequest(BaseModel):
    """A new revision made by applying `changeset` to `expected_revision`, the revision
    the caller expects `reference` to point to; the reference then points to the new one."""

    reference: ReferenceName
    expected_revision: UUID
    changeset: DatarecordChangeset
