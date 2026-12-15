# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import re
from collections.abc import Iterator
from pathlib import Path

import google.auth
import pytest
from google.auth.exceptions import DefaultCredentialsError, RefreshError

from manta.config.chat_config import (
    ChatCredentialsError,
    chat_auth_headers,
    chat_auth_mode,
    chat_pypsa_docs_version,
    get_gcp_access_token,
)


class FakeCredentials:
    """Stands in for Google credentials: a refresh makes them valid and counts."""

    def __init__(self, valid: bool, refresh_error: Exception | None = None) -> None:
        self.valid = valid
        self.token = "fake-token" if valid else None  # noqa: S105
        self.refreshes = 0
        self._refresh_error = refresh_error

    def refresh(self, request: object) -> None:
        self.refreshes += 1
        if self._refresh_error:
            raise self._refresh_error
        self.valid = True
        self.token = f"fake-token-{self.refreshes}"


@pytest.fixture(autouse=True)
def fresh_auth(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """Every test starts in the default auth mode, with no kept token."""
    monkeypatch.delenv("CHAT_AUTH_MODE", raising=False)
    get_gcp_access_token.cache_clear()
    yield
    get_gcp_access_token.cache_clear()


def use_gcp_credentials(monkeypatch: pytest.MonkeyPatch, credentials: FakeCredentials) -> list:
    """Switches to service account mode with `credentials` as the machine's own.
    Returns the scopes of each lookup, so a test can count the lookups."""
    lookups = []

    def fake_default(scopes: list[str]) -> tuple[FakeCredentials, str]:
        lookups.append(scopes)
        return credentials, "fake-project"

    monkeypatch.setenv("CHAT_AUTH_MODE", "gcp_service_account")
    monkeypatch.setattr(google.auth, "default", fake_default)
    return lookups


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


def test_chat_auth_mode_is_api_key_when_unset_or_empty(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given
    unset = chat_auth_mode()
    monkeypatch.setenv("CHAT_AUTH_MODE", "")

    # When
    empty = chat_auth_mode()

    # Then
    assert (unset, empty) == ("api_key", "api_key"), "the key is the default mode"


def test_chat_auth_mode_rejects_an_unknown_value(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given
    monkeypatch.setenv("CHAT_AUTH_MODE", "oauth")

    # When / Then
    with pytest.raises(ChatCredentialsError, match="CHAT_AUTH_MODE is 'oauth'"):
        chat_auth_mode()


def test_chat_auth_headers_sends_the_account_token_in_service_account_mode(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    lookups = use_gcp_credentials(monkeypatch, FakeCredentials(valid=True))
    monkeypatch.setenv("CHAT_AUTH_HEADER", "x-goog-api-key")

    # When
    headers = chat_auth_headers("fake-key")

    # Then
    assert headers == {"Authorization": "Bearer fake-token"}, (
        "the token replaces the key, and CHAT_AUTH_HEADER does not apply to it"
    )
    assert lookups == [["https://www.googleapis.com/auth/cloud-platform"]], (
        "the credentials are asked for with the scope Vertex AI needs"
    )


def test_chat_auth_headers_reuses_valid_credentials(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given
    credentials = FakeCredentials(valid=True)
    lookups = use_gcp_credentials(monkeypatch, credentials)

    # When
    first = chat_auth_headers(None)
    second = chat_auth_headers(None)

    # Then
    assert first == second == {"Authorization": "Bearer fake-token"}
    assert credentials.refreshes == 0, "a valid token is not refreshed"
    assert len(lookups) == 1, "the credentials are looked up once per process"


def test_chat_auth_headers_refreshes_expired_credentials_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    credentials = FakeCredentials(valid=False)
    use_gcp_credentials(monkeypatch, credentials)

    # When
    first = chat_auth_headers(None)
    second = chat_auth_headers(None)

    # Then
    assert first == second == {"Authorization": "Bearer fake-token-1"}
    assert credentials.refreshes == 1, "the refreshed token is kept for the next request"


def test_chat_auth_headers_refreshes_again_after_the_token_expires(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    credentials = FakeCredentials(valid=True)
    use_gcp_credentials(monkeypatch, credentials)
    chat_auth_headers(None)
    credentials.valid = False

    # When
    headers = chat_auth_headers(None)

    # Then
    assert headers == {"Authorization": "Bearer fake-token-1"}, "an expired token is not sent"


def test_chat_auth_headers_raises_without_credentials(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given
    def no_credentials(scopes: list[str]) -> None:
        raise DefaultCredentialsError("no credentials found")

    monkeypatch.setenv("CHAT_AUTH_MODE", "gcp_service_account")
    monkeypatch.setattr(google.auth, "default", no_credentials)

    # When / Then
    with pytest.raises(ChatCredentialsError, match="no credentials found"):
        chat_auth_headers("fake-key")


def test_chat_auth_headers_finds_credentials_after_a_failed_lookup(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    def no_credentials(scopes: list[str]) -> None:
        raise DefaultCredentialsError("no credentials found")

    monkeypatch.setenv("CHAT_AUTH_MODE", "gcp_service_account")
    monkeypatch.setattr(google.auth, "default", no_credentials)
    with pytest.raises(ChatCredentialsError):
        chat_auth_headers(None)
    use_gcp_credentials(monkeypatch, FakeCredentials(valid=True))

    # When
    headers = chat_auth_headers(None)

    # Then
    assert headers == {"Authorization": "Bearer fake-token"}, "a failed lookup is not kept"


def test_chat_auth_headers_raises_when_the_refresh_fails(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given
    credentials = FakeCredentials(valid=False, refresh_error=RefreshError("refresh refused"))
    use_gcp_credentials(monkeypatch, credentials)

    # When / Then
    with pytest.raises(ChatCredentialsError, match="refresh refused"):
        chat_auth_headers("fake-key")


def test_the_default_pypsa_docs_version_is_the_one_playbook_library_locks(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    monkeypatch.delenv("CHAT_PYPSA_DOCS_VERSION", raising=False)
    lock = Path(__file__).resolve().parents[4] / "playbook-library" / "pixi.lock"
    locked = set(re.findall(r"/pypsa-(\d+\.\d+\.\d+)-", lock.read_text(encoding="utf-8")))

    # Then
    assert {f"v{version}" for version in locked} == {chat_pypsa_docs_version()}, (
        "the chat explains the PyPSA version the runs use: after a PyPSA upgrade, set the "
        "default of CHAT_PYPSA_DOCS_VERSION in chat_config.py to the locked version"
    )


def test_an_empty_pypsa_docs_version_turns_the_pypsa_documentation_off(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    monkeypatch.setenv("CHAT_PYPSA_DOCS_VERSION", "")

    # Then
    assert chat_pypsa_docs_version() is None
