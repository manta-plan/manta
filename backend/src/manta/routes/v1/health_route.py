# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from fastapi import APIRouter, Depends, HTTPException

from manta.services.health_service import HealthService, get_health_service

router = APIRouter()


@router.get("/health", responses={503: {"description": "Database unavailable"}})
def get_health(service: HealthService = Depends(get_health_service)) -> dict[str, str]:
    if not service.database_ready():
        raise HTTPException(status_code=503, detail="Database unavailable")
    return {"status": "ok"}
