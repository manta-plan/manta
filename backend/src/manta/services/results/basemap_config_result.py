# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from pydantic import BaseModel


class BasemapConfigResult(BaseModel):
    carto_api_key: str | None
    esri_api_key: str | None
