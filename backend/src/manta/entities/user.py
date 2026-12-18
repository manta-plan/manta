# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from datetime import datetime

from sqlalchemy import DateTime, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from manta.entities.base import Base


class User(Base):
    __tablename__ = "users"
    # Assumes a single IdP for now; if that changes, idp_subject alone is not
    # globally unique and this needs to go back to a separate credentials table.
    __table_args__ = (UniqueConstraint("idp_subject", "idp_source"),)

    # A cached copy of the IdP's `preferred_username` claim - not an identity
    # key (that's idp_subject) and not guaranteed unique or stable: the IdP
    # can rename a user, and our copy follows on their next login or token refresh.
    username: Mapped[str]
    # the openid connect subject that authenticates to this user
    idp_subject: Mapped[str]
    # the openid connect source that authenticates to this user
    idp_source: Mapped[str]
    # TODO: consider moving the two activity times to the IdP, which should be the source
    # of truth for authentication data, and keeping only a cached copy here if needed.
    last_login_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    """When the user last signed in, as a guest or with a password. None for a user who
    never did, such as the admin that owns the example project."""
    last_seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    """When the user last signed in or their session last got new tokens, which the app
    asks for when a request finds its access token about to expire. So it is at most one
    access token lifetime behind the user's last request, and it counts the users who
    were active since a given time, including those whose session was open all along."""
