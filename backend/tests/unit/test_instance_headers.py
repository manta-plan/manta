# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from collections.abc import Iterator
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.responses import StreamingResponse
from starlette.testclient import TestClient

from manta.instance_headers import COMMIT_HEADER, INSTANCE_ID_HEADER, InstanceHeadersMiddleware


def _app(instance_id: UUID | None) -> FastAPI:
    app = FastAPI()
    app.add_middleware(InstanceHeadersMiddleware)
    if instance_id is not None:
        app.state.instance_id = instance_id

    @app.get("/ok")
    def ok() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/missing-token")
    def missing_token() -> None:
        raise HTTPException(status_code=401)

    @app.get("/stream")
    def stream() -> StreamingResponse:
        def lines() -> Iterator[str]:
            yield '{"n": 1}\n'
            yield '{"n": 2}\n'

        return StreamingResponse(lines(), media_type="application/x-ndjson")

    return app


@pytest.mark.parametrize("path, status", [("/ok", 200), ("/missing-token", 401), ("/stream", 200)])
def test_every_response_names_the_instance(path: str, status: int) -> None:
    # Given an instance with an ID
    instance_id = uuid4()
    client = TestClient(_app(instance_id))

    # When
    response = client.get(path)

    # Then
    assert response.status_code == status
    assert response.headers[INSTANCE_ID_HEADER] == str(instance_id), (
        f"the response to {path} names the instance"
    )


def test_a_streamed_response_keeps_its_body() -> None:
    # Given
    client = TestClient(_app(uuid4()))

    # When
    response = client.get("/stream")

    # Then
    assert response.text == '{"n": 1}\n{"n": 2}\n', "the middleware leaves the lines as written"


def test_a_response_before_the_worker_knows_its_instance_has_no_header() -> None:
    # Given an app whose startup has not set the instance ID
    client = TestClient(_app(None))

    # When
    response = client.get("/ok")

    # Then
    assert INSTANCE_ID_HEADER not in response.headers, "no header is better than a wrong one"


def test_every_response_names_the_commit_the_image_was_built_from(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given a deployed image, which is tagged with its commit
    monkeypatch.setenv("IMAGE_TAG", "2fb8604a1c")
    client = TestClient(_app(uuid4()))

    # When
    response = client.get("/missing-token")

    # Then
    assert response.headers[COMMIT_HEADER] == "2fb8604a1c", "even a refusal names the version"


def test_a_stack_without_an_image_tag_names_no_commit(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given a stack that built its own images
    monkeypatch.delenv("IMAGE_TAG", raising=False)
    client = TestClient(_app(uuid4()))

    # When
    response = client.get("/ok")

    # Then
    assert COMMIT_HEADER not in response.headers, "there is no commit to name"
