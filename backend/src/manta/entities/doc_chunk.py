# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from pgvector.sqlalchemy import Vector
from sqlalchemy import Computed, Index, Text, UniqueConstraint
from sqlalchemy.dialects.postgresql import TSVECTOR
from sqlalchemy.orm import Mapped, mapped_column

from manta.entities.base import VectorBase

MANTA_SOURCE = "manta"
PYPSA_SOURCE = "pypsa"

EMBEDDING_DIMENSIONS = 1024
"""The vector size requested from `gemini-embedding-2`. Another size needs a
migration, not only a re-embed, because the column type carries the size."""


class DocChunk(VectorBase):
    """One section of a public documentation page, with its embedding: a page of
    Manta's own docs or of the PyPSA documentation.

    Holds documentation only, never user data."""

    __tablename__ = "doc_chunks"
    __table_args__ = (
        UniqueConstraint("source", "doc_path", "chunk_index"),
        Index(
            "ix_doc_chunks_embedding",
            "embedding",
            postgresql_using="hnsw",
            postgresql_ops={"embedding": "vector_cosine_ops"},
        ),
        Index("ix_doc_chunks_tsv", "tsv", postgresql_using="gin"),
    )

    # Whose documentation the page is from: `manta` or `pypsa`.
    source: Mapped[str] = mapped_column(index=True, server_default=MANTA_SOURCE)
    # Path of the page within its documentation: below the docs folder for Manta,
    # e.g. `user-guide/concepts.md`, and below the version for PyPSA, e.g.
    # `user-guide/components/generators/`.
    doc_path: Mapped[str] = mapped_column(index=True)
    chunk_index: Mapped[int]
    # The headings above the chunk, e.g. `Concepts > Project`, shown in citations.
    heading_path: Mapped[str]
    # Where the section is, with the heading's anchor: `doc_path#anchor` for Manta,
    # and the full address on docs.pypsa.org for PyPSA.
    url: Mapped[str]
    # The docs section the page is in (`user-guide`, `design`, ...).
    kind: Mapped[str]
    content: Mapped[str] = mapped_column(Text)
    # Hash of the whole page: an unchanged page is not embedded again.
    content_hash: Mapped[str]
    # Vectors of two models cannot be compared, so a model change re-embeds the page.
    embedding_model: Mapped[str]
    embedding: Mapped[list[float]] = mapped_column(Vector(EMBEDDING_DIMENSIONS))
    # Full-text half of the hybrid search: exact terms such as `p_nom_opt` match
    # better lexically than by embedding.
    tsv: Mapped[str] = mapped_column(
        TSVECTOR, Computed("to_tsvector('english', content)", persisted=True)
    )
