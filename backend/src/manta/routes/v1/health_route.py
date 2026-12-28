# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from fastapi import APIRouter, HTTPException
from sqlalchemy.exc import DBAPIError

from manta.services.instance_service import check_database

router = APIRouter()


@router.get("/health", responses={503: {"description": "Database unavailable"}})
def get_health() -> dict[str, str]:
    try:
        check_database()
    except DBAPIError, TimeoutError:
        raise HTTPException(status_code=503, detail="Database unavailable") from None
    return {"status": "ok"}
