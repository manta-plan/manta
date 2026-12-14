# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from pydantic import BaseModel, Field

from manta.routes.v1.requests.document_request import Document


class SaveSavedElementRequest(BaseModel):
    title: str = Field(min_length=1, max_length=256)
    content: Document
