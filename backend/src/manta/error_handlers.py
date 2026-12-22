# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from http import HTTPStatus

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from pydantic_core import ErrorDetails
from starlette.exceptions import HTTPException

from manta.services.errors import InvalidRequestError
from manta.services.results.error_result import RequestIssueResult

INTERNAL_ERROR_MESSAGE = (
    "The backend failed to answer this request. Try again, and report it if it keeps failing"
)


def _status_code(status_code: int) -> str:
    phrase = HTTPStatus(status_code).phrase.lower()
    return "http." + phrase.replace(" ", "_").replace("-", "_")


def _detail(error: HTTPException) -> dict[str, object]:
    """Return the `detail` of `error` as a mapping that has a `code` and a `message`.

    The `detail` of a `MantaError` already has both. If `detail` is text, that text is
    the message, and the code comes from the HTTP status. If `detail` is a mapping, its
    keys are kept, and a missing `code` or `message` is filled in from the HTTP status.
    """
    detail = error.detail
    status_detail = {
        "code": _status_code(error.status_code),
        "message": HTTPStatus(error.status_code).phrase,
    }
    if isinstance(detail, dict):
        return {**status_detail, **detail}
    if isinstance(detail, str):
        return {**status_detail, "message": detail}
    return status_detail


async def _refused(_: Request, error: HTTPException) -> Response:
    if error.status_code in {status.HTTP_204_NO_CONTENT, status.HTTP_304_NOT_MODIFIED}:
        return Response(status_code=error.status_code, headers=error.headers)
    return JSONResponse(
        {"detail": _detail(error)}, status_code=error.status_code, headers=error.headers
    )


def _request_issue(error: ErrorDetails) -> RequestIssueResult:
    path = list(error["loc"])
    match error["type"]:
        case "missing":
            code, message = "request.missing", "this key is required. Give it a value"
        case "extra_forbidden":
            code = "request.unknown_key"
            message = f"there is no key called {path[-1]!r}. Check its spelling, or remove it"
        case _:
            code = "request.invalid"
            message = (
                "the value does not have the type or form that this key takes. "
                "Check the schema of this request in the API reference"
            )
    return RequestIssueResult(code=code, message=message, path=path)


async def _invalid(request: Request, error: RequestValidationError) -> Response:
    refused = InvalidRequestError(
        "request.invalid",
        "Some keys of the request do not fit what this endpoint takes. "
        "Correct each key that `issues` lists",
        [_request_issue(each) for each in error.errors()],
    )
    return await _refused(request, refused)


async def _failed(_: Request, __: Exception) -> Response:
    return JSONResponse(
        {"detail": {"code": "internal.error", "message": INTERNAL_ERROR_MESSAGE}},
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
    )


def add_error_handlers(app: FastAPI) -> None:
    """Give every error response of `app` a `code` and a `message`.

    Any exception other than an `HTTPException` or a `RequestValidationError` becomes a
    500 with the code `internal.error`. Its traceback is written only to the log.
    """
    app.add_exception_handler(HTTPException, _refused)
    app.add_exception_handler(RequestValidationError, _invalid)
    app.add_exception_handler(Exception, _failed)
