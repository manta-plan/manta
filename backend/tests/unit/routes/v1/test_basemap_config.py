# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from collections.abc import Iterator

import pytest
from fastapi import FastAPI
from starlette.testclient import TestClient

from manta.routes.v1.basemap_route import router
from manta.services.auth_service import authenticated_user


@pytest.fixture
def client() -> Iterator[TestClient]:
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[authenticated_user] = lambda: None
    yield TestClient(app)


def test_basemap_config_reports_the_keys(monkeypatch, client: TestClient) -> None:
    # Given
    monkeypatch.setenv("CARTO_API_KEY", "carto-key")
    monkeypatch.setenv("ESRI_API_KEY", "esri-key")

    # When
    response = client.get("/basemaps/config")

    # Then
    assert response.status_code == 200, "a signed-in user can read the basemap configuration"
    assert response.json() == {"carto_api_key": "carto-key", "esri_api_key": "esri-key"}, (
        "the configured CARTO and Esri keys are returned as set"
    )


@pytest.mark.parametrize("value", [None, ""])
def test_basemap_config_reports_no_key_when_unset(
    monkeypatch, client: TestClient, value: str | None
) -> None:
    # Given
    for name in ("CARTO_API_KEY", "ESRI_API_KEY"):
        if value is None:
            monkeypatch.delenv(name, raising=False)
        else:
            monkeypatch.setenv(name, value)
    monkeypatch.setattr("manta.config.basemap_config.load_dotenv", lambda: None)

    # When
    response = client.get("/basemaps/config")

    # Then
    assert response.json() == {"carto_api_key": None, "esri_api_key": None}, (
        "an unset or empty key is returned as null, so the map uses the anonymous basemaps"
    )


def test_basemap_config_needs_a_signed_in_user() -> None:
    # Given
    app = FastAPI()
    app.include_router(router)

    # When
    response = TestClient(app).get("/basemaps/config")

    # Then
    assert response.status_code == 401, "the basemap configuration requires a signed-in user"
