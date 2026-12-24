# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from uuid import uuid4

import pytest
from fastapi import FastAPI, HTTPException
from starlette.testclient import TestClient

from manta.error_handlers import INTERNAL_ERROR_MESSAGE, add_error_handlers
from manta.routes.v1.playbook_route import router
from manta.routes.v1.requests.project_request import UpdateProjectRequest
from manta.services.auth_service import authenticated_user
from manta.services.errors import (
    ConflictError,
    InvalidRequestError,
    MantaError,
    NotFoundError,
    TooManyRequestsError,
)


def _client(app: FastAPI) -> TestClient:
    add_error_handlers(app)
    app.include_router(router)
    app.dependency_overrides[authenticated_user] = lambda: None
    return TestClient(app, raise_server_exceptions=False)


def _raising(error: Exception) -> TestClient:
    app = FastAPI()

    @app.get("/raise")
    def raise_error() -> None:
        raise error

    return _client(app)


@pytest.mark.parametrize(
    ("error_class", "status_code"),
    [
        (NotFoundError, 404),
        (ConflictError, 409),
        (InvalidRequestError, 422),
        (TooManyRequestsError, 429),
    ],
)
def test_a_manta_error_answers_its_status_with_its_code_and_message(
    error_class: type[MantaError], status_code: int
) -> None:
    # When
    response = _raising(error_class("thing.refused", "The thing is refused")).get("/raise")

    # Then
    assert response.status_code == status_code
    assert response.json() == {
        "detail": {"code": "thing.refused", "message": "The thing is refused"}
    }


def test_a_manta_error_with_extra_keys_answers_them_next_to_its_code_and_message() -> None:
    # Given the refusal of a changeset that the backend passes on
    error = InvalidRequestError(
        "operation_refused", "No such key", extra={"index": 1, "op": "set", "code": "lost"}
    )

    # When
    response = _raising(error).get("/raise")

    # Then
    assert response.status_code == 422
    assert response.json() == {
        "detail": {"index": 1, "op": "set", "code": "operation_refused", "message": "No such key"}
    }


def test_an_http_exception_with_text_answers_the_code_of_its_status() -> None:
    # When
    response = _raising(HTTPException(status_code=404, detail="Project 1 not found")).get("/raise")

    # Then
    assert response.status_code == 404
    assert response.json() == {
        "detail": {"code": "http.not_found", "message": "Project 1 not found"}
    }


def test_an_unknown_failure_answers_500_without_a_traceback() -> None:
    # When
    response = _raising(RuntimeError("secret internals")).get("/raise")

    # Then
    assert response.status_code == 500
    assert response.json() == {
        "detail": {"code": "internal.error", "message": INTERNAL_ERROR_MESSAGE}
    }


@pytest.mark.parametrize(
    ("body", "issue"),
    [
        (
            {"config": {}},
            {
                "code": "request.unknown_key",
                "message": "there is no key called 'config'. Check its spelling, or remove it",
                "path": ["body", "config"],
            },
        ),
        (
            {"settings": []},
            {
                "code": "request.invalid",
                "message": (
                    "the value does not have the type or form that this key takes. "
                    "Check the schema of this request in the API reference"
                ),
                "path": ["body", "settings"],
            },
        ),
    ],
    ids=["unknown-key", "wrong-type"],
)
def test_a_request_that_does_not_fit_lists_each_key_at_fault(body: dict, issue: dict) -> None:
    # Given
    data_record = {"store_url": "s3://manta/project/store", "revision_uuid": str(uuid4())}
    record = {"project_uuid": str(uuid4()), "data_record": data_record}

    # When
    response = _client(FastAPI()).post(
        "/playbooks/capacity-expansion/validate", json={**record, **body}
    )

    # Then
    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["code"] == "request.invalid"
    assert detail["issues"] == [issue]


def test_a_rule_between_keys_that_is_broken_answers_the_message_of_the_rule() -> None:
    # Given
    app = FastAPI()

    @app.patch("/project")
    def update(request: UpdateProjectRequest) -> None: ...

    # When
    response = _client(app).patch("/project", json={})

    # Then
    assert response.status_code == 422
    assert response.json()["detail"]["issues"] == [
        {
            "code": "request.invalid",
            "message": "at least one of name or description is required",
            "path": ["body"],
        }
    ]
