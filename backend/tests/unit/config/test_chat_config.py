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
    chat_pypsa_docs_version,
    get_gcp_access_token,
)

VERTEX_URL = (
    "https://aiplatform.googleapis.com/v1/projects/test/locations/global/endpoints/openapi"
    "/chat/completions"
)


class FakeCredentials:
    """Stands in for Google credentials. Its token is the number of refreshes so far,
    so a test can tell a kept token from a refreshed one without a token-like string."""

    def __init__(self, valid: bool, refresh_error: Exception | None = None) -> None:
        self.valid = valid
        self.refreshes = 0
        self.token = 0 if valid else None
        self._refresh_error = refresh_error

    def refresh(self, request: object) -> None:
        self.refreshes += 1
        if self._refresh_error:
            raise self._refresh_error
        self.valid = True
        self.token = self.refreshes


@pytest.fixture(autouse=True)
def fresh_auth() -> Iterator[None]:
    """Every test starts with no kept token."""
    get_gcp_access_token.cache_clear()
    yield
    get_gcp_access_token.cache_clear()


def use_gcp_credentials(monkeypatch: pytest.MonkeyPatch, credentials: FakeCredentials) -> list:
    """Makes `credentials` the machine's own. Returns the scopes of each lookup, so a
    test can count the lookups."""
    lookups = []

    def fake_default(scopes: list[str]) -> tuple[FakeCredentials, str]:
        lookups.append(scopes)
        return credentials, "fake-project"

    monkeypatch.setattr(google.auth, "default", fake_default)
    return lookups


def no_credentials(scopes: list[str]) -> None:
    raise DefaultCredentialsError("no credentials found")


@pytest.mark.parametrize(
    "url",
    [
        VERTEX_URL,
        "https://europe-west4-aiplatform.googleapis.com/v1beta1/projects/test/locations/europe-west4",
    ],
)
def test_chat_auth_headers_signs_a_request_to_vertex_ai(
    monkeypatch: pytest.MonkeyPatch, url: str
) -> None:
    # Given
    lookups = use_gcp_credentials(monkeypatch, FakeCredentials(valid=True))

    # When
    headers = chat_auth_headers(url)

    # Then
    assert headers == {"Authorization": "Bearer 0"}, "Vertex AI gets the account's token"
    assert lookups == [["https://www.googleapis.com/auth/cloud-platform"]], (
        "the credentials are asked for with the scope Vertex AI needs"
    )


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1:8000/v1/chat/completions",
        "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
        "http://aiplatform.googleapis.com/v1/projects/test/locations/global",
        "https://aiplatform.googleapis.com.example.com/v1/chat/completions",
        "https://aiplatform.googleapis.com@example.com/v1/chat/completions",
    ],
    ids=["local", "another-google-api", "plain-http", "lookalike-host", "userinfo"],
)
def test_chat_auth_headers_sends_no_token_to_another_host(
    monkeypatch: pytest.MonkeyPatch, url: str
) -> None:
    # Given
    lookups = use_gcp_credentials(monkeypatch, FakeCredentials(valid=True))

    # When
    headers = chat_auth_headers(url)

    # Then
    assert headers == {}, "only Vertex AI over HTTPS is sent the token"
    assert lookups == [], "no credentials are looked up for a request that is not signed"


def test_chat_auth_headers_reuses_valid_credentials(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given
    credentials = FakeCredentials(valid=True)
    lookups = use_gcp_credentials(monkeypatch, credentials)

    # When
    first = chat_auth_headers(VERTEX_URL)
    second = chat_auth_headers(VERTEX_URL)

    # Then
    assert first == second == {"Authorization": "Bearer 0"}
    assert credentials.refreshes == 0, "a valid token is not refreshed"
    assert len(lookups) == 1, "the credentials are looked up once per process"


def test_chat_auth_headers_refreshes_expired_credentials_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    credentials = FakeCredentials(valid=False)
    use_gcp_credentials(monkeypatch, credentials)

    # When
    first = chat_auth_headers(VERTEX_URL)
    second = chat_auth_headers(VERTEX_URL)

    # Then
    assert first == second == {"Authorization": "Bearer 1"}
    assert credentials.refreshes == 1, "the refreshed token is kept for the next request"


def test_chat_auth_headers_refreshes_again_after_the_token_expires(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    credentials = FakeCredentials(valid=True)
    use_gcp_credentials(monkeypatch, credentials)
    chat_auth_headers(VERTEX_URL)
    credentials.valid = False

    # When
    headers = chat_auth_headers(VERTEX_URL)

    # Then
    assert headers == {"Authorization": "Bearer 1"}, "an expired token is not sent"


def test_chat_auth_headers_raises_without_credentials(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given
    monkeypatch.setattr(google.auth, "default", no_credentials)

    # When / Then
    with pytest.raises(ChatCredentialsError, match="no credentials found"):
        chat_auth_headers(VERTEX_URL)


def test_chat_auth_headers_finds_credentials_after_a_failed_lookup(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    monkeypatch.setattr(google.auth, "default", no_credentials)
    with pytest.raises(ChatCredentialsError):
        chat_auth_headers(VERTEX_URL)
    use_gcp_credentials(monkeypatch, FakeCredentials(valid=True))

    # When
    headers = chat_auth_headers(VERTEX_URL)

    # Then
    assert headers == {"Authorization": "Bearer 0"}, "a failed lookup is not kept"


def test_chat_auth_headers_raises_when_the_refresh_fails(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given
    credentials = FakeCredentials(valid=False, refresh_error=RefreshError("refresh refused"))
    use_gcp_credentials(monkeypatch, credentials)

    # When / Then
    with pytest.raises(ChatCredentialsError, match="refresh refused"):
        chat_auth_headers(VERTEX_URL)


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
