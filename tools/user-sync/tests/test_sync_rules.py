# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import pytest

from sync_rules import Account, Row, SheetError, make_plan, parse_rows, to_cells

HEADER = ["id", "username", "password", "status"]


def test_rows_come_from_the_named_columns_in_any_order():
    rows = parse_rows(
        [
            ["Status", "ID", " Username ", "Password", "notes"],
            ["active", "1", "beta-0001", "pw-one", "first tester"],
            ["DISABLED", "2", "Beta-0002", "pw-two"],
        ]
    )
    assert rows == [
        Row("beta-0001", "active", "pw-one"),
        Row("beta-0002", "disabled", "pw-two"),
    ], "columns are found by header, and username and status are lower-cased"


def test_empty_rows_are_skipped():
    rows = parse_rows([HEADER, ["", " ", "", ""], [], ["3", "beta-0003", "", "disabled"]])
    assert rows == [Row("beta-0003", "disabled", "")], (
        "an empty row is skipped, and a disabled row needs no password"
    )


def test_a_row_shorter_than_the_header_has_empty_cells_at_its_end():
    header = ["username", "status", "password"]
    assert parse_rows([header, ["beta-0001", "disabled"]]) == [Row("beta-0001", "disabled", "")]
    with pytest.raises(SheetError, match="row 2: the row has no password"):
        parse_rows([header, ["beta-0001", "active"]])
    with pytest.raises(SheetError, match="row 2: the status is not active"):
        parse_rows([header, ["beta-0001"]])


@pytest.mark.parametrize("username", ["abc", "a.b", "beta-0001", "0_x-y.z", "a" * 64])
def test_a_username_that_makes_a_valid_email_is_accepted(username):
    assert parse_rows([HEADER, ["1", username, "pw", "active"]])[0].username == username


def test_a_password_keeps_its_characters():
    rows = parse_rows([HEADER, ["1", "beta-0001", " a:b,c ", "reset-password"]])
    assert rows == [Row("beta-0001", "reset-password", " a:b,c ")], "a password is taken as written"


def test_a_password_is_not_in_the_repr():
    assert "pw-one" not in repr(Row("beta-0001", "active", "pw-one"))


@pytest.mark.parametrize(
    ("cells", "message"),
    [
        ([], "the sheet is empty"),
        ([["username", "status"]], "no password column"),
        ([HEADER, ["1", "ab", "pw", "active"]], "row 2: the username is not one the sync accepts"),
        (
            [HEADER, ["1", "beta 1", "pw", "active"]],
            "row 2: the username is not one the sync accepts",
        ),
        ([HEADER, ["1", "abc.", "pw", "active"]], "row 2: the username is not"),
        ([HEADER, ["1", "a..b", "pw", "active"]], "row 2: the username is not"),
        ([HEADER, ["1", "a" * 65, "pw", "active"]], "row 2: the username is not"),
        (
            [HEADER, ["1", "beta-0001", "pw", "actve"]],
            "row 2: the status is not active",
        ),
        ([HEADER, ["1", "beta-0001", "", "active"]], "row 2: the row has no password"),
        ([HEADER, ["1", "beta-0001", "pw", ""]], "row 2: the status is not active"),
        (
            [HEADER, ["1", "beta-0001", "pw", "active"], [], ["2", "BETA-0001", "pw", "active"]],
            "row 4: the username is also in row 2",
        ),
    ],
)
def test_a_faulty_sheet_is_refused(cells, message):
    with pytest.raises(SheetError, match=message):
        parse_rows(cells)


def test_a_fault_never_quotes_the_cell_that_is_wrong():
    cells = [
        HEADER,
        ["1", "Wrong Column!x", "pw", "active"],
        ["2", "beta-0002", "pw", "Not&Status"],
    ]
    with pytest.raises(SheetError) as error:
        parse_rows(cells)
    assert "wrong column" not in str(error.value).lower(), "a password in the username column"
    assert "not&status" not in str(error.value).lower(), "a password in the status column"


def test_a_fault_names_the_row_and_not_the_user():
    cells = [HEADER, ["1", "beta-0001", "pw", "actve"], ["2", "beta-0001", "", "active"]]
    with pytest.raises(SheetError) as error:
        parse_rows(cells)
    assert "beta-0001" not in str(error.value), "the log of a workflow run is public"


def test_every_faulty_row_is_reported_at_once():
    with pytest.raises(SheetError) as error:
        parse_rows([HEADER, ["1", "x", "pw", "active"], ["2", "beta-0002", "pw", "gone"]])
    assert "row 2" in str(error.value) and "row 3" in str(error.value)
    assert "pw" not in str(error.value), "a message never contains a password"


def test_rows_survive_the_trip_from_the_runner_to_the_vm():
    rows = [Row("beta-0001", "active", " 0042 "), Row("beta-0002", "disabled", "")]
    assert parse_rows(to_cells(rows)) == rows, "apply.py reads what read_sheet.py printed"


def account(username: str, *, enabled: bool = True, managed: bool = True) -> Account:
    return Account(id=f"id-{username}", username=username, enabled=enabled, managed=managed)


def test_the_plan_has_each_kind_of_change():
    accounts = {
        a.username: a
        for a in [
            account("on"),
            account("off", enabled=False),
            account("reset", enabled=False),
            account("manta-admin", managed=False),
            account("no-row"),
        ]
    }
    rows = [
        Row("on", "disabled", ""),
        Row("off", "active", "pw"),
        Row("reset", "reset-password", "pw"),
        Row("new", "active", "pw"),
        Row("never-made", "disabled", ""),
        Row("manta-admin", "active", "pw"),
    ]
    plan = make_plan(rows, accounts)
    assert [a.username for a in plan.disable] == ["on"]
    assert [a.username for a in plan.enable] == ["off", "reset"]
    assert [a.username for a, _ in plan.set_password] == ["reset"]
    assert [r.username for r in plan.create] == ["new"], "a disabled row creates no account"
    assert plan.conflicts == ["manta-admin"]
    assert plan.orphans == ["no-row"]
    assert not plan.complete
