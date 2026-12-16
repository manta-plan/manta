# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from contextlib import nullcontext
from uuid import uuid4

import pytest
from sqlalchemy import Engine
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from manta.config.example_data_config import EXAMPLE_RUNS, example_run_snapshot
from manta.entities import Project, Run, User


@pytest.mark.parametrize(
    ("flow_run", "snapshot", "valid"),
    [(True, False, True), (False, True, True), (True, True, False), (False, False, False)],
    ids=["flow_run", "snapshot", "both", "neither"],
)
def test_a_run_has_either_a_flow_run_or_a_snapshot(
    db_engine: Engine, flow_run: bool, snapshot: bool, valid: bool
) -> None:
    # Given
    with Session(db_engine) as db:
        owner = User(username=f"user-{uuid4()}", idp_subject=str(uuid4()), idp_source="test")
        db.add(owner)
        db.flush()
        project = Project(name="Runs", owner_id=owner.id)
        db.add(project)
        db.flush()

        # When/Then
        db.add(
            Run(
                project_id=project.id,
                prefect_flow_run_id=uuid4() if flow_run else None,
                playbook=EXAMPLE_RUNS[0]["playbook"],
                inputs={},
                settings={},
                snapshot=example_run_snapshot(EXAMPLE_RUNS[0]) if snapshot else None,
            )
        )
        with nullcontext() if valid else pytest.raises(IntegrityError, match="xor_snapshot"):
            db.flush()
        db.rollback()
