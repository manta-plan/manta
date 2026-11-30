# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from typing import Annotated

from fastapi import Path

from manta.services.datarecord_store_service import STORE_NAME

StoreName = Annotated[str, Path(pattern=STORE_NAME.pattern)]
