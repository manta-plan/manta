# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from pydantic import ValidationError
from starlette.status import HTTP_502_BAD_GATEWAY

from manta.services.errors.backend_error import BackendError


class UnreadableSessionAnswerError(BackendError):
    """
    Represents a success answer of a datarecord session that the backend cannot parse.

    Resolves to a 502 error.
    """

    def __init__(self, error: ValidationError) -> None:
        super().__init__(
            HTTP_502_BAD_GATEWAY,
            f"The datarecord session answered a manifest the backend cannot read: {error}",
        )
