# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import os

from dotenv import load_dotenv


def ai_changes_enabled() -> bool:
    """Whether an AI may propose a change, which its user then accepts in Manta. Off unless
    set. Only `true` turns it on, so a typo can't."""
    load_dotenv()
    return os.environ.get("AI_CHANGES_ENABLED", "false").lower() == "true"
