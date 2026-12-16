# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import re
from collections.abc import Iterator
from pathlib import Path

import google.auth
import pytest
from google.auth.exceptions import DefaultCredentialsError

from manta.config.chat_config import (
    ChatCredentialsError,
    chat_auth_headers,
    chat_pypsa_docs_version,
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
