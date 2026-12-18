# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import logging

logger = logging.getLogger(__name__)


def record_usage(event: str, **fields: str) -> None:
    """Logs one line that counts one use of the app, such as `usage event=login kind=guest`.

    The lines are there to be counted, so they must say nothing about who did it: no
    username, user ID, IP address, or ID or name of a project or a run. A field holds
    only a value from a short fixed list, such as the kind of a login or the ID of a
    library playbook.
    """
    details = "".join(f" {name}={value}" for name, value in fields.items())
    logger.info("usage event=%s%s", event, details)
