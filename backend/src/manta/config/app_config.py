# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import os

from dotenv import load_dotenv


def app_host() -> str:
    load_dotenv()
    return os.environ.get("APP_HOST", "127.0.0.1")


def app_port() -> int:
    load_dotenv()
    return int(os.environ.get("APP_PORT", "8000"))


REQUEST_THREADS = 40
"""How many requests the backend works on at once, over all of its workers."""


def app_workers() -> int:
    """How many processes serve the backend. Python runs one thread of a process at a
    time, so each worker adds about one CPU core of capacity."""
    load_dotenv()
    return int(os.environ.get("APP_WORKERS", "1"))


def request_threads() -> int:
    """How many requests one worker works on at once: its share of `REQUEST_THREADS`,
    so the workers together open no more database connections than one process did."""
    return max(REQUEST_THREADS // app_workers(), 1)


def forwarded_allow_ips() -> str:
    # Peers whose X-Forwarded-For uvicorn trusts for the client address:
    # comma-separated IPs or networks. Only the reverse proxy in front of the
    # backend belongs here; any other peer could pick its own address.
    load_dotenv()
    return os.environ.get("FORWARDED_ALLOW_IPS", "127.0.0.1")


def image_tag() -> str | None:
    """The tag of the image this backend runs from, which a deployment sets to the commit
    it built from. A stack that builds its images locally has none."""
    return os.environ.get("IMAGE_TAG") or None
