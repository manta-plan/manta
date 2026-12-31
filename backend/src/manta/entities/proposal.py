# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from datetime import datetime
from enum import StrEnum
from uuid import UUID

from sqlalchemy import DateTime, ForeignKey, Text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from manta.entities.base import Base


class ProposalKind(StrEnum):
    START_RUN = "start_run"
    CREATE_DASHBOARD = "create_dashboard"


class ProposalSource(StrEnum):
    RAI = "rai"
    MCP = "mcp"


class ProposalStatus(StrEnum):
    """`EXPIRED` is never stored: it is what a pending proposal past `expires_at` reads as."""

    PENDING = "pending"
    APPLYING = "applying"
    ACCEPTED = "accepted"
    REJECTED = "rejected"
    FAILED = "failed"
    EXPIRED = "expired"


class Proposal(Base):
    """A change that an AI proposed. Nothing happens until its user accepts it in Manta."""

    __tablename__ = "proposals"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    project_id: Mapped[int] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    kind: Mapped[str]
    source: Mapped[str]
    source_name: Mapped[str | None]
    """The name of the personal token an outside assistant showed. None for Rai."""
    payload: Mapped[dict] = mapped_column(JSONB)
    """The whole change, as the user sees it and as it is applied. Never edited."""
    status: Mapped[str]
    """`applying` is committed before the change is applied, so a crash in between leaves
    it there and the change is never applied twice."""
    error: Mapped[str | None] = mapped_column(Text)
    """Why applying it failed, in words that are safe to show."""
    result_uuid: Mapped[UUID | None]
    """The run or the dashboard that accepting it made."""
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
