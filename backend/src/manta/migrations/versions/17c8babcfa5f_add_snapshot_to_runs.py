# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""add snapshot to runs

Revision ID: 17c8babcfa5f
Revises: d7e2b9a41c63
Create Date: 2026-12-07 12:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = "17c8babcfa5f"
down_revision: str | Sequence[str] | None = "d7e2b9a41c63"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_CHECK = "ck_runs_prefect_flow_run_id_xor_snapshot"


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column(
        "runs", sa.Column("snapshot", postgresql.JSONB(astext_type=sa.Text()), nullable=True)
    )
    op.alter_column("runs", "prefect_flow_run_id", existing_type=sa.Uuid(), nullable=True)
    op.create_check_constraint(
        _CHECK, "runs", "(prefect_flow_run_id IS NULL) <> (snapshot IS NULL)"
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.execute("DELETE FROM runs WHERE snapshot IS NOT NULL")
    op.drop_constraint(_CHECK, "runs", type_="check")
    op.alter_column("runs", "prefect_flow_run_id", existing_type=sa.Uuid(), nullable=False)
    op.drop_column("runs", "snapshot")
