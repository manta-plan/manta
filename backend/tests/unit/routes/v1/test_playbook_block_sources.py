# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import json
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi import FastAPI
from playbook.playbooks import library_playbooks
from starlette.testclient import TestClient

from manta.config.block_library_config import (
    NoBlockLibraryError,
    block_catalogue,
    block_libraries,
    block_playbooks,
)
from manta.routes.v1.playbook_route import router
from manta.services.auth_service import authenticated_user

_SECOND_LIBRARY = "second_block_library"

_CATALOGUE = {
    "blocks": {"second_block": {"name": "second_block", "env": "second", "module": "x:Block"}},
    "environments": {"second": {"name": "second"}},
}

_PLAYBOOK = "name: second-run\nsteps:\n  - id: run\n    block: second_block\n"


@pytest.fixture
def second_library(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """A block library beside `playbook_library`, as an installation names it."""
    playbooks = tmp_path / _SECOND_LIBRARY / "playbooks"
    playbooks.mkdir(parents=True)
    (tmp_path / _SECOND_LIBRARY / "__init__.py").write_text("")
    (tmp_path / _SECOND_LIBRARY / "catalogue.json").write_text(json.dumps(_CATALOGUE))
    (playbooks / "__init__.py").write_text("")
    (playbooks / "second.yaml").write_text(_PLAYBOOK)
    monkeypatch.syspath_prepend(tmp_path)
    monkeypatch.setenv("MANTA_BLOCK_SOURCES", f"playbook_library,{_SECOND_LIBRARY}")
    block_catalogue.cache_clear()
    block_playbooks.cache_clear()
    yield
    block_catalogue.cache_clear()
    block_playbooks.cache_clear()


@pytest.fixture
def client() -> TestClient:
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[authenticated_user] = lambda: None
    return TestClient(app)


@pytest.mark.usefixtures("second_library")
def test_playbooks_of_every_block_library_are_listed(client: TestClient) -> None:
    # Given
    expected = [*library_playbooks("playbook_library"), "second"]

    # When
    response = client.get("/playbooks")

    # Then
    assert response.status_code == 200
    assert [item["id"] for item in response.json()["items"]] == expected


@pytest.mark.usefixtures("second_library")
def test_a_playbook_of_a_second_block_library_names_its_blocks(client: TestClient) -> None:
    # When
    response = client.get("/playbooks/second")

    # Then
    assert response.status_code == 200
    assert list(response.json()["blocks"]) == ["second_block"]


def test_a_backend_without_a_block_library_is_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given
    monkeypatch.setenv("MANTA_BLOCK_SOURCES", " , ")

    # When / Then
    with pytest.raises(NoBlockLibraryError, match="MANTA_BLOCK_SOURCES"):
        block_libraries()
