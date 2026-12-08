# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from sqlalchemy import ForeignKey, Text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from manta.entities.base import Base


class Dashboard(Base):
    """An Analyse dashboard of a project. Its `uuid` is chosen by the client."""

    __tablename__ = "dashboards"

    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(Text)
    content: Mapped[dict] = mapped_column(JSONB)
    """The dashboard document, opaque to the backend."""
    version: Mapped[int] = mapped_column(default=1)
    """Starts at 1 and grows by one with every save, for optimistic concurrency."""
