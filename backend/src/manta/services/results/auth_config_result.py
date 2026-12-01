# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from pydantic import BaseModel


class AuthConfigResult(BaseModel):
    guest_login_enabled: bool
