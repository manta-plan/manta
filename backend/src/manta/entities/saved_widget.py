# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from sqlalchemy import ForeignKey, Text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from manta.entities.base import Base


class SavedWidget(Base):
    """A widget a project's owner saved to reuse across dashboards. Its `uuid` is
    chosen by the client."""

    __tablename__ = "saved_widgets"

    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    title: Mapped[str] = mapped_column(Text)
    content: Mapped[dict] = mapped_column(JSONB)
    """The widget document, opaque to the backend."""
