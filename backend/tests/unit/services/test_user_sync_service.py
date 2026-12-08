# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import fcntl
import json
import logging
import threading
from unittest.mock import MagicMock

import httpx2
import pytest
from keycloak.exceptions import KeycloakError

from manta import user_sync as cli
from manta.services import user_sync_service
from manta.services.user_sync_service import (
    EXIT_INCOMPLETE,
    EXIT_OK,
    EXIT_REFUSED,
    Account,
    Row,
    SheetError,
    parse_rows,
    read_script,
    sync,
)
from manta.user_sync import main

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
    rows = parse_rows([HEADER, ["", " ", "", ""], ["3", "beta-0003", "", "disabled"]])
    assert rows == [Row("beta-0003", "disabled", "")], (
        "an empty row is skipped, and a disabled row needs no password"
    )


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
            "row 2: the status of 'beta-0001' is not active",
        ),
        ([HEADER, ["1", "beta-0001", "", "active"]], "row 2: 'beta-0001' has no password"),
        ([HEADER, ["1", "beta-0001", "pw", ""]], "row 2: the status of 'beta-0001' is not active"),
        (
            [HEADER, ["1", "beta-0001", "pw", "active"], [], ["2", "BETA-0001", "pw", "active"]],
            "row 4: username 'beta-0001' is also in row 2",
        ),
    ],
)
def test_a_faulty_sheet_is_refused(cells, message):
    with pytest.raises(SheetError, match=message):
        parse_rows(cells)


def test_a_fault_never_quotes_the_cell_that_is_wrong():
    cells = [HEADER, ["1", "Hunter2!x", "pw", "active"], ["2", "beta-0002", "pw", "Tr0ub4dor&3"]]
    with pytest.raises(SheetError) as error:
        parse_rows(cells)
    assert "hunter2" not in str(error.value).lower(), "a password in the username column"
    assert "tr0ub4dor" not in str(error.value).lower(), "a password in the status column"


def test_every_faulty_row_is_reported_at_once():
    with pytest.raises(SheetError) as error:
        parse_rows([HEADER, ["1", "x", "pw", "active"], ["2", "beta-0002", "pw", "gone"]])
    assert "row 2" in str(error.value) and "row 3" in str(error.value)
    assert "pw" not in str(error.value), "a message never contains a password"


@pytest.fixture
def http(monkeypatch):
    http = MagicMock()
    client = MagicMock()
    client.__enter__.return_value = http
    monkeypatch.setattr(user_sync_service, "_http_client", lambda: client)
    return http


def test_read_script_sends_the_secret_and_returns_the_cells(http):
    http.post.return_value.json.return_value = {
        "ok": True,
        "values": [["username", "password", "status"], ["beta-0001", 1234, "active"]],
    }
    cells = read_script("https://script.example/exec", "shh")
    assert http.post.call_args.args == ("https://script.example/exec",)
    assert json.loads(http.post.call_args.kwargs["content"]) == {"secret": "shh"}
    assert parse_rows(cells) == [Row("beta-0001", "active", "1234")], (
        "a cell that arrives as a number is read as its text"
    )


@pytest.mark.parametrize(
    ("answer", "message"),
    [
        ({"ok": False, "error": "Forbidden"}, "refused the request \\(Forbidden\\)"),
        (["not", "an", "object"], "refused the request"),
        ({"ok": True}, "without the cells"),
        ({"ok": True, "values": [None]}, "without the cells"),
        ({"ok": True, "values": [["username", "password", "status"], ["beta-0001"]]}, "without"),
    ],
)
def test_read_script_refuses_an_answer_without_the_sheet(http, answer, message):
    http.post.return_value.json.return_value = answer
    with pytest.raises(SheetError, match=message):
        read_script("https://script.example/exec", "shh")


def test_read_script_reports_a_script_it_cannot_reach(http):
    http.post.side_effect = httpx2.ConnectError("no route")
    with pytest.raises(SheetError, match="did not answer with the sheet \\(ConnectError\\)") as e:
        read_script("https://script.example/exec", "shh")
    assert "shh" not in str(e.value), "a message never contains the secret"


class FakeDirectory:
    """Accounts in memory, with the passwords a run set."""

    def __init__(self, *accounts: Account) -> None:
        self.accounts = {account.username: account for account in accounts}
        self.passwords: dict[str, str] = {}

    def managed_accounts(self) -> list[Account]:
        return [account for account in self.accounts.values() if account.managed]

    def find(self, username: str) -> Account | None:
        return self.accounts.get(username)

    def create(self, row: Row) -> None:
        assert row.username not in self.accounts, "an account is created once"
        self.accounts[row.username] = Account(
            id=f"id-{row.username}", username=row.username, enabled=True, managed=True
        )
        self.passwords[row.username] = row.password

    def set_enabled(self, account: Account, enabled: bool) -> None:
        self.accounts[account.username] = Account(
            id=account.id, username=account.username, enabled=enabled, managed=account.managed
        )

    def set_password(self, account: Account, password: str) -> None:
        self.passwords[account.username] = password

    def enabled(self) -> set[str]:
        return {account.username for account in self.accounts.values() if account.enabled}


def account(username: str, *, enabled: bool = True, managed: bool = True) -> Account:
    return Account(id=f"id-{username}", username=username, enabled=enabled, managed=managed)


def row(username: str, status: str = "active", phrase: str = "pw") -> Row:
    return Row(username, status, phrase)


def test_a_new_row_creates_an_account_with_its_password():
    directory = FakeDirectory()
    assert sync([row("beta-0001", "active", "first")], directory) == EXIT_OK
    assert directory.enabled() == {"beta-0001"}
    assert directory.passwords == {"beta-0001": "first"}


def test_a_second_run_changes_nothing():
    directory = FakeDirectory()
    rows = [row("beta-0001", "active", "first")]
    sync(rows, directory)
    directory.passwords.clear()
    assert sync(rows, directory) == EXIT_OK
    assert directory.passwords == {}, "an active row sets the password only when it creates"


def test_a_new_password_in_an_active_row_is_ignored():
    directory = FakeDirectory(account("beta-0001"))
    sync([row("beta-0001", "active", "typo")], directory)
    assert directory.passwords == {}, "only reset-password changes the password of an account"


def test_reset_password_sets_the_password_on_every_run():
    directory = FakeDirectory(account("beta-0001", enabled=False))
    sync([row("beta-0001", "reset-password", "new")], directory)
    assert directory.passwords == {"beta-0001": "new"}
    assert directory.enabled() == {"beta-0001"}, "a reset also enables the account"


def test_a_failed_reset_leaves_a_disabled_account_disabled(monkeypatch):
    directory = FakeDirectory(account("beta-0001", enabled=False))

    def fail(account, password):
        raise KeycloakError("unreachable")

    monkeypatch.setattr(directory, "set_password", fail)
    with pytest.raises(KeycloakError):
        sync([row("beta-0001", "reset-password", "new")], directory)
    assert directory.enabled() == set(), "the password is set before the account is enabled"


def test_a_failed_create_does_not_hold_back_a_disable(monkeypatch):
    directory = FakeDirectory(account("beta-0001"))

    def fail(row):
        raise KeycloakError("rejected")

    monkeypatch.setattr(directory, "create", fail)
    with pytest.raises(KeycloakError):
        sync([row("beta-0001", "disabled"), row("beta-0002")], directory)
    assert directory.enabled() == set(), "accounts are disabled before any is created"


def test_disabled_turns_an_account_off_and_active_turns_it_on_again():
    directory = FakeDirectory(account("beta-0001"))
    sync([row("beta-0001", status="disabled")], directory)
    assert directory.enabled() == set()
    sync([row("beta-0001")], directory)
    assert directory.enabled() == {"beta-0001"}
    assert directory.passwords == {}, "enabling an account keeps its password"


def test_a_disabled_row_without_an_account_creates_nothing():
    directory = FakeDirectory()
    assert sync([row("beta-0001", status="disabled")], directory) == EXIT_OK
    assert directory.accounts == {}


def test_an_unmanaged_account_is_never_changed(caplog):
    directory = FakeDirectory(account("manta-admin", managed=False))
    code = sync(
        [row("manta-admin", status="disabled"), row("beta-0001")],
        directory,
    )
    assert code == EXIT_INCOMPLETE
    assert directory.enabled() == {"manta-admin", "beta-0001"}, "the other rows still apply"
    assert "'manta-admin' is in the sheet" in caplog.text


def test_a_managed_account_without_a_row_is_reported_and_kept(caplog):
    directory = FakeDirectory(account("beta-0001"), account("beta-0002"))
    assert sync([row("beta-0001")], directory) == EXIT_INCOMPLETE
    assert directory.enabled() == {"beta-0001", "beta-0002"}
    assert "'beta-0002' has no row" in caplog.text


def test_unmanaged_accounts_outside_the_sheet_are_not_orphans():
    directory = FakeDirectory(
        account("manta-admin", managed=False), account("guest-1", managed=False)
    )
    assert sync([row("beta-0001")], directory) == EXIT_OK


def many(count: int) -> list[str]:
    return [f"beta-{number:04d}" for number in range(count)]


def test_a_sheet_that_disables_too_many_accounts_changes_nothing(caplog):
    names = many(40)
    directory = FakeDirectory(*(account(name) for name in names))
    rows = [row(name, status="disabled") for name in names[:6]] + [row(n) for n in names[6:]]
    rows.append(row("beta-new"))
    assert sync(rows, directory) == EXIT_REFUSED
    assert directory.enabled() == set(names), "no account is disabled, and none is created"
    assert "--allow-mass-disable" in caplog.text


def test_allow_mass_disable_applies_the_sheet():
    names = many(40)
    directory = FakeDirectory(*(account(name) for name in names))
    rows = [row(name, status="disabled") for name in names[:6]] + [row(n) for n in names[6:]]
    assert sync(rows, directory, allow_mass_disable=True) == EXIT_OK
    assert directory.enabled() == set(names[6:])


@pytest.mark.parametrize(("total", "disabled"), [(40, 4), (5, 5), (100, 10)])
def test_a_few_disabled_accounts_are_within_the_limit(total, disabled):
    names = many(total)
    directory = FakeDirectory(*(account(name) for name in names))
    rows = [row(n, status="disabled") for n in names[:disabled]] + [
        row(n) for n in names[disabled:]
    ]
    assert sync(rows, directory) == EXIT_OK
    assert len(directory.enabled()) == total - disabled


def test_a_dry_run_changes_nothing_and_logs_no_password(caplog):
    caplog.set_level(logging.INFO)
    directory = FakeDirectory(account("beta-0001"))
    rows = [row("beta-0001", status="disabled"), row("beta-0002", "active", "s3cret-value")]
    assert sync(rows, directory, dry_run=True) == EXIT_OK
    assert directory.enabled() == {"beta-0001"} and directory.passwords == {}
    assert "1 accounts would be created" in caplog.text
    assert "s3cret-value" not in caplog.text


def test_a_run_logs_usernames_and_no_password(caplog):
    caplog.set_level(logging.INFO)
    sync([row("beta-0001", "active", "s3cret-value")], FakeDirectory())
    assert "Created 'beta-0001'" in caplog.text
    assert "s3cret-value" not in caplog.text


@pytest.fixture
def directory(monkeypatch):
    """Stands in for Keycloak in a run that `main` starts."""
    fake = FakeDirectory()
    monkeypatch.setattr(cli, "get_keycloak_admin", lambda: None)
    monkeypatch.setattr(cli, "KeycloakDirectory", lambda admin: fake)
    return fake


@pytest.fixture
def script(monkeypatch):
    """Stands in for the Apps Script: the cells it returns, and the calls it got."""
    monkeypatch.setenv("USER_SYNC_SCRIPT_URL", "https://script.example/exec")
    monkeypatch.setenv("USER_SYNC_SCRIPT_SECRET", "shh")
    script = {"cells": [["username", "password", "status"]], "calls": []}

    def read_script(url, secret):
        script["calls"].append((url, secret))
        return script["cells"]

    monkeypatch.setattr(cli, "read_script", read_script)
    return script


class _TimerStoppedError(Exception):
    """Ends the timer of `main` at its first pause."""


@pytest.fixture
def one_pass(monkeypatch):
    def stop(_seconds):
        raise _TimerStoppedError

    monkeypatch.setattr(cli.time, "sleep", stop)


def test_main_without_a_script_address_idles_and_syncs_nothing(
    monkeypatch, caplog, directory, one_pass
):
    caplog.set_level(logging.INFO)
    monkeypatch.setenv("USER_SYNC_SCRIPT_URL", "")
    monkeypatch.setattr(cli, "read_script", lambda url, secret: pytest.fail("no sheet is read"))
    with pytest.raises(_TimerStoppedError):
        main([])
    assert "USER_SYNC_SCRIPT_URL is not set" in caplog.text
    assert directory.accounts == {}


def test_main_on_the_timer_runs_before_its_first_pause(directory, script, one_pass):
    script["cells"].append(["beta-0001", "first", "active"])
    with pytest.raises(_TimerStoppedError):
        main([])
    assert directory.enabled() == {"beta-0001"}


def test_main_once_applies_the_users_of_the_script(directory, script):
    script["cells"].append(["beta-0001", "first", "active"])
    assert main(["--once"]) == EXIT_OK
    assert script["calls"] == [("https://script.example/exec", "shh")]
    assert directory.passwords == {"beta-0001": "first"}


def test_main_once_without_a_script_address_changes_nothing(monkeypatch, directory):
    monkeypatch.setenv("USER_SYNC_SCRIPT_URL", "")
    assert main(["--once"]) == EXIT_REFUSED


def test_main_once_refuses_a_faulty_sheet(directory, script, caplog):
    script["cells"].append(["beta-0001", "first", "actve"])
    assert main(["--once"]) == EXIT_REFUSED
    assert "row 2: the status of 'beta-0001' is not active" in caplog.text
    assert directory.accounts == {}


def test_a_keycloak_error_ends_the_run_and_not_the_process(directory, script, monkeypatch):
    script["cells"].append(["beta-0001", "first", "active"])

    def fail(row):
        raise KeycloakError("unreachable")

    monkeypatch.setattr(directory, "create", fail)
    assert main(["--once"]) == EXIT_INCOMPLETE


def test_a_run_waits_for_a_run_in_another_process(directory, script, tmp_path, monkeypatch):
    monkeypatch.setattr(cli, "_LOCK_FILE", tmp_path / "lock")
    script["cells"].append(["beta-0001", "first", "active"])
    # A second open file holds the lock as another process would.
    with (tmp_path / "lock").open("w") as other:
        fcntl.flock(other, fcntl.LOCK_EX)
        run = threading.Thread(target=main, args=(["--once"],))
        run.start()
        run.join(timeout=0.3)
        assert script["calls"] == [], "the sheet is not read while another run holds the lock"
    run.join(timeout=5)
    assert directory.enabled() == {"beta-0001"}
