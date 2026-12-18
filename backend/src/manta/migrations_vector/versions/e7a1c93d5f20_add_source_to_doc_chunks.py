# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""add source to doc_chunks

Revision ID: e7a1c93d5f20
Revises: c4e8f2a91b37
Create Date: 2026-12-14 12:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e7a1c93d5f20"
down_revision: str | Sequence[str] | None = "c4e8f2a91b37"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_OLD_UNIQUE = "doc_chunks_doc_path_chunk_index_key"
_NEW_UNIQUE = "doc_chunks_source_doc_path_chunk_index_key"


def upgrade() -> None:
    """Upgrade schema."""
    # Every chunk stored so far is of Manta's own docs, which the default marks.
    op.add_column(
        "doc_chunks",
        sa.Column("source", sa.String(), server_default="manta", nullable=False),
    )
    op.create_index("ix_doc_chunks_source", "doc_chunks", ["source"])
    # A PyPSA page and a Manta page can share a path, such as `user-guide/...`.
    op.drop_constraint(_OLD_UNIQUE, "doc_chunks", type_="unique")
    op.create_unique_constraint(_NEW_UNIQUE, "doc_chunks", ["source", "doc_path", "chunk_index"])


def downgrade() -> None:
    """Downgrade schema."""
    # Two sources can hold the same path, which the old constraint forbids.
    op.execute("DELETE FROM doc_chunks WHERE source <> 'manta'")
    op.drop_constraint(_NEW_UNIQUE, "doc_chunks", type_="unique")
    op.create_unique_constraint(_OLD_UNIQUE, "doc_chunks", ["doc_path", "chunk_index"])
    op.drop_index("ix_doc_chunks_source", table_name="doc_chunks")
    op.drop_column("doc_chunks", "source")
