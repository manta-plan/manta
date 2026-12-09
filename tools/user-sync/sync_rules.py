# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The rules of the user sync, with no input or output: which rows of the sheet are accepted,
and which changes bring the accounts of an instance in step with them.

`read_sheet.py` checks the sheet with `parse_rows` on the GitHub runner, and `apply.py` checks
it again on the VM before it compares the rows with Keycloak through `make_plan`.
"""

import re
from dataclasses import dataclass, field

ACTIVE = "active"
DISABLED = "disabled"
RESET = "reset-password"
STATUSES = (ACTIVE, DISABLED, RESET)

COLUMNS = ("username", "password", "status")

_USERNAME = re.compile(r"[a-z0-9][a-z0-9_-]*(\.[a-z0-9_-]+)*")
#: A username is also the part before the @ of the account's placeholder email, which
#: Keycloak limits to this length.
_USERNAME_MAX_LENGTH = 64

EXIT_OK = 0
#: The run applied what it could, and left rows or accounts for a person to sort out.
EXIT_INCOMPLETE = 1
#: The run changed nothing: the sheet or the settings cannot be used.
EXIT_REFUSED = 2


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
    A row with fewer cells than the header has empty cells at its end, which is how the Sheets
    API returns it. Raises `SheetError` naming every faulty row by its number in the sheet, so
    that one run reports all of them.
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
        username, password, status = (_cell(cells, at[column]) for column in COLUMNS)
        username, status = username.strip().lower(), status.strip().lower()
        fault = _fault(username, password, status)
        if fault is None and username in seen:
            fault = f"the username is also in row {seen[username]}. Keep one of the rows."
        if fault is not None:
            faults.append(f"row {number}: {fault}")
            continue
        seen[username] = number
        rows.append(Row(username=username, status=status, password=password))
    if faults:
        raise SheetError("; ".join(faults))
    return rows


def _cell(cells: list[str], index: int) -> str:
    """The cell at `index`, or an empty one when the row ends before it."""
    return cells[index] if index < len(cells) else ""


def _fault(username: str, password: str, status: str) -> str | None:
    """What is wrong with a row, as the rest of a sentence that starts 'row N: ', or None.

    It quotes no cell, not even the username: the message reaches the log of the workflow
    run, which is public, and a password pasted into the wrong column would reach it too.
    """
    if not (_USERNAME.fullmatch(username) and 3 <= len(username) <= _USERNAME_MAX_LENGTH):
        return (
            f"the username is not one the sync accepts. Write 3 to {_USERNAME_MAX_LENGTH} "
            "characters from a-z, 0-9, '.', '_' and '-', starting with a letter or a digit, "
            "with no '.' at the end or next to another '.'."
        )
    if status not in STATUSES:
        return f"the status is not {ACTIVE}, {DISABLED}, or {RESET}. Write one."
    if status != DISABLED and not password:
        return f"the row has no password. Write one, or set its status to {DISABLED}."
    return None


def to_cells(rows: list[Row]) -> list[list[str]]:
    """The rows as cells that `parse_rows` accepts, header row first."""
    return [list(COLUMNS)] + [[row.username, row.password, row.status] for row in rows]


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
