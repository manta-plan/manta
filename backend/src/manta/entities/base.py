# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import DateTime, func
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class _EntityColumns:
    """The columns every entity has, in the app database and the vector database."""

    id: Mapped[int] = mapped_column(primary_key=True)
    # `uuid` is the stable, public-safe reference; `id` stays internal (joins/FKs).
    uuid: Mapped[UUID] = mapped_column(unique=True, default=uuid4)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class Base(_EntityColumns, DeclarativeBase):
    """Entities of the app database."""

    __abstract__ = True


class VectorBase(_EntityColumns, DeclarativeBase):
    """Entities of the vector database (see vector_database_config.py). Its own
    metadata, so the app database's migrations never create or drop these tables."""

    __abstract__ = True
