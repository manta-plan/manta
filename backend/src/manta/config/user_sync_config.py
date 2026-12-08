# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import os

from dotenv import load_dotenv


def user_sync_script_url() -> str | None:
    """The Apps Script web app that returns the users in the Google Sheet. Unset means the
    instance takes no accounts from a sheet."""
    load_dotenv()
    return os.environ.get("USER_SYNC_SCRIPT_URL") or None


def user_sync_script_secret() -> str:
    """The secret the script checks before it returns the users. Comes from the environment,
    never the repo. Unset, it is empty, and the script refuses it."""
    load_dotenv()
    return os.environ.get("USER_SYNC_SCRIPT_SECRET", "")
