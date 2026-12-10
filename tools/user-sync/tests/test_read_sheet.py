# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import json
from unittest.mock import MagicMock

import pytest
import requests

import read_sheet
from read_sheet import main, read_cells
from sync_rules import EXIT_OK, EXIT_REFUSED, Row, SheetError, parse_rows


def answer(status: int = 200, body: dict | None = None) -> MagicMock:
    response = MagicMock()
    response.status_code = status
    response.json.return_value = body or {}
    return response


def session(*answers: MagicMock) -> MagicMock:
    session = MagicMock()
    session.get.side_effect = list(answers)
    return session


def test_the_users_sheet_is_read_as_displayed_text():
    http = session(answer(body={"values": [["username", "password", "status"]]}))
    assert read_cells(http, "sheet-id") == [["username", "password", "status"]]
    url = http.get.call_args.args[0]
    assert url == "https://sheets.googleapis.com/v4/spreadsheets/sheet-id/values/%27Users%27"
    assert http.get.call_args.kwargs["params"] == {"valueRenderOption": "FORMATTED_VALUE"}


def test_a_number_cell_keeps_its_leading_zeros():
    values = [["username", "password", "status"], ["beta-0001", "0042", "active"]]
    cells = read_cells(session(answer(body={"values": values})), "sheet-id")
    assert parse_rows(cells) == [Row("beta-0001", "active", "0042")]


def test_a_row_shorter_than_the_header_is_accepted():
    values = [["username", "status", "password"], ["beta-0001", "disabled"]]
    cells = read_cells(session(answer(body={"values": values})), "sheet-id")
    assert parse_rows(cells) == [Row("beta-0001", "disabled", "")], (
        "the Sheets API leaves out the empty cells at the end of a row"
    )


def test_an_empty_sheet_is_refused():
    cells = read_cells(session(answer(body={"range": "Users!A1:Z1000"})), "sheet-id")
    with pytest.raises(SheetError, match="the sheet is empty"):
        parse_rows(cells)


def test_a_missing_column_is_refused():
    cells = read_cells(session(answer(body={"values": [["username", "status"]]})), "sheet-id")
    with pytest.raises(SheetError, match="no password column"):
        parse_rows(cells)


def test_a_spreadsheet_without_a_users_sheet_is_read_from_its_first_sheet():
    http = session(
        answer(400, {"error": {"message": "Unable to parse range: 'Users'"}}),
        answer(body={"sheets": [{"properties": {"title": "Tom's list"}}, {"properties": {}}]}),
        answer(body={"values": [["username", "password", "status"]]}),
    )
    assert read_cells(http, "sheet-id") == [["username", "password", "status"]]
    assert http.get.call_args.args[0].endswith("/values/%27Tom%27%27s%20list%27")


def test_another_400_is_reported_and_not_taken_for_a_missing_sheet():
    http = session(answer(400, {"error": {"message": "Invalid valueRenderOption"}}))
    with pytest.raises(SheetError, match="answered 400 \\(Invalid valueRenderOption\\)"):
        read_cells(http, "sheet-id")
    assert http.get.call_count == 1, "the first sheet is not read in its place"


@pytest.mark.parametrize(
    ("status", "message"),
    [
        (404, "no spreadsheet has the id in USER_SYNC_SHEET_ID"),
        (403, "Share the sheet with the service account as Viewer"),
        (500, "the Sheets API answered 500"),
    ],
)
def test_a_refused_request_says_what_to_do(status, message):
    with pytest.raises(SheetError, match=message):
        read_cells(session(answer(status)), "sheet-id")


def test_a_sheets_api_that_cannot_be_reached_is_reported():
    http = MagicMock()
    http.get.side_effect = requests.ConnectionError("no route")
    with pytest.raises(SheetError, match="did not answer with the sheet \\(ConnectionError\\)"):
        read_cells(http, "sheet-id")


@pytest.fixture
def sheet(monkeypatch):
    """Stands in for Google: the cells of the sheet that `main` reads."""
    cells = [["username", "password", "status"]]
    monkeypatch.setenv("USER_SYNC_SHEET_ID", "sheet-id")
    monkeypatch.setattr(read_sheet.google.auth, "default", lambda scopes: (None, None))
    monkeypatch.setattr(read_sheet, "AuthorizedSession", lambda credentials: None)
    monkeypatch.setattr(read_sheet, "read_cells", lambda session, spreadsheet_id: cells)
    return cells


def test_main_prints_the_rows_and_nothing_else_on_stdout(sheet, capsys):
    sheet.append(["Beta-0001", "0042", "Active", "a note"])
    assert main() == EXIT_OK
    out, err = capsys.readouterr()
    assert json.loads(out) == [["username", "password", "status"], ["beta-0001", "0042", "active"]]
    assert "Read 1 users" in err and "0042" not in err, "the log has no password"


def test_main_prints_no_row_of_a_faulty_sheet(sheet, capsys):
    sheet.append(["beta-0001", "phrase-one", "active"])
    sheet.append(["beta-0002", "phrase-two", "actve"])
    assert main() == EXIT_REFUSED
    out, err = capsys.readouterr()
    assert out == "", "a faulty sheet sends nothing to the VM"
    assert "::error::Nothing was changed, because row 3: the status is not active" in err
    assert "phrase" not in err


def test_main_without_a_sheet_id_reads_nothing(sheet, monkeypatch, capsys):
    monkeypatch.setenv("USER_SYNC_SHEET_ID", "")
    assert main() == EXIT_REFUSED
    assert "USER_SYNC_SHEET_ID is not set" in capsys.readouterr().err
