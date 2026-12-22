# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from collections.abc import Mapping, Sequence
from typing import ClassVar

from fastapi import HTTPException, status
from pydantic import BaseModel


class MantaError(HTTPException):
    """A refused request, returned with a `code`, a `message`, and optional `issues`.

    All three are under `detail` in the response (see `manta.error_handlers`), next to
    the keys of `extra`, such as those of a refusal that the backend passes on. Each
    `code` identifies one cause, written as `<kind>.<name>`, and stays the same when the
    message changes. Each subclass has one HTTP status.
    """

    status: ClassVar[int]

    def __init__(
        self,
        code: str,
        message: str,
        issues: Sequence[BaseModel] = (),
        extra: Mapping[str, object] | None = None,
    ) -> None:
        self.code = code
        self.message = message
        self.issues = list(issues)
        detail: dict[str, object] = {**(extra or {}), "code": code, "message": message}
        if self.issues:
            detail["issues"] = [issue.model_dump(mode="json") for issue in self.issues]
        super().__init__(self.status, detail)

    def __str__(self) -> str:
        return f"{self.status_code} {self.code}: {self.message}"


class NotFoundError(MantaError):
    """The request is for something that does not exist (404)."""

    status = status.HTTP_404_NOT_FOUND


class ConflictError(MantaError):
    """The request cannot be met in the current state of what it acts on (409)."""

    status = status.HTTP_409_CONFLICT


class InvalidRequestError(MantaError):
    """The values in the request do not fit what it asks for (422)."""

    status = status.HTTP_422_UNPROCESSABLE_CONTENT


class TooManyRequestsError(MantaError):
    """The user has gone beyond one of their limits (429)."""

    status = status.HTTP_429_TOO_MANY_REQUESTS


class NotSupportedError(MantaError):
    """The request needs something that Manta does not currently support (501)."""

    status = status.HTTP_501_NOT_IMPLEMENTED
