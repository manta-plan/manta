# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import os

from dotenv import load_dotenv

DEBUG_DOWNLOAD_LINK_SECONDS = 60
"""How long a link that `POST /v1/runs/{run_uuid}/steps/{step}/debug-files/link` returns
can be followed."""


def debug_download_secret() -> bytes:
    """The key the backend signs the links to debug files with. Anyone who has it can
    forge a link to any user's debug files, so a deployed instance sets its own."""
    load_dotenv()
    secret = os.environ["DEBUG_DOWNLOAD_SECRET"]
    if not secret:
        raise ValueError("DEBUG_DOWNLOAD_SECRET is empty")
    return secret.encode()
