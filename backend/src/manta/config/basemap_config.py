# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import os

from dotenv import load_dotenv


def carto_api_key() -> str | None:
    """The CARTO Basemaps key the map's vector basemaps send with every request. CARTO
    restricts it to our domains by referrer, so it is public. Unset means the anonymous
    basemaps, e.g. in local development."""
    load_dotenv()
    return os.environ.get("CARTO_API_KEY") or None


def esri_api_key() -> str | None:
    """The ArcGIS key for Esri's World Imagery, the satellite basemap. Esri restricts it
    to our domains by referrer, so it is public. Unset means the anonymous endpoint, e.g.
    in local development. The key expires a year after it is made."""
    load_dotenv()
    return os.environ.get("ESRI_API_KEY") or None
