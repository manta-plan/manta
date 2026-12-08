# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from pathlib import Path

from alembic import command
from alembic.config import Config

_MIGRATIONS_DIR = Path(__file__).resolve().parent
_VECTOR_MIGRATIONS_DIR = _MIGRATIONS_DIR.parent / "migrations_vector"


def _upgrade(script_location: Path) -> None:
    config = Config()
    config.set_main_option("script_location", str(script_location))
    command.upgrade(config, "head")


def run_migrations() -> None:
    _upgrade(_MIGRATIONS_DIR)


def run_vector_migrations() -> None:
    """Migrates the vector database, which has its own revisions in migrations_vector/.

    Only `manta-ingest-docs` calls this, not the app's startup: the vector database
    can run on another host, and the app must start while that host is down."""
    _upgrade(_VECTOR_MIGRATIONS_DIR)
