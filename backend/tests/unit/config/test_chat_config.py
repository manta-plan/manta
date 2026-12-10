# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import pytest

from manta.config.chat_config import chat_auth_headers


def test_chat_auth_headers_sends_nothing_without_a_key(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given
    monkeypatch.setenv("CHAT_AUTH_HEADER", "x-goog-api-key")

    # When
    headers = chat_auth_headers(None)

    # Then
    assert headers == {}, "no key means no auth header, whatever header is configured"


def test_chat_auth_headers_sends_a_bearer_token_in_authorization(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    monkeypatch.setenv("CHAT_AUTH_HEADER", "Authorization")

    # When
    headers = chat_auth_headers("fake-key")

    # Then
    assert headers == {"Authorization": "Bearer fake-key"}


def test_chat_auth_headers_sends_the_bare_key_in_another_header(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    monkeypatch.setenv("CHAT_AUTH_HEADER", "x-goog-api-key")

    # When
    headers = chat_auth_headers("fake-key")

    # Then
    assert headers == {"x-goog-api-key": "fake-key"}, "only Authorization takes a Bearer prefix"
