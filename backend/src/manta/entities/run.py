# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from uuid import UUID

from sqlalchemy import CheckConstraint, ForeignKey
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from manta.entities.base import Base


class Run(Base):
    __tablename__ = "runs"
    __table_args__ = (
        CheckConstraint(
            "(prefect_flow_run_id IS NULL) <> (snapshot IS NULL)",
            name="ck_runs_prefect_flow_run_id_xor_snapshot",
        ),
    )

    project_id: Mapped[int] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"))
    # TODO(post-MVP): once the app no longer shows a precomputed example run, make
    # prefect_flow_run_id required again and drop `snapshot` and its check constraint.
    prefect_flow_run_id: Mapped[UUID | None] = mapped_column(unique=True)
    """The run's flow run in this deployment's Prefect. None for a run with a snapshot."""
    # TODO(post-MVP): once ephemeral playbooks are introduced, replace this column
    # with a separate playbooks table holding all of a playbook's data, referenced
    # from here. A bare library playbook id, the stem of its filename, is fine for the MVP.
    playbook: Mapped[str]
    inputs: Mapped[dict] = mapped_column(JSONB)
    """The input values the run was created with, as the caller sent them."""
    settings: Mapped[dict] = mapped_column(JSONB)
    """The settings the run was created with, by step path, as the caller sent them."""
    scenario: Mapped[str | None]
    """The name of the scenario reference of the store the run was created from, which its
    revision came from. None for a run created without one, and for one that has a
    snapshot."""
    name: Mapped[str | None]
    """The name its user gave the run (see RunService.rename_run). None for a run that
    was never renamed."""
    snapshot: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    """A finished run this deployment's Prefect never had, served as recorded: its store,
    the revision it started from, status, steps and logs (see example_run_snapshot).
    None for a run in Prefect."""
