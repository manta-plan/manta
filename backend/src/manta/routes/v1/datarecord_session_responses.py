# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The failures of the routes that call the user's datarecord session, for their `responses`."""

from typing import Any

from fastapi import status

_COMMIT_ERRORS = "see the reference page Datarecord session errors"

SESSION_RESPONSES: dict[int | str, dict[str, Any]] = {
    status.HTTP_502_BAD_GATEWAY: {"description": "The datarecord session failed: retry"},
    status.HTTP_503_SERVICE_UNAVAILABLE: {
        "description": "The datarecord session did not start: retry"
    },
    status.HTTP_504_GATEWAY_TIMEOUT: {"description": "The datarecord session is busy: retry"},
}

NO_SESSION_RESPONSE: dict[str, Any] = {
    "description": "The project has no running session: open it with POST first, "
    "`detail.code` is `session.not_running`"
}

REGISTRATION_RESPONSES: dict[int | str, dict[str, Any]] = {
    status.HTTP_409_CONFLICT: NO_SESSION_RESPONSE,
    status.HTTP_404_NOT_FOUND: {
        "description": "The project, registration, store or revision does not exist"
    },
    status.HTTP_422_UNPROCESSABLE_CONTENT: {"description": "The request is invalid"},
    **SESSION_RESPONSES,
}

_STREAM = (
    "Answers `application/x-ndjson`, one JSON object per line: `step` lines, then one last "
    "`result` or `error` line, each as its `itemSchema` describes. A failure before the "
    "first line answers its status code, and one after it an `error` line"
)


def _line_schema(name: str) -> dict[str, str]:
    """The `itemSchema` of one line of a stream, which `response_model` registers as `name`: the
    response of a streaming route does not point to it by itself."""
    return {"$ref": f"#/components/schemas/{name}"}


OPEN_RESPONSES: dict[int | str, dict[str, Any]] = {
    status.HTTP_200_OK: {
        "description": f"{_STREAM}. The steps are `start` and `health`, and a session that "
        "runs answers the `result` line alone",
        "content": {
            "application/x-ndjson": {"itemSchema": _line_schema("OpenDatarecordSessionLine")}
        },
    },
    status.HTTP_404_NOT_FOUND: {"description": "The project does not exist"},
}

PUT_REGISTRATION_RESPONSES: dict[int | str, dict[str, Any]] = {
    status.HTTP_200_OK: {
        "description": f"{_STREAM}. The steps of a view are `views`, `static`, `summary` "
        "(with `done` of `total`) and `packs`, the one of a diff is `diff`, and a "
        "registration that exists already answers the `result` line alone",
        "content": {
            "application/x-ndjson": {
                "itemSchema": _line_schema("DatarecordSessionRegistrationLine")
            }
        },
    },
    **REGISTRATION_RESPONSES,
}

DELETE_REGISTRATION_RESPONSES: dict[int | str, dict[str, Any]] = {
    status.HTTP_404_NOT_FOUND: {"description": "The project or registration does not exist"},
    status.HTTP_409_CONFLICT: NO_SESSION_RESPONSE,
    status.HTTP_422_UNPROCESSABLE_CONTENT: {"description": "The request is invalid"},
    status.HTTP_502_BAD_GATEWAY: SESSION_RESPONSES[status.HTTP_502_BAD_GATEWAY],
    status.HTTP_504_GATEWAY_TIMEOUT: SESSION_RESPONSES[status.HTTP_504_GATEWAY_TIMEOUT],
}

COMMIT_RESPONSES: dict[int | str, dict[str, Any]] = {
    status.HTTP_404_NOT_FOUND: {
        "description": f"The project, store or reference does not exist, {_COMMIT_ERRORS}"
    },
    status.HTTP_409_CONFLICT: {
        "description": "The project has no running session "
        "(`detail.code` is `session.not_running`), "
        f"the reference moved, or it is not an edited scenario, {_COMMIT_ERRORS}"
    },
    status.HTTP_413_CONTENT_TOO_LARGE: {
        "description": "The reverse proxy refuses a body over 10 MB, so split the changeset "
        "into commits"
    },
    status.HTTP_422_UNPROCESSABLE_CONTENT: {
        "description": "The changeset is refused, `detail.code` says why"
    },
    status.HTTP_502_BAD_GATEWAY: {"description": f"The commit failed, {_COMMIT_ERRORS}"},
    status.HTTP_503_SERVICE_UNAVAILABLE: {
        "description": f"The session did not start or the reference did not move, {_COMMIT_ERRORS}"
    },
    status.HTTP_504_GATEWAY_TIMEOUT: {
        "description": f"The commit may still land, {_COMMIT_ERRORS}"
    },
}
