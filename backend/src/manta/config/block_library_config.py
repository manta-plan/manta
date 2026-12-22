# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import os
from functools import lru_cache

from dotenv import load_dotenv
from playbook.blocks import Catalogue, known_catalogue
from playbook.playbooks import PlaybookDoc, known_playbooks


class NoBlockLibraryError(Exception):
    """Raised when `MANTA_BLOCK_SOURCES` names no block library."""


def block_libraries() -> list[str]:
    """The block libraries whose blocks and playbooks the backend offers.

    They are the comma-separated module names in `MANTA_BLOCK_SOURCES`.

    Raises:
        NoBlockLibraryError: If `MANTA_BLOCK_SOURCES` names none.
    """
    load_dotenv()
    raw = os.environ.get("MANTA_BLOCK_SOURCES", "")
    libraries = [part.strip() for part in raw.split(",") if part.strip()]
    if not libraries:
        raise NoBlockLibraryError(
            "MANTA_BLOCK_SOURCES names no block library, so the backend has no blocks "
            "or playbooks to offer. Set it, e.g. to playbook_library"
        )
    return libraries


@lru_cache
def block_catalogue() -> Catalogue:
    """The merged catalogues of `block_libraries`, read once per process."""
    return known_catalogue(block_libraries())


@lru_cache
def block_playbooks() -> dict[str, PlaybookDoc]:
    """The playbooks of `block_libraries`, read once per process."""
    return known_playbooks(block_libraries())
