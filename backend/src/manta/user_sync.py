# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Brings the accounts of the instance in step with the users in the Google Sheet: once with
--once, otherwise again every 15 minutes. The work is in `manta.services.user_sync_service`."""

import argparse
import fcntl
import logging
import sys
import tempfile
import time
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from keycloak.exceptions import KeycloakError

from manta.config.keycloak_config import get_keycloak_admin
from manta.config.user_sync_config import user_sync_script_secret, user_sync_script_url
from manta.services.user_sync_service import (
    EXIT_INCOMPLETE,
    EXIT_REFUSED,
    KeycloakDirectory,
    SheetError,
    parse_rows,
    read_script,
    sync,
)

logger = logging.getLogger(__name__)

_INTERVAL_SECONDS = 900
_LOCK_FILE = Path(tempfile.gettempdir()) / "manta-user-sync.lock"


@contextmanager
def _one_run_at_a_time() -> Iterator[None]:
    """Waits until no other process is in a run, then holds that place.

    A run by hand (`docker exec … --once`) can start while the timer's run is between reading
    the sheet and applying it. Without the wait, the older reading could be applied last and
    undo a password that the newer one set.
    """
    with _LOCK_FILE.open("w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def run_once(args: argparse.Namespace) -> int:
    """One run, from reading the users to the exit code. A sheet or a Keycloak that cannot be
    used is logged and ends the run, so that the next run of a loop can succeed."""
    with _one_run_at_a_time():
        return _run(args)


def _run(args: argparse.Namespace) -> int:
    try:
        url = user_sync_script_url()
        if url is None:
            raise SheetError(
                "USER_SYNC_SCRIPT_URL is not set. Set it to the address of the script."
            )
        rows = parse_rows(read_script(url, user_sync_script_secret()))
    except SheetError as error:
        logger.error("Nothing was changed, because %s", error)
        return EXIT_REFUSED
    try:
        return sync(
            rows,
            KeycloakDirectory(get_keycloak_admin()),
            dry_run=args.dry_run,
            allow_mass_disable=args.allow_mass_disable,
        )
    except KeycloakError:
        logger.exception("The run stopped at a call to Keycloak, and the next run finishes it")
        return EXIT_INCOMPLETE


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m manta.user_sync", description=__doc__)
    parser.add_argument(
        "--once", action="store_true", help="run once and exit, instead of on a timer"
    )
    parser.add_argument("--dry-run", action="store_true", help="log the changes, make none")
    parser.add_argument(
        "--allow-mass-disable",
        action="store_true",
        help="disable accounts even when the sheet disables more than the limit",
    )
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s", stream=sys.stdout)
    # At INFO the HTTP client logs two lines for every run, which hide the changes.
    logging.getLogger("httpx2").setLevel(logging.WARNING)

    if args.once:
        return run_once(args)
    configured = user_sync_script_url() is not None
    if not configured:
        logger.info(
            "USER_SYNC_SCRIPT_URL is not set, so this instance takes no accounts from a sheet"
        )
    # Without a script the process idles instead of exiting: the deployed service restarts
    # whenever it exits, so that it also comes back after the VM reboots.
    while True:
        if configured:
            run_once(args)
        time.sleep(_INTERVAL_SECONDS)


if __name__ == "__main__":
    sys.exit(main())
