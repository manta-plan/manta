# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from collections.abc import Iterator

import google.auth
import pytest
from google.auth.exceptions import DefaultCredentialsError

from manta.config.chat_config import (
    ChatCredentialsError,
    chat_auth_headers,
    get_gcp_access_token,
)


@pytest.fixture(autouse=True)
def fresh_auth(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """Every test starts with no kept token."""
    get_gcp_access_token.cache_clear()
    yield
    get_gcp_access_token.cache_clear()


def test_chat_auth_headers_raises_without_credentials(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given
    def no_credentials(scopes: list[str]) -> None:
        raise DefaultCredentialsError("no credentials found")

    monkeypatch.setattr(google.auth, "default", no_credentials)

    # When / Then
    with pytest.raises(ChatCredentialsError, match="no credentials found"):
        chat_auth_headers()
