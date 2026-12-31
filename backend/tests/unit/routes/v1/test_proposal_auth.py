# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from collections.abc import Iterator
from unittest.mock import MagicMock

import pytest
from fastapi import FastAPI
from starlette.testclient import TestClient

from manta.config.database_config import get_db_session
from manta.config.keycloak_config import get_keycloak_openid, get_signing_keys
from manta.config.keycloak_signing_keys import SigningKeyCache
from manta.routes.v1.proposal_route import router
from manta.services.proposal_service import ProposalService

_PROPOSAL = "/proposals/7d3c0f5e-6a0b-4a55-9d0e-2f1f5b1c8a44"


@pytest.fixture
def proposals() -> MagicMock:
    return MagicMock(spec=ProposalService)


@pytest.fixture
def client(proposals: MagicMock, mock_db, mock_kc_client) -> Iterator[TestClient]:
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides = {
        ProposalService: lambda: proposals,
        get_db_session: lambda: mock_db,
        get_keycloak_openid: lambda: mock_kc_client,
        get_signing_keys: lambda: SigningKeyCache(lambda: {"keys": []}, ttl_seconds=60),
    }
    yield TestClient(app)


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/proposals"),
        ("GET", _PROPOSAL),
        ("POST", f"{_PROPOSAL}/accept"),
        ("POST", f"{_PROPOSAL}/reject"),
    ],
)
@pytest.mark.parametrize("headers", [{}, {"Authorization": f"Bearer manta_pat_{'a' * 43}"}])
def test_a_personal_token_or_none_opens_no_proposal_route(
    client: TestClient, proposals: MagicMock, method: str, path: str, headers: dict[str, str]
) -> None:
    # When
    response = client.request(method, path, headers=headers)

    # Then
    assert response.status_code == 401
    assert proposals.method_calls == []
