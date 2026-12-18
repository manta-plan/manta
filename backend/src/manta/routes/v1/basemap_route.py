# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from fastapi import APIRouter, Security

from manta.config.basemap_config import carto_api_key, esri_api_key
from manta.services.auth_service import authenticated_user
from manta.services.results.basemap_config_result import BasemapConfigResult

router = APIRouter(prefix="/basemaps", tags=["basemaps"])


@router.get(
    "/config",
    response_model=BasemapConfigResult,
    dependencies=[Security(authenticated_user)],
)
def basemap_config() -> BasemapConfigResult:
    # Read at runtime, so one frontend image serves instances with and without keys.
    return BasemapConfigResult(carto_api_key=carto_api_key(), esri_api_key=esri_api_key())
