# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from uuid import UUID

from fastapi import HTTPException
from starlette.status import HTTP_404_NOT_FOUND


class StoreNotFoundError(HTTPException):
    """
    Represents a request for a datarecord store that the project does not hold.

    Resolves to a 404 error that points to the project's list of stores.
    """

    def __init__(self, project_uuid: UUID, store: str) -> None:
        super().__init__(
            HTTP_404_NOT_FOUND,
            f"Store {store!r} not found in project {project_uuid}, list its stores "
            f"at /v1/projects/{project_uuid}/datarecord-stores",
        )
