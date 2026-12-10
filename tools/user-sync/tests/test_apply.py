# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import io
import json
import logging
from unittest.mock import MagicMock

import pytest
from keycloak.exceptions import KeycloakError, KeycloakPostError

import apply
from apply import KeycloakDirectory, main, sync
from sync_rules import EXIT_INCOMPLETE, EXIT_OK, EXIT_REFUSED, Account, Row


class FakeDirectory:
    """Accounts in memory, with the passwords a run set and the changes it made, in order."""

    def __init__(self, *accounts: Account) -> None:
        self.accounts = {account.username: account for account in accounts}
        self.passwords: dict[str, str] = {}
        self.changes: list[str] = []
        #: Usernames whose every change Keycloak refuses.
        self.refuses: set[str] = set()

    def managed_accounts(self) -> list[Account]:
        return [account for account in self.accounts.values() if account.managed]

    def unmanaged_accounts(self, usernames: list[str]) -> list[Account]:
        return [self.accounts[name] for name in usernames if name in self.accounts]

    def _check(self, username: str, password: str = "") -> None:
        if username in self.refuses:
            raise KeycloakPostError(f"policy not met by {password}", response_code=400)

    def create(self, row: Row) -> None:
        assert row.username not in self.accounts, "an account is created once"
        self._check(row.username, row.password)
        self.accounts[row.username] = Account(
            id=f"id-{row.username}", username=row.username, enabled=True, managed=True
        )
        self.passwords[row.username] = row.password
        self.changes.append(f"create {row.username}")

    def set_enabled(self, account: Account, enabled: bool) -> None:
        self._check(account.username)
        self.accounts[account.username] = Account(
            id=account.id, username=account.username, enabled=enabled, managed=account.managed
        )
        self.changes.append(f"{'enable' if enabled else 'disable'} {account.username}")

    def set_password(self, account: Account, password: str) -> None:
        self._check(account.username, password)
        self.passwords[account.username] = password
        self.changes.append(f"password {account.username}")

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
    directory.changes.clear()
    assert sync(rows, directory) == EXIT_OK
    assert directory.changes == [], "an active row sets the password only when it creates"


def test_a_new_password_in_an_active_row_is_ignored():
    directory = FakeDirectory(account("beta-0001"))
    sync([row("beta-0001", "active", "typo")], directory)
    assert directory.passwords == {}, "only reset-password changes the password of an account"


def test_reset_password_sets_the_password_on_every_run():
    directory = FakeDirectory(account("beta-0001", enabled=False))
    sync([row("beta-0001", "reset-password", "new")], directory)
    assert directory.passwords == {"beta-0001": "new"}
    assert directory.enabled() == {"beta-0001"}, "a reset also enables the account"


def test_changes_take_access_away_first_and_create_last():
    directory = FakeDirectory(
        account("to-disable"),
        account("to-reset", enabled=False),
        account("to-enable", enabled=False),
    )
    rows = [
        row("new"),
        row("to-enable"),
        row("to-reset", "reset-password"),
        row("to-disable", "disabled"),
    ]
    assert sync(rows, directory) == EXIT_OK
    assert directory.changes == [
        "disable to-disable",
        "password to-reset",
        "enable to-enable",
        "enable to-reset",
        "create new",
    ], "disable, then passwords, then enable, then create"


def test_a_refused_row_does_not_stop_the_others(caplog):
    caplog.set_level(logging.INFO)
    directory = FakeDirectory(account("beta-0001"))
    directory.refuses = {"beta-0002"}
    rows = [row("beta-0001", "disabled"), row("beta-0002"), row("beta-0003")]
    assert sync(rows, directory) == EXIT_INCOMPLETE, "a refused change makes the run incomplete"
    assert directory.enabled() == {"beta-0003"}, "the rows before and after it still apply"
    assert "Keycloak did not create 'beta-0002' (400: policy not met" in caplog.text
    assert "refused 1 of them" in caplog.text


def test_a_refused_reset_leaves_a_disabled_account_disabled(caplog):
    directory = FakeDirectory(account("beta-0001", enabled=False))
    directory.refuses = {"beta-0001"}
    assert sync([row("beta-0001", "reset-password", "new")], directory) == EXIT_INCOMPLETE
    assert directory.changes == [], "the account is not enabled with the password it had"
    assert "Left 'beta-0001' disabled" in caplog.text


def test_a_refused_change_logs_no_password(caplog):
    caplog.set_level(logging.INFO)
    directory = FakeDirectory(account("beta-0001"))
    directory.refuses = {"beta-0001", "beta-0002"}
    rows = [
        row("beta-0001", "reset-password", "phrase-one"),
        row("beta-0002", "active", "phrase-two"),
    ]
    sync(rows, directory)
    assert "<password>" in caplog.text, "Keycloak's message is logged with the password cut out"
    assert "phrase-one" not in caplog.text and "phrase-two" not in caplog.text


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
    code = sync([row("manta-admin", status="disabled"), row("beta-0001")], directory)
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
    rows = [row("beta-0001", status="disabled"), row("beta-0002", "active", "phrase-two")]
    assert sync(rows, directory, dry_run=True) == EXIT_OK
    assert directory.changes == []
    assert "1 accounts to create" in caplog.text and "A dry run applies none" in caplog.text
    assert "phrase-two" not in caplog.text


def test_a_run_logs_usernames_and_no_password(caplog):
    caplog.set_level(logging.INFO)
    sync([row("beta-0001", "active", "phrase-one")], FakeDirectory())
    assert "Applied: create 'beta-0001'" in caplog.text
    assert "phrase-one" not in caplog.text


def user(username: str) -> dict:
    return {"id": f"id-{username}", "username": username, "enabled": True}


def paged(users: list[dict]):
    """A Keycloak listing that returns the part of `users` its query asks for."""

    def fetch(*args):
        query = args[-1]
        return users[query["first"] : query["first"] + query["max"]]

    return fetch


@pytest.fixture
def admin():
    admin = MagicMock()
    admin.get_groups.return_value = [{"id": "group-id", "name": "sheet-managed"}]
    admin.get_group_members.side_effect = paged([])
    admin.get_users.side_effect = paged([])
    return admin


def test_a_run_without_changes_reads_the_group_and_nothing_else(admin):
    names = many(250)
    admin.get_group_members.side_effect = paged([user(name) for name in names])
    assert sync([row(name) for name in names], KeycloakDirectory(admin)) == EXIT_OK
    assert admin.get_group_members.call_count == 3, "250 members arrive in three pages"
    assert admin.get_users.call_count == 0, "no row is looked up one by one"
    assert len(admin.method_calls) == 4, "one call finds the group, and three read it"


def test_a_few_new_rows_are_looked_up_by_username(admin):
    admin.get_users.side_effect = None
    admin.get_users.return_value = []
    sync([row("beta-0001"), row("beta-0002")], KeycloakDirectory(admin), dry_run=True)
    assert [call.args[0]["username"] for call in admin.get_users.mock_calls] == [
        "beta-0001",
        "beta-0002",
    ]


def test_many_new_rows_are_checked_against_one_listing_of_the_realm(admin, caplog):
    admin.get_users.side_effect = paged([user("guest-1"), user("beta-0007")])
    code = sync([row(name) for name in many(40)], KeycloakDirectory(admin), dry_run=True)
    assert admin.get_users.call_count == 1, "one page holds the two users of the realm"
    assert code == EXIT_INCOMPLETE and "'beta-0007' is in the sheet" in caplog.text


def test_a_dry_run_does_not_create_the_group(admin):
    admin.get_groups.return_value = []
    admin.get_users.side_effect = None
    admin.get_users.return_value = []
    sync([row("beta-0001")], KeycloakDirectory(admin), dry_run=True)
    assert admin.create_group.call_count == 0 and admin.create_user.call_count == 0


def test_the_first_account_creates_the_group_and_joins_it(admin):
    admin.get_groups.return_value = []
    admin.get_users.side_effect = None
    admin.get_users.return_value = []
    sync([row("beta-0001"), row("beta-0002")], KeycloakDirectory(admin))
    assert admin.create_group.call_count == 1, "the group is created once"
    created = admin.create_user.call_args_list[0].args[0]
    assert created["groups"] == ["/sheet-managed"]
    assert created["email"] == "beta-0001@beta.manta.invalid"


@pytest.fixture
def directory(monkeypatch):
    """Stands in for Keycloak in a run that `main` starts."""
    fake = FakeDirectory()
    monkeypatch.setattr(apply, "keycloak_admin", lambda: None)
    monkeypatch.setattr(apply, "KeycloakDirectory", lambda admin: fake)
    return fake


def stdin(monkeypatch, cells) -> None:
    text = cells if isinstance(cells, str) else json.dumps(cells)
    monkeypatch.setattr("sys.stdin", io.StringIO(text))


COLUMNS = ["username", "password", "status"]


def test_main_applies_the_rows_on_stdin(directory, monkeypatch):
    stdin(monkeypatch, [COLUMNS, ["beta-0001", "0042", "active"]])
    assert main([]) == EXIT_OK
    assert directory.passwords == {"beta-0001": "0042"}


def test_main_keeps_usernames_off_stdout(directory, monkeypatch, capsys):
    monkeypatch.setattr(logging.root, "handlers", [])
    directory.accounts["manta-admin"] = account("manta-admin", managed=False)
    directory.accounts["beta-0009"] = account("beta-0009")
    stdin(monkeypatch, [COLUMNS, ["beta-0001", "first", "active"], ["manta-admin", "x", "active"]])
    assert main([]) == EXIT_INCOMPLETE
    out, err = capsys.readouterr()
    assert "1 accounts to create" in out and "journalctl -t manta-user-sync" in out
    for username in ("beta-0001", "beta-0009", "manta-admin"):
        assert username not in out, "stdout reaches the public log of the workflow run"
        assert username in err, "stderr reaches the journal of the VM"


def test_main_passes_its_flags_on(directory, monkeypatch):
    stdin(monkeypatch, [COLUMNS, ["beta-0001", "first", "active"]])
    assert main(["--dry-run"]) == EXIT_OK
    assert directory.accounts == {}


def test_main_checks_the_rows_again(directory, monkeypatch, caplog):
    stdin(monkeypatch, [COLUMNS, ["manta admin", "first", "active"]])
    assert main([]) == EXIT_REFUSED
    assert "row 2: the username is not one the sync accepts" in caplog.text
    assert directory.accounts == {}


@pytest.mark.parametrize("text", ["", "phrase-one", '{"rows": "phrase-one"}', '[["a", 1]]'])
def test_main_refuses_a_stdin_without_rows_and_does_not_quote_it(
    directory, monkeypatch, caplog, text
):
    stdin(monkeypatch, text)
    assert main([]) == EXIT_REFUSED
    assert "stdin is not" in caplog.text and "phrase-one" not in caplog.text


def test_main_names_the_settings_it_lacks(monkeypatch, caplog):
    stdin(monkeypatch, [COLUMNS])
    monkeypatch.setenv("KEYCLOAK_HOST", "keycloak")
    for name in ("KEYCLOAK_PORT", "KEYCLOAK_REALM", "KEYCLOAK_ADMIN_USERNAME"):
        monkeypatch.setenv(name, "x")
    monkeypatch.delenv("KEYCLOAK_ADMIN_PASSWORD", raising=False)
    assert main([]) == EXIT_REFUSED
    assert "the environment has no KEYCLOAK_ADMIN_PASSWORD" in caplog.text


def test_main_reports_a_keycloak_it_cannot_read(directory, monkeypatch, caplog):
    stdin(monkeypatch, [COLUMNS, ["beta-0001", "first", "active"]])

    def unreachable():
        raise KeycloakError("connection refused")

    monkeypatch.setattr(directory, "managed_accounts", unreachable)
    assert main([]) == EXIT_INCOMPLETE
    assert "stopped while it read the accounts from Keycloak (connection refused)" in caplog.text
