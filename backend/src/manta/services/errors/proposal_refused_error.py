# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from fastapi import HTTPException
from starlette.status import HTTP_422_UNPROCESSABLE_CONTENT


class ProposalRefusedError(HTTPException):
    """
    Represents a change that an AI may not propose as it stands.

    Resolves to a 422 error. Its detail holds no storage path or secret, so the AI may read
    it and correct the change.
    """

    def __init__(self, detail: str) -> None:
        super().__init__(HTTP_422_UNPROCESSABLE_CONTENT, detail)
