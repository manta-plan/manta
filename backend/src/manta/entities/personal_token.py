# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, false
from sqlalchemy.orm import Mapped, mapped_column

from manta.entities.base import Base


class PersonalToken(Base):
    """A credential a user made for an outside AI assistant. Only the MCP server
    accepts it."""

    __tablename__ = "personal_tokens"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str]
    token_hash: Mapped[str] = mapped_column(unique=True)
    """The SHA-256 of the token. The token itself is not stored."""
    token_end: Mapped[str]
    """The last characters of the token, by which its owner tells it from the others."""
    can_propose: Mapped[bool] = mapped_column(default=False, server_default=false())
    """Whether an assistant with this token may propose changes for the user to accept."""
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    """At most `LAST_USED_PRECISION` behind the token's last use."""
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
