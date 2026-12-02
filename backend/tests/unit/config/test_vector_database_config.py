# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from collections.abc import Iterator
from unittest.mock import MagicMock

import pytest

from manta.config import vector_database_config
from manta.config.vector_database_config import VECTOR_CONNECT_TIMEOUT_SECONDS, get_vector_engine


@pytest.fixture
def create_engine(monkeypatch: pytest.MonkeyPatch) -> Iterator[MagicMock]:
    """Records the arguments `get_vector_engine` builds its engine with, on a fresh
    cache, and clears that cache again so no other test gets the mock."""
    for name, value in {
        "VECTOR_POSTGRES_USER": "user",
        "VECTOR_POSTGRES_PASSWORD": "secret",
        "VECTOR_POSTGRES_HOST": "ai-vm",
        "VECTOR_POSTGRES_PORT": "5432",
        "VECTOR_POSTGRES_DB": "vectors",
    }.items():
        monkeypatch.setenv(name, value)
    mock = MagicMock()
    monkeypatch.setattr(vector_database_config, "create_engine", mock)
    get_vector_engine.cache_clear()
    yield mock
    get_vector_engine.cache_clear()


def test_the_vector_engine_gives_up_connecting_within_seconds(create_engine: MagicMock) -> None:
    # When
    get_vector_engine()

    # Then
    create_engine.assert_called_once_with(
        "postgresql+psycopg://user:secret@ai-vm:5432/vectors",
        connect_args={"connect_timeout": VECTOR_CONNECT_TIMEOUT_SECONDS},
    )
