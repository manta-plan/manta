# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import json
from typing import Annotated, Any

from pydantic import AfterValidator

MAX_DOCUMENT_BYTES = 1024 * 1024


def _check_size(document: dict[str, Any]) -> dict[str, Any]:
    """Refuses a document whose compact JSON is over `MAX_DOCUMENT_BYTES`."""
    size = len(json.dumps(document, separators=(",", ":"), ensure_ascii=False).encode())
    if size > MAX_DOCUMENT_BYTES:
        raise ValueError(f"content is {size} bytes, over the limit of {MAX_DOCUMENT_BYTES}")
    return document


Document = Annotated[dict[str, Any], AfterValidator(_check_size)]
"""A JSON object of at most `MAX_DOCUMENT_BYTES` when serialised."""
