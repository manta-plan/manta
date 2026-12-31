# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from typing import Annotated

from pydantic import BaseModel, StringConstraints


class CreatePersonalTokenRequest(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    can_propose: bool = False
    """Whether an assistant with this token may propose changes for the user to accept. Refused
    while AI changes are off on this instance."""
