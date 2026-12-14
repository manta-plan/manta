# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""add inputs and settings to runs

Revision ID: d7e2b9a41c63
Revises: c41f7e0a9d52
Create Date: 2026-12-03 15:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "d7e2b9a41c63"
down_revision: str | Sequence[str] | None = "c41f7e0a9d52"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_COLUMNS = ("inputs", "settings")


def upgrade() -> None:
    """Upgrade schema."""
    for column in _COLUMNS:
        # The default is only for the runs that exist already, whose inputs and
        # settings were never stored. A new run always gives both.
        op.add_column(
            "runs",
            sa.Column(
                column,
                postgresql.JSONB(astext_type=sa.Text()),
                server_default=sa.text("'{}'::jsonb"),
                nullable=False,
            ),
        )
        op.alter_column("runs", column, server_default=None)


def downgrade() -> None:
    """Downgrade schema."""
    for column in reversed(_COLUMNS):
        op.drop_column("runs", column)
