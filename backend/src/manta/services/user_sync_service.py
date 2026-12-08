# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Keeps the Keycloak accounts of an instance in step with a list of users in a Google Sheet.

`read_script` and `parse_rows` read the users, `make_plan` compares them with the accounts,
`KeycloakDirectory` reads and changes the accounts, and `sync` is one run of all three. It runs
in a process of its own (`python -m manta.user_sync`), next to the backend and from its image.
"""

import json
import logging
import re
from dataclasses import dataclass, field

import httpx2
from keycloak import KeycloakAdmin

logger = logging.getLogger(__name__)

ACTIVE = "active"
DISABLED = "disabled"
RESET = "reset-password"
STATUSES = (ACTIVE, DISABLED, RESET)

COLUMNS = ("username", "password", "status")

_USERNAME = re.compile(r"[a-z0-9][a-z0-9_-]*(\.[a-z0-9_-]+)*")
#: A username is also the part before the @ of the account's placeholder email, which
#: Keycloak limits to this length.
_USERNAME_MAX_LENGTH = 64
_TIMEOUT_SECONDS = 30


class SheetError(ValueError):
    """The sheet cannot be used as it is. The message lists every row at fault."""


@dataclass(frozen=True)
class Row:
    """One user in the sheet. `password` is left out of the repr so it cannot reach a log."""

    username: str
    status: str
    password: str = field(repr=False)


def parse_rows(values: list[list[str]]) -> list[Row]:
    """Turns the cells of the sheet, header row first, into rows.

    A column other than `username`, `password` and `status` is ignored, and so is an empty row.
    Raises `SheetError` naming every faulty row by its number in the sheet, so that one run
    reports all of them.
    """
    if not values:
        raise SheetError(f"the sheet is empty. Give it a header row with {', '.join(COLUMNS)}.")
    header = [cell.strip().lower() for cell in values[0]]
    missing = [column for column in COLUMNS if column not in header]
    if missing:
        raise SheetError(
            f"the header row has no {', '.join(missing)} column. "
            f"Name the columns {', '.join(COLUMNS)}."
        )
    at = {column: header.index(column) for column in COLUMNS}

    rows: list[Row] = []
    faults: list[str] = []
    seen: dict[str, int] = {}
    for number, cells in enumerate(values[1:], start=2):
        if not any(cell.strip() for cell in cells):
            continue
        username, password, status = (cells[at[column]] for column in COLUMNS)
        username, status = username.strip().lower(), status.strip().lower()
        fault = _fault(username, password, status)
        if fault is None and username in seen:
            fault = f"username '{username}' is also in row {seen[username]}. Keep one of the rows."
        if fault is not None:
            faults.append(f"row {number}: {fault}")
            continue
        seen[username] = number
        rows.append(Row(username=username, status=status, password=password))
    if faults:
        raise SheetError("; ".join(faults))
    return rows


def _fault(username: str, password: str, status: str) -> str | None:
    """What is wrong with a row, as the rest of a sentence that starts 'row N: ', or None.

    It never quotes a cell that failed its check: a password pasted into the wrong column
    would otherwise reach the log.
    """
    if not (_USERNAME.fullmatch(username) and 3 <= len(username) <= _USERNAME_MAX_LENGTH):
        return (
            f"the username is not one the sync accepts. Write 3 to {_USERNAME_MAX_LENGTH} "
            "characters from a-z, 0-9, '.', '_' and '-', starting with a letter or a digit, "
            "with no '.' at the end or next to another '.'."
        )
    if status not in STATUSES:
        return f"the status of '{username}' is not {ACTIVE}, {DISABLED}, or {RESET}. Write one."
    if status != DISABLED and not password:
        return f"'{username}' has no password. Write one, or set its status to {DISABLED}."
    return None


def _http_client() -> httpx2.Client:
    # Apps Script answers a POST with a redirect to the result, so follow it.
    return httpx2.Client(timeout=_TIMEOUT_SECONDS, follow_redirects=True)


def read_script(url: str, secret: str) -> list[list[str]]:
    """The cells that the Apps Script web app of the sheet returns (source and setup:
    `tools/user-sync-apps-script`).

    Raises `SheetError` when the script cannot be reached or refuses the secret.
    """
    try:
        with _http_client() as http:
            response = http.post(
                url,
                # text/plain keeps this a "simple" request, which Apps Script accepts.
                content=json.dumps({"secret": secret}),
                headers={"Content-Type": "text/plain;charset=utf-8"},
            )
            response.raise_for_status()
            result = response.json()
    except (httpx2.HTTPError, ValueError) as error:
        raise SheetError(
            f"the Apps Script did not answer with the sheet ({type(error).__name__}). "
            "Check USER_SYNC_SCRIPT_URL and that the script is deployed as a web app."
        ) from error
    if not isinstance(result, dict) or not result.get("ok"):
        reason = result.get("error") if isinstance(result, dict) else None
        raise SheetError(
            f"the Apps Script refused the request ({reason or 'no reason given'}). "
            "Check that USER_SYNC_SCRIPT_SECRET is the SECRET property of the script."
        )
    values = result.get("values")
    if not _is_table(values):
        raise SheetError("the Apps Script answered without the cells of the sheet.")
    return [[str(cell) for cell in row] for row in values]


def _is_table(values: object) -> bool:
    """Whether `values` is a list of rows that all have as many cells as the first."""
    return (
        isinstance(values, list)
        and all(isinstance(row, list) for row in values)
        and len({len(row) for row in values}) <= 1
    )


#: The share of the enabled managed accounts that one run may disable.
MAX_DISABLE_FRACTION = 0.1
#: Below this many accounts a run may disable them all: a tenth of a short list is under one.
MASS_DISABLE_FLOOR = 5


@dataclass(frozen=True)
class Account:
    """A user in Keycloak. `managed` is whether the sheet may change it."""

    id: str
    username: str
    enabled: bool
    managed: bool


@dataclass
class Plan:
    """The changes of one run, and the rows and accounts it leaves alone and reports."""

    create: list[Row] = field(default_factory=list)
    enable: list[Account] = field(default_factory=list)
    disable: list[Account] = field(default_factory=list)
    set_password: list[tuple[Account, Row]] = field(default_factory=list)
    #: Usernames in the sheet that an account the sheet does not manage already has.
    conflicts: list[str] = field(default_factory=list)
    #: Managed accounts whose row is gone from the sheet.
    orphans: list[str] = field(default_factory=list)

    @property
    def complete(self) -> bool:
        """Whether the run can bring every row and every managed account in step."""
        return not self.conflicts and not self.orphans


def make_plan(rows: list[Row], accounts: dict[str, Account]) -> Plan:
    """Compares the sheet with Keycloak.

    `accounts` has, by username, every managed account and every account that has the username
    of a row. An account is never deleted: a row with status `disabled` disables it, and a
    managed account without a row is reported and kept as it is.
    """
    plan = Plan()
    for row in rows:
        account = accounts.get(row.username)
        if account is None:
            if row.status != DISABLED:
                plan.create.append(row)
        elif not account.managed:
            plan.conflicts.append(row.username)
        elif row.status == DISABLED:
            if account.enabled:
                plan.disable.append(account)
        else:
            if not account.enabled:
                plan.enable.append(account)
            if row.status == RESET:
                plan.set_password.append((account, row))
    in_sheet = {row.username for row in rows}
    plan.orphans = sorted(
        account.username
        for account in accounts.values()
        if account.managed and account.username not in in_sheet
    )
    return plan


def disables_too_many(plan: Plan, accounts: dict[str, Account]) -> bool:
    """Whether the plan disables more than a tenth of the enabled managed accounts, which a
    sheet that lost its rows or its status column would do."""
    enabled = sum(1 for account in accounts.values() if account.managed and account.enabled)
    return (
        len(plan.disable) > MASS_DISABLE_FLOOR
        and len(plan.disable) > MAX_DISABLE_FRACTION * enabled
    )


#: The group whose members are the accounts that a run may change.
GROUP = "sheet-managed"
#: The domain of each account's placeholder email. `.invalid` is reserved (RFC 2606), so no
#: mail can ever be delivered to it, and the sheet needs no personal data.
EMAIL_DOMAIN = "beta.manta.invalid"
_PAGE = 100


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
        accounts: list[Account] = []
        while True:
            page = self._admin.get_group_members(group_id, {"first": len(accounts), "max": _PAGE})
            accounts += [_account(user, managed=True) for user in page]
            if len(page) < _PAGE:
                return accounts

    def find(self, username: str) -> Account | None:
        """The account with exactly this username, as an unmanaged one: callers look up only
        usernames that `managed_accounts` did not return."""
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


def _account(user: dict, *, managed: bool) -> Account:
    return Account(
        id=user["id"], username=user["username"], enabled=user["enabled"], managed=managed
    )


EXIT_OK = 0
#: The run applied what it could, and left rows or accounts for a person to sort out.
EXIT_INCOMPLETE = 1
#: The run changed nothing: the sheet or the settings cannot be used.
EXIT_REFUSED = 2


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

    if not allow_mass_disable and disables_too_many(plan, accounts):
        logger.error(
            "The sheet disables %d accounts, more than a tenth of the enabled ones, so nothing "
            "was changed. If the sheet is right, run once with --allow-mass-disable.",
            len(plan.disable),
        )
        return EXIT_REFUSED

    for username in plan.conflicts:
        logger.error(
            "'%s' is in the sheet, and an account the sheet does not manage has that username. "
            "Give the row another username.",
            username,
        )
    for username in plan.orphans:
        logger.error(
            "The managed account '%s' has no row in the sheet, so it was left as it is. "
            "Put its row back, with status disabled to turn the account off.",
            username,
        )

    if dry_run:
        _report(plan, "would be")
    else:
        _apply(plan, directory)
        _report(plan, "were")
    return EXIT_OK if plan.complete else EXIT_INCOMPLETE


def _accounts(rows: list[Row], directory: KeycloakDirectory) -> dict[str, Account]:
    """Every managed account, and every other account with the username of a row."""
    accounts = {account.username: account for account in directory.managed_accounts()}
    for row in rows:
        if row.username not in accounts:
            other = directory.find(row.username)
            if other is not None:
                accounts[row.username] = other
    return accounts


def _apply(plan: Plan, directory: KeycloakDirectory) -> None:
    """Applies the changes that take access away first, and each password before the account
    it belongs to is enabled. A call that fails ends the run, so this order leaves no account
    enabled with a password the sheet has replaced, and no disable waiting behind a create."""
    for account in plan.disable:
        directory.set_enabled(account, False)
        logger.info("Disabled '%s'", account.username)
    for account, row in plan.set_password:
        directory.set_password(account, row.password)
        logger.info("Set the password of '%s'", account.username)
    for account in plan.enable:
        directory.set_enabled(account, True)
        logger.info("Enabled '%s'", account.username)
    for row in plan.create:
        directory.create(row)
        logger.info("Created '%s'", row.username)


def _report(plan: Plan, verb: str) -> None:
    logger.info(
        "%d accounts %s created, %d enabled, %d disabled, and %d given their password again. "
        "%d rows conflict and %d accounts have no row.",
        len(plan.create),
        verb,
        len(plan.enable),
        len(plan.disable),
        len(plan.set_password),
        len(plan.conflicts),
        len(plan.orphans),
    )
