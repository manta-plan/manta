# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import asyncio

from fastapi import APIRouter, HTTPException
from sqlalchemy.exc import DBAPIError
from sqlalchemy.exc import TimeoutError as PoolTimeout

from manta.services.instance_service import check_database

router = APIRouter()
HEALTH_TIMEOUT_SECONDS = 3


@router.get("/health", responses={503: {"description": "Database unavailable"}})
async def get_health() -> dict[str, str]:
    try:
        async with asyncio.timeout(HEALTH_TIMEOUT_SECONDS):
            await asyncio.to_thread(check_database)
    except (DBAPIError, PoolTimeout, TimeoutError) as exc:
        raise HTTPException(status_code=503, detail="Database unavailable") from exc
    return {"status": "ok"}
