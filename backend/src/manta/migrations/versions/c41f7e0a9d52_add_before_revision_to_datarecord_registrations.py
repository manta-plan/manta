# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""add before revision to datarecord session registrations

Revision ID: c41f7e0a9d52
Revises: 2bd0ff4e4231
Create Date: 2026-12-01 12:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "c41f7e0a9d52"
down_revision: str | Sequence[str] | None = "2bd0ff4e4231"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column(
        "datarecord_session_registrations",
        sa.Column("before_revision_uuid", postgresql.UUID(as_uuid=True), nullable=True),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column("datarecord_session_registrations", "before_revision_uuid")
