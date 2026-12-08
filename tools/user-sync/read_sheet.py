# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Prints the users in the Google Sheet as JSON, for `apply.py` to take on stdin.

It runs on the GitHub runner, reads the sheet through the Sheets API with read-only access, and
checks every row. When a row is faulty it prints no rows and exits with 2, so nothing reaches
the VM. Stdout contains every password: pipe it, and never print or store it.
"""

import json
import os
import sys
from urllib.parse import quote

import google.auth
import requests
from google.auth.exceptions import GoogleAuthError
from google.auth.transport.requests import AuthorizedSession

from sync_rules import EXIT_OK, EXIT_REFUSED, SheetError, parse_rows, to_cells

SCOPE = "https://www.googleapis.com/auth/spreadsheets.readonly"
API = "https://sheets.googleapis.com/v4/spreadsheets"
#: The sheet (tab) with the users. A spreadsheet without it is read from its first sheet.
SHEET = "Users"
_TIMEOUT_SECONDS = 30


def read_cells(session: requests.Session, spreadsheet_id: str) -> list[list[str]]:
    """The cells of the users' sheet, header row first, each as the text the sheet displays.

    Raises `SheetError` when Google refuses the request or cannot be reached.
    """
    try:
        response = _get_values(session, spreadsheet_id, SHEET)
        if _sheet_is_missing(response):
            response = _get_values(session, spreadsheet_id, _first_sheet(session, spreadsheet_id))
        _check(response)
        values = response.json().get("values", [])
    except SheetError:
        raise
    except (requests.RequestException, GoogleAuthError, ValueError) as error:
        raise SheetError(
            f"the Sheets API did not answer with the sheet ({type(error).__name__}). "
            "Check that the workflow authenticated as the service account that reads the sheet."
        ) from error
    return [[str(cell) for cell in row] for row in values]


def _get_values(session: requests.Session, spreadsheet_id: str, sheet: str) -> requests.Response:
    quoted = "'" + sheet.replace("'", "''") + "'"
    return session.get(
        f"{API}/{quote(spreadsheet_id, safe='')}/values/{quote(quoted, safe='')}",
        # The text as displayed, so a password made of digits keeps its leading zeros.
        params={"valueRenderOption": "FORMATTED_VALUE"},
        timeout=_TIMEOUT_SECONDS,
    )


def _first_sheet(session: requests.Session, spreadsheet_id: str) -> str:
    response = session.get(
        f"{API}/{quote(spreadsheet_id, safe='')}",
        params={"fields": "sheets.properties.title"},
        timeout=_TIMEOUT_SECONDS,
    )
    _check(response)
    return response.json()["sheets"][0]["properties"]["title"]


def _google_message(response: requests.Response) -> str:
    """Google's own sentence about a refused request, or an empty one. It can quote the range
    of the request and never a cell."""
    try:
        return str(response.json()["error"]["message"])
    except (ValueError, KeyError, TypeError):
        return ""


def _sheet_is_missing(response: requests.Response) -> bool:
    """Whether the spreadsheet has no sheet of the name in the request.

    The Sheets API answers 400 with this message, not 404. Any other 400 is a fault to report.
    """
    return response.status_code == requests.codes.bad_request and _google_message(
        response
    ).startswith("Unable to parse range")


def _check(response: requests.Response) -> None:
    """Raises `SheetError` with what to do about the status of a refused request."""
    status = response.status_code
    if status == requests.codes.ok:
        return
    if status == requests.codes.not_found:
        raise SheetError(
            "no spreadsheet has the id in USER_SYNC_SHEET_ID. Copy the id from the address of "
            "the sheet, between /d/ and /edit."
        )
    if status == requests.codes.forbidden:
        raise SheetError(
            "Google refused to show the sheet (403). Share the sheet with the service account "
            "as Viewer, and enable the Google Sheets API in the project of that account."
        )
    raise SheetError(
        f"the Sheets API answered {status} ({_google_message(response) or 'with no reason'}). "
        "Run the workflow again."
    )


def main() -> int:
    spreadsheet_id = os.environ.get("USER_SYNC_SHEET_ID", "")
    try:
        if not spreadsheet_id:
            raise SheetError("USER_SYNC_SHEET_ID is not set. Set it to the id of the sheet.")
        try:
            credentials, _ = google.auth.default(scopes=[SCOPE])
        except GoogleAuthError as error:
            raise SheetError(
                f"no Google credentials were found ({type(error).__name__}). Authenticate "
                "first, as the workflow does with google-github-actions/auth."
            ) from error
        rows = parse_rows(read_cells(AuthorizedSession(credentials), spreadsheet_id))
    except SheetError as error:
        # `::error::` makes the line an annotation on the workflow run.
        print(f"::error::Nothing was changed, because {error}", file=sys.stderr)
        return EXIT_REFUSED
    print(f"Read {len(rows)} users from the sheet", file=sys.stderr)
    json.dump(to_cells(rows), sys.stdout)
    return EXIT_OK


if __name__ == "__main__":
    sys.exit(main())
