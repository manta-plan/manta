# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from uuid import UUID

from sqlalchemy import ForeignKey
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from manta.entities.base import Base


class Run(Base):
    __tablename__ = "runs"

    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"))
    prefect_flow_run_id: Mapped[UUID] = mapped_column(unique=True)
    # TODO(post-MVP): once ephemeral playbooks are introduced, replace this column
    # with a separate playbooks table holding all of a playbook's data, referenced
    # from here. A bare library playbook name is fine for the MVP.
    playbook: Mapped[str]
    inputs: Mapped[dict] = mapped_column(JSONB)
    """The input values the run was created with, as the caller sent them."""
    settings: Mapped[dict] = mapped_column(JSONB)
    """The settings the run was created with, by step path, as the caller sent them."""
