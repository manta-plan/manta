# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from pydantic import BaseModel

from manta.services.results.playbook_result import PlaybookIssueResult


class RequestIssueResult(BaseModel):
    """A problem with one key of a request."""

    code: str
    """`request.missing`, `request.unknown_key`, or `request.invalid`."""

    message: str

    path: list[str | int]
    """The location of the key: `body`, `query`, `path`, or `header`, then the keys (and
    list indexes) that lead to it, e.g. `["body", "playbook", "config"]`."""


class ErrorDetailResult(BaseModel):
    code: str
    """The cause of the error, written as `<kind>.<name>`, e.g. `run.limit_reached`. It
    stays the same when the message changes. A refusal without a more specific cause has
    the code `http.<status>`, e.g. `http.not_found`. Any other failure of the backend
    has the code `internal.error`."""

    message: str
    """A description of the problem, for a person to read."""

    issues: list[PlaybookIssueResult | RequestIssueResult] | None = None
    """Each problem with the request, if there can be more than one: the issues that
    stop a playbook from running with the given inputs and settings, or the keys that do
    not fit the endpoint."""


class ErrorResult(BaseModel):
    """The response to a request that was refused or that failed."""

    detail: ErrorDetailResult


NOT_SUPPORTED_RESPONSE: dict[int | str, dict[str, object]] = {
    501: {
        "model": ErrorResult,
        "description": "The playbook has an input that the web app cannot enter, "
        "with the code `playbook.input_unsupported`",
    }
}
"""The response of a route if a playbook has an input that cannot be entered in the web app."""
