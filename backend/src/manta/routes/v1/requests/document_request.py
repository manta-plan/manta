# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import json
from typing import Annotated, Any

from pydantic import AfterValidator

MAX_DOCUMENT_BYTES = 1024 * 1024


def _has_nul(value: Any) -> bool:
    """Whether a string or object key anywhere in `value` holds U+0000, which JSONB refuses."""
    if isinstance(value, str):
        return "\x00" in value
    if isinstance(value, dict):
        return any(_has_nul(key) or _has_nul(item) for key, item in value.items())
    if isinstance(value, list):
        return any(_has_nul(item) for item in value)
    return False


def _check_size(document: dict[str, Any]) -> dict[str, Any]:
    """Refuses a document with a U+0000 in it, or over `MAX_DOCUMENT_BYTES` as compact JSON."""
    if _has_nul(document):
        raise ValueError("content holds a U+0000 character, which cannot be stored")
    size = len(json.dumps(document, separators=(",", ":"), ensure_ascii=False).encode())
    if size > MAX_DOCUMENT_BYTES:
        raise ValueError(f"content is {size} bytes, over the limit of {MAX_DOCUMENT_BYTES}")
    return document


Document = Annotated[dict[str, Any], AfterValidator(_check_size)]
"""A JSON object of at most `MAX_DOCUMENT_BYTES` when serialised, without U+0000."""
