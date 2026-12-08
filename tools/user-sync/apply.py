# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Brings the Keycloak accounts of an instance in step with the rows on stdin, once.

It runs on the VM, in a container from the backend's image on the compose network
(`apply-on-vm.sh` starts it), and takes the rows that `read_sheet.py` printed. It trusts none
of them: it runs with Keycloak's admin login, so it checks every row again. It imports nothing
from the backend, and reads its settings from the environment alone.
"""

import argparse
import json
import logging
import os
import sys
from collections.abc import Callable

from keycloak import KeycloakAdmin, KeycloakOpenIDConnection
from keycloak.exceptions import KeycloakError

from sync_rules import (
    EXIT_INCOMPLETE,
    EXIT_OK,
    EXIT_REFUSED,
    Account,
    Plan,
    Row,
    SheetError,
    disables_too_many,
    make_plan,
    parse_rows,
)

logger = logging.getLogger("user-sync")
#: For every line with a username. The log of the workflow run is public, so these lines go to
#: stderr, which `apply-on-vm.sh` sends to the journal of the VM.
details = logging.getLogger("user-sync.details")
#: Where a person finds the lines of `details`.
_DETAILS_HINT = "The usernames are in the journal of the VM: sudo journalctl -t manta-user-sync"

#: The group whose members are the accounts that a run may change.
GROUP = "sheet-managed"
#: The domain of each account's placeholder email. `.invalid` is reserved (RFC 2606), so no
#: mail can ever be delivered to it, and the sheet needs no personal data.
EMAIL_DOMAIN = "beta.manta.invalid"
_PAGE = 100
#: Up to this many usernames are looked up one by one. Above it, one listing of the realm
#: takes fewer calls.
_LOOKUP_LIMIT = 25
_REASON_MAX_LENGTH = 300
#: For one call to Keycloak, so that a Keycloak that does not answer ends the run.
_TIMEOUT_SECONDS = 30

_SETTINGS = (
    "KEYCLOAK_HOST",
    "KEYCLOAK_PORT",
    "KEYCLOAK_REALM",
    "KEYCLOAK_ADMIN_USERNAME",
    "KEYCLOAK_ADMIN_PASSWORD",
)


class SettingsError(ValueError):
    """The environment lacks a setting that the connection to Keycloak needs."""


class KeycloakDirectory:
    """The accounts of one realm.

    A managed account is a member of the group `GROUP`, which `create` makes before the first
    account, so a run that changes nothing writes nothing. Nothing else puts an account in
    that group, so the admin user, guests and accounts made by hand are never managed.
    """

    def __init__(self, admin: KeycloakAdmin) -> None:
        self._admin = admin
        self._group_id: str | None = None

    def _find_group(self) -> str | None:
        """The id of the top-level group, or None while the realm has none of that name."""
        if self._group_id is None:
            for group in self._admin.get_groups({"search": GROUP, "exact": "true"}):
                if group["name"] == GROUP:
                    self._group_id = group["id"]
        return self._group_id

    def managed_accounts(self) -> list[Account]:
        group_id = self._find_group()
        if group_id is None:
            return []
        members = _all_pages(lambda page: self._admin.get_group_members(group_id, page))
        return [_account(user, managed=True) for user in members]

    def unmanaged_accounts(self, usernames: list[str]) -> list[Account]:
        """The accounts that have one of `usernames`, as unmanaged ones: callers pass only
        usernames that `managed_accounts` did not return."""
        if len(usernames) <= _LOOKUP_LIMIT:
            found = [self._find(username) for username in usernames]
            return [account for account in found if account is not None]
        wanted = set(usernames)
        users = _all_pages(
            lambda page: self._admin.get_users({**page, "briefRepresentation": "true"})
        )
        return [_account(user, managed=False) for user in users if user["username"] in wanted]

    def _find(self, username: str) -> Account | None:
        users = self._admin.get_users({"username": username, "exact": "true"})
        return _account(users[0], managed=False) if users else None

    def create(self, row: Row) -> None:
        if self._find_group() is None:
            self._group_id = self._admin.create_group({"name": GROUP})
        self._admin.create_user(
            {
                "username": row.username,
                "email": f"{row.username}@{EMAIL_DOMAIN}",
                "emailVerified": True,
                "enabled": True,
                "groups": [f"/{GROUP}"],
                "credentials": [{"type": "password", "value": row.password, "temporary": False}],
            },
            exist_ok=False,
        )

    def set_enabled(self, account: Account, enabled: bool) -> None:
        # Keycloak replaces the user with the body it gets, so a body without them would clear
        # the username's email.
        user = self._admin.get_user(account.id)
        self._admin.update_user(account.id, {**user, "enabled": enabled})

    def set_password(self, account: Account, password: str) -> None:
        self._admin.set_user_password(account.id, password, temporary=False)


def _all_pages(fetch: Callable[[dict], list[dict]]) -> list[dict]:
    """Every item of a listing that Keycloak returns `_PAGE` at a time."""
    items: list[dict] = []
    while True:
        page = fetch({"first": len(items), "max": _PAGE})
        items += page
        if len(page) < _PAGE:
            return items


def _account(user: dict, *, managed: bool) -> Account:
    return Account(
        id=user["id"], username=user["username"], enabled=user["enabled"], managed=managed
    )


def sync(
    rows: list[Row],
    directory: KeycloakDirectory,
    *,
    dry_run: bool = False,
    allow_mass_disable: bool = False,
) -> int:
    """Brings the accounts in step with the rows, and returns the exit code of the run."""
    accounts = _accounts(rows, directory)
    plan = make_plan(rows, accounts)
    logger.info(
        "The sheet has %d rows, and Keycloak has %d managed accounts",
        len(rows),
        sum(1 for account in accounts.values() if account.managed),
    )

    if not allow_mass_disable and disables_too_many(plan, accounts):
        logger.error(
            "The sheet disables %d accounts, more than a tenth of the enabled ones, so nothing "
            "was changed. If the sheet is right, run once with --allow-mass-disable.",
            len(plan.disable),
        )
        return EXIT_REFUSED

    for username in plan.conflicts:
        details.error(
            "'%s' is in the sheet, and an account the sheet does not manage has that username. "
            "Give the row another username.",
            username,
        )
    for username in plan.orphans:
        details.error(
            "The managed account '%s' has no row in the sheet, so it was left as it is. "
            "Put its row back, with status disabled to turn the account off.",
            username,
        )

    if dry_run:
        _report(plan, "A dry run applies none of them.")
        return EXIT_OK if plan.complete else EXIT_INCOMPLETE
    refused = _apply(plan, directory)
    _report(plan, f"Keycloak refused {refused} of them and the run applied the others.")
    return EXIT_OK if plan.complete and not refused else EXIT_INCOMPLETE


def _accounts(rows: list[Row], directory: KeycloakDirectory) -> dict[str, Account]:
    """Every managed account, and every other account with the username of a row."""
    accounts = {account.username: account for account in directory.managed_accounts()}
    unmatched = [row.username for row in rows if row.username not in accounts]
    for other in directory.unmanaged_accounts(unmatched):
        accounts[other.username] = other
    return accounts


def _apply(plan: Plan, directory: KeycloakDirectory) -> int:
    """Applies the plan, and returns how many of its changes Keycloak refused.

    The changes that take access away come first, and each password before the account it
    belongs to is enabled. A refused change is logged and the others still apply, so one row
    with a password that the realm rejects holds back no other row. An account whose password
    was refused stays disabled, because enabling it would open it with the password that the
    sheet has replaced.
    """
    refused = 0
    old_password: set[str] = set()
    for account in plan.disable:
        refused += not _change(
            "disable", account.username, lambda a=account: directory.set_enabled(a, False)
        )
    for account, row in plan.set_password:
        done = _change(
            "set the password of",
            account.username,
            lambda a=account, r=row: directory.set_password(a, r.password),
            password=row.password,
        )
        if not done:
            refused += 1
            old_password.add(account.username)
    for account in plan.enable:
        if account.username in old_password:
            details.error("Left '%s' disabled, because its password was not set", account.username)
            continue
        refused += not _change(
            "enable", account.username, lambda a=account: directory.set_enabled(a, True)
        )
    for row in plan.create:
        refused += not _change(
            "create", row.username, lambda r=row: directory.create(r), password=row.password
        )
    return refused


def _change(verb: str, username: str, call: Callable[[], None], *, password: str = "") -> bool:
    """Makes one change and logs it, and returns whether Keycloak accepted it."""
    try:
        call()
    except KeycloakError as error:
        details.error(
            "Keycloak did not %s '%s' (%s). The other changes still apply, and the next run "
            "tries this one again.",
            verb,
            username,
            _reason(error, password),
        )
        return False
    details.info("Applied: %s '%s'", verb, username)
    return True


def _reason(error: KeycloakError, password: str) -> str:
    """Keycloak's own message, cut short, and without the password in case Keycloak quoted
    the request back."""
    reason = str(error)
    if password:
        reason = reason.replace(password, "<password>")
    return reason[:_REASON_MAX_LENGTH]


def _report(plan: Plan, outcome: str) -> None:
    logger.info(
        "The sheet asks for %d accounts to create, %d to enable, %d to disable, and %d "
        "passwords to set. %s %d rows conflict and %d accounts have no row. " + _DETAILS_HINT,
        len(plan.create),
        len(plan.enable),
        len(plan.disable),
        len(plan.set_password),
        outcome,
        len(plan.conflicts),
        len(plan.orphans),
    )


def read_rows(text: str) -> list[Row]:
    """The rows that `read_sheet.py` printed, checked again.

    Raises `SheetError` without quoting the text, which contains every password.
    """
    try:
        cells = json.loads(text)
    except ValueError as error:
        raise SheetError("stdin is not the JSON that read_sheet.py prints.") from error
    is_table = isinstance(cells, list) and all(
        isinstance(row, list) and all(isinstance(cell, str) for cell in row) for row in cells
    )
    if not is_table:
        raise SheetError("stdin is not the list of rows that read_sheet.py prints.")
    return parse_rows(cells)


def keycloak_admin() -> KeycloakAdmin:
    """A connection with the settings the backend uses. The admin user is in the master realm,
    and its calls go to the realm of the instance."""
    missing = [name for name in _SETTINGS if not os.environ.get(name)]
    if missing:
        raise SettingsError(
            f"the environment has no {', '.join(missing)}. Start the script with "
            "apply-on-vm.sh, which copies them from the backend's container."
        )
    return KeycloakAdmin(
        connection=KeycloakOpenIDConnection(
            server_url=f"http://{os.environ['KEYCLOAK_HOST']}:{os.environ['KEYCLOAK_PORT']}",
            realm_name=os.environ["KEYCLOAK_REALM"],
            user_realm_name="master",
            username=os.environ["KEYCLOAK_ADMIN_USERNAME"],
            password=os.environ["KEYCLOAK_ADMIN_PASSWORD"],
            timeout=_TIMEOUT_SECONDS,
        )
    )


def _log_usernames_to_stderr_only() -> None:
    """Sends the lines of `details` to stderr and every other line to stdout."""
    public = logging.StreamHandler(sys.stdout)
    public.addFilter(lambda record: record.name != details.name)
    private = logging.StreamHandler(sys.stderr)
    private.addFilter(lambda record: record.name == details.name)
    logging.basicConfig(
        level=logging.INFO, format="%(levelname)s %(message)s", handlers=[public, private]
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="apply.py", description=__doc__)
    parser.add_argument("--dry-run", action="store_true", help="log the changes, make none")
    parser.add_argument(
        "--allow-mass-disable",
        action="store_true",
        help="disable accounts even when the sheet disables more than the limit",
    )
    args = parser.parse_args(argv)
    _log_usernames_to_stderr_only()
    # At INFO the HTTP client logs a line for every call, which hide the changes.
    logging.getLogger("httpx").setLevel(logging.WARNING)

    try:
        logger.info("Started on the VM, and reading the rows from stdin")
        rows = read_rows(sys.stdin.read())
        directory = KeycloakDirectory(keycloak_admin())
    except (SheetError, SettingsError) as error:
        logger.error("Nothing was changed, because %s", error)
        return EXIT_REFUSED
    try:
        return sync(
            rows, directory, dry_run=args.dry_run, allow_mass_disable=args.allow_mass_disable
        )
    except KeycloakError as error:
        logger.error(
            "The run stopped while it read the accounts from Keycloak (%s). Check that "
            "Keycloak is running on this VM.",
            _reason(error, os.environ.get("KEYCLOAK_ADMIN_PASSWORD", "")),
        )
        return EXIT_INCOMPLETE


if __name__ == "__main__":
    sys.exit(main())
