# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import httpx2
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from manta.services.instance_service import read_instance_id


def test_the_app_starts_while_the_vector_database_is_down(
    app_server_without_vector_db: str,
) -> None:
    # When
    response = httpx2.get(f"{app_server_without_vector_db}/v1/health")

    # Then
    assert response.status_code == 200, "only the chat's docs search needs the vector database"


def test_a_response_names_the_instance_the_database_holds(
    app_server: str, db_engine: Engine
) -> None:
    # When
    response = httpx2.get(f"{app_server}/v1/health")

    # Then
    with Session(db_engine) as db:
        instance_id = read_instance_id(db)
    assert response.headers["X-Manta-Instance-Id"] == str(instance_id), (
        "every worker reads the one ID that the migrations created"
    )
