# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import asyncio

from fastapi import APIRouter, HTTPException, Request
from sqlalchemy.exc import DBAPIError
from sqlalchemy.exc import TimeoutError as PoolTimeout

from manta.services.instance_service import check_database

router = APIRouter()
HEALTH_TIMEOUT_SECONDS = 3


async def _database_available() -> bool:
    try:
        await asyncio.to_thread(check_database)
    except DBAPIError, PoolTimeout, TimeoutError:
        return False
    return True


@router.get("/health", responses={503: {"description": "Database unavailable"}})
async def get_health(request: Request) -> dict[str, str]:
    state = request.app.state
    check = getattr(state, "database_health_check", None)
    if check is None or check.done():
        check = asyncio.create_task(_database_available())
        state.database_health_check = check

    done, _ = await asyncio.wait({check}, timeout=HEALTH_TIMEOUT_SECONDS)
    if not done or not check.result():
        raise HTTPException(status_code=503, detail="Database unavailable")
    return {"status": "ok"}
