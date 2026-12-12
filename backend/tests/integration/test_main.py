# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import httpx2


def test_the_app_starts_while_the_vector_database_is_down(
    app_server_without_vector_db: str,
) -> None:
    # When
    response = httpx2.get(f"{app_server_without_vector_db}/v1/health")

    # Then
    assert response.status_code == 200, "only the chat's docs search needs the vector database"
