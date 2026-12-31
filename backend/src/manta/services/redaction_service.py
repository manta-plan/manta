# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import re

from fastapi import Depends

from manta.config.s3_config import s3_bucket_name

_REDACTED = "[redacted]"
_STORAGE_PATH = "[storage path]"
_SENSITIVE_NAME = (
    r"[\w-]*(?:password|passwd|secret[_-]?key|private[_-]?key|access[_-]?key|api[_-]?key"
    r"|secret|token|credentials?)(?:[_-]id)?"
)
# Applied in order to every string.
_REDACTIONS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\bs3a?://[^\s\"'<>)\]]+", re.IGNORECASE), _STORAGE_PATH),
    # `scheme://user:password@host`
    (re.compile(r"\b([a-z][a-z0-9+.-]*://)[^/\s:@]+:[^/\s@]+@", re.IGNORECASE), rf"\1{_REDACTED}@"),
    (re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b"), _REDACTED),
    # A JSON web token: three base64url parts, the first starting with `{"`.
    (re.compile(r"\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}"), _REDACTED),
    # A personal token of Manta's own (see personal_token_service.py).
    (re.compile(r"\bmanta_pat_[\w-]+"), _REDACTED),
    (re.compile(r"\b(bearer|basic)\s+[\w.~+/=-]{8,}", re.IGNORECASE), rf"\1 {_REDACTED}"),
    # `password=...`, `"api_key": "..."`, `S3_SECRET_KEY: ...`
    (
        re.compile(rf"\b({_SENSITIVE_NAME})([\"']?\s*[=:]\s*[\"']?)([^\s\"',;&]+)", re.IGNORECASE),
        rf"\1\2{_REDACTED}",
    ),
)


class RedactionService:
    """Takes storage paths and secrets out of what an AI or a user is shown."""

    def __init__(self, bucket: str = Depends(s3_bucket_name)) -> None:
        # An object's HTTP address on the object store, which names the bucket first.
        self._redactions = (
            *_REDACTIONS,
            (
                re.compile(rf"https?://[^\s/\"']+/{re.escape(bucket)}/[^\s\"'<>)\]]*"),
                _STORAGE_PATH,
            ),
        )

    def redact(self, value: object) -> object:
        """A copy of a JSON value with every string in it redacted."""
        if isinstance(value, str):
            for pattern, replacement in self._redactions:
                value = pattern.sub(replacement, value)
            return value
        if isinstance(value, dict):
            return {key: self.redact(item) for key, item in value.items()}
        if isinstance(value, list):
            return [self.redact(item) for item in value]
        return value
