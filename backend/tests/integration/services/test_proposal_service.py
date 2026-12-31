# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import threading
import time
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from functools import cache
from types import SimpleNamespace
from unittest.mock import MagicMock
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy import Engine, delete, func, select
from sqlalchemy.orm import Session

from manta.config.block_library_config import block_catalogue, block_playbooks
from manta.entities import Dashboard, Project, Proposal, Run, User
from manta.services import proposal_service as proposal_service_module
from manta.services import run_service as run_service_module
from manta.services.dashboard_service import DashboardService
from manta.services.datarecord_store_service import DatarecordStoreService
from manta.services.errors import ProposalRefusedError
from manta.services.playbook_service import PlaybookService
from manta.services.proposal_service import MAX_PENDING_PROPOSALS, ProposalService
from manta.services.redaction_service import RedactionService
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.datarecord_store_result import (
    DatarecordReferenceResult,
    DatarecordStoreResult,
    ListDatarecordRevisionsResult,
    ListDatarecordStoresResult,
)
from manta.services.run_service import RunService
from manta.services.s3_file_storage_service import S3FileStorageService
from manta.services.user_service import UserService

# The services as a request has them, on the real database, because the locks are what is
# tested. Prefect and the object store are fakes.

_TABS = [("Total", ["total-cost"])]


@cache
def _playbook_service() -> PlaybookService:
    return PlaybookService(playbooks=block_playbooks(), catalogue=block_catalogue())


class _Backend:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine
        self.revision = uuid4()
        with Session(engine) as db:
            owner = User(username=f"user-{uuid4()}", idp_subject=str(uuid4()), idp_source="test")
            db.add(owner)
            db.flush()
            project = Project(name="North Sea Wind", owner_id=owner.id)
            db.add(project)
            db.commit()
            self.user = AuthenticatedUserResult(
                id=owner.id, uuid=owner.uuid, username=owner.username
            )
            self.project = project.uuid

    @contextmanager
    def service(self, enabled: bool = True) -> Iterator[ProposalService]:
        """The service on a session of its own, which its other services share."""
        stores = MagicMock(spec=DatarecordStoreService)
        stores.root = "s3://manta"
        stores.list_stores.return_value = ListDatarecordStoresResult(
            items=[DatarecordStoreResult(name="model", label="Model", description=None)]
        )
        stores.list_revisions.side_effect = lambda *_: ListDatarecordRevisionsResult(
            store="model",
            revisions=[],
            references=[
                DatarecordReferenceResult(
                    name="base",
                    kind="scenario",
                    revision=self.revision,
                    base=None,
                    label="Base case",
                    description=None,
                )
            ],
        )
        storage = MagicMock(spec=S3FileStorageService, bucket="manta")
        storage.file_exists.return_value = True
        with Session(self.engine) as db:
            users = UserService(db)
            yield ProposalService(
                db=db,
                user_service=users,
                run_service=RunService(db, storage, _playbook_service(), users),
                dashboard_service=DashboardService(db, users),
                playbook_service=_playbook_service(),
                stores=stores,
                redaction_service=RedactionService("manta"),
                enabled=enabled,
            )

    def propose_run(self) -> UUID:
        with self.service() as service:
            return service.propose_run(
                self.project,
                playbook="capacity-expansion",
                store="model",
                scenario=None,
                inputs={},
                settings={},
                user=self.user,
            ).uuid

    def propose_dashboard(self) -> UUID:
        with self.service() as service:
            return service.propose_dashboard(
                self.project, name="Costs", tabs=_TABS, result=None, user=self.user
            ).uuid

    def decide(self, action: str, proposal: UUID, user: AuthenticatedUserResult | None = None):
        """The status the proposal ends in, or that of the refusal."""
        with self.service() as service:
            try:
                return getattr(service, action)(proposal, user or self.user).status.value
            except HTTPException as error:
                return error.status_code

    def count(self, entity: type) -> int:
        with Session(self.engine) as db:
            return db.scalar(
                select(func.count())
                .select_from(entity)
                .join(Project, entity.project_id == Project.id)
                .where(Project.uuid == self.project)
            )


@pytest.fixture
def backend(db_engine: Engine) -> _Backend:
    return _Backend(db_engine)


@pytest.fixture
def dispatch(monkeypatch: pytest.MonkeyPatch) -> MagicMock:
    """Stands in for Prefect, which has no active run."""
    fake = MagicMock(side_effect=lambda *_args, **_kwargs: SimpleNamespace(id=uuid4()))
    monkeypatch.setattr(run_service_module, "run_deployment", fake)
    monkeypatch.setattr(run_service_module, "_count_active_flow_runs", lambda _ids: 0)
    return fake


@pytest.fixture
def slow_decision(monkeypatch: pytest.MonkeyPatch) -> None:
    """Leaves time between reading a proposal and deciding it, in which every other request
    reads it too unless the row is locked."""
    status = proposal_service_module._status

    def slow_status(*arguments):
        time.sleep(0.2)
        return status(*arguments)

    monkeypatch.setattr(proposal_service_module, "_status", slow_status)


def _at_once(calls: list[Callable]) -> list:
    """What each of `calls` returns, all started at the same moment."""
    barrier = threading.Barrier(len(calls))

    def run(call: Callable):
        barrier.wait(timeout=30)
        return call()

    with ThreadPoolExecutor(len(calls)) as pool:
        return list(pool.map(run, calls))


def test_accepts_at_the_same_moment_start_one_run(
    backend: _Backend, dispatch: MagicMock, slow_decision: None
) -> None:
    # Given
    proposal = backend.propose_run()

    # When
    ended = _at_once([lambda: backend.decide("accept_proposal", proposal)] * 8)

    # Then
    assert sorted(ended, key=str) == [409] * 7 + ["accepted"]
    assert dispatch.call_count == 1
    assert backend.count(Run) == 1


def test_an_accept_while_the_run_is_being_started_is_refused_without_waiting(
    backend: _Backend, dispatch: MagicMock
) -> None:
    # Given a dispatch during which the user accepts again
    proposal = backend.propose_run()
    second = []

    def accept_again(*_args, **_kwargs):
        second.append(backend.decide("accept_proposal", proposal))
        return SimpleNamespace(id=uuid4())

    dispatch.side_effect = accept_again

    # When
    first = backend.decide("accept_proposal", proposal)

    # Then
    assert (first, second) == ("accepted", [409]), "no lock is held during the dispatch"
    assert dispatch.call_count == 1


def test_an_accept_and_a_reject_at_the_same_moment_do_not_both_win(
    backend: _Backend, dispatch: MagicMock, slow_decision: None
) -> None:
    # Given
    proposal = backend.propose_run()

    # When
    ended = _at_once(
        [
            lambda: backend.decide("accept_proposal", proposal),
            lambda: backend.decide("reject_proposal", proposal),
        ]
    )

    # Then
    assert ended.count(409) == 1
    assert dispatch.call_count == (1 if "accepted" in ended else 0)


def test_a_crash_while_applying_never_leads_to_a_second_run(
    backend: _Backend, dispatch: MagicMock
) -> None:
    # Given
    proposal = backend.propose_run()
    dispatch.side_effect = KeyboardInterrupt

    # When
    with pytest.raises(KeyboardInterrupt):
        backend.decide("accept_proposal", proposal)
    dispatch.side_effect = None
    again = backend.decide("accept_proposal", proposal)

    # Then
    with backend.service() as service:
        assert service.get_proposal(proposal, backend.user).status == "applying"
    assert again == 409
    assert dispatch.call_count == 1


def test_the_pending_limit_holds_for_proposals_at_the_same_moment(backend: _Backend) -> None:
    # Given one place left
    for _ in range(MAX_PENDING_PROPOSALS - 1):
        backend.propose_dashboard()

    def propose() -> str:
        try:
            backend.propose_dashboard()
        except ProposalRefusedError:
            return "refused"
        return "stored"

    # When
    answers = _at_once([propose] * 8)

    # Then
    assert sorted(answers) == ["refused"] * 7 + ["stored"]
    assert backend.count(Proposal) == MAX_PENDING_PROPOSALS


def test_a_decided_or_expired_proposal_makes_room_for_another(backend: _Backend) -> None:
    # Given
    proposals = [backend.propose_dashboard() for _ in range(MAX_PENDING_PROPOSALS)]
    with pytest.raises(ProposalRefusedError):
        backend.propose_dashboard()

    # When
    backend.decide("reject_proposal", proposals[0])
    _expire(backend, proposals[1])

    # Then
    assert backend.propose_dashboard()
    assert backend.propose_dashboard()


def test_only_the_proposal_is_committed_when_one_is_stored(backend: _Backend) -> None:
    # Given a change that something else left in the session
    with backend.service() as service:
        project = service.db.query(Project).filter(Project.uuid == backend.project).one()
        project.name = "Changed by a tool"

        # When
        service.propose_dashboard(
            backend.project, name="Costs", tabs=_TABS, result=None, user=backend.user
        )

    # Then
    with Session(backend.engine) as db:
        name = db.scalar(select(Project.name).where(Project.uuid == backend.project))
    assert name == "North Sea Wind"
    assert backend.count(Proposal) == 1


def test_a_scenario_that_moved_since_makes_the_proposal_fail(
    backend: _Backend, dispatch: MagicMock
) -> None:
    # Given
    proposal = backend.propose_run()
    backend.revision = uuid4()

    # When
    with backend.service() as service:
        result = service.accept_proposal(proposal, backend.user)

    # Then
    assert result.status == "failed"
    assert "no longer points to revision" in result.error
    dispatch.assert_not_called()


def test_accepting_checks_the_run_limit_again(
    backend: _Backend, dispatch: MagicMock, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Given
    proposal = backend.propose_run()
    monkeypatch.setattr(run_service_module, "_count_active_flow_runs", lambda _ids: 1_000)

    # When
    with backend.service() as service:
        result = service.accept_proposal(proposal, backend.user)

    # Then
    assert result.status == "failed"
    assert result.error.startswith("Active run limit reached")
    dispatch.assert_not_called()


def test_accepting_checks_the_owner_of_the_project_again(
    backend: _Backend, dispatch: MagicMock
) -> None:
    # Given a project that got another owner since
    proposal = backend.propose_run()
    other = _Backend(backend.engine)
    with Session(backend.engine) as db:
        db.query(Project).filter(Project.uuid == backend.project).update(
            {"owner_id": other.user.id}
        )
        db.commit()

    # When
    ended = backend.decide("accept_proposal", proposal)

    # Then
    assert ended == "failed"
    dispatch.assert_not_called()


def test_another_users_proposal_is_not_found(backend: _Backend, dispatch: MagicMock) -> None:
    # Given
    proposal = backend.propose_run()
    other = _Backend(backend.engine).user

    # When
    answers = [
        backend.decide(action, proposal, other)
        for action in ("get_proposal", "accept_proposal", "reject_proposal")
    ]
    with backend.service() as service:
        listed = service.list_proposals(other).items

    # Then
    assert answers == [404] * 3
    assert listed == []
    assert backend.decide("get_proposal", proposal) == "pending"
    dispatch.assert_not_called()


def _expire(backend: _Backend, proposal: UUID) -> None:
    with Session(backend.engine) as db:
        db.query(Proposal).filter(Proposal.uuid == proposal).update(
            {"expires_at": datetime.now(UTC) - timedelta(seconds=1)}
        )
        db.commit()


def test_an_expired_proposal_cannot_be_accepted(backend: _Backend, dispatch: MagicMock) -> None:
    # Given
    proposal = backend.propose_run()
    _expire(backend, proposal)

    # When
    ended = backend.decide("accept_proposal", proposal)

    # Then
    assert ended == 409
    dispatch.assert_not_called()


def test_the_list_has_the_pending_proposals_then_the_last_that_ended(backend: _Backend) -> None:
    # Given
    first, second, rejected, expired = [backend.propose_dashboard() for _ in range(4)]
    _expire(backend, expired)
    backend.decide("reject_proposal", rejected)

    # When
    with backend.service() as service:
        listed = service.list_proposals(backend.user)

    # Then
    assert [item.uuid for item in listed.items] == [second, first, rejected, expired]
    assert [item.status for item in listed.items] == ["pending", "pending", "rejected", "expired"]


def test_an_accepted_dashboard_is_saved_in_the_project(backend: _Backend) -> None:
    # Given
    proposal = backend.propose_dashboard()

    # When
    with backend.service() as service:
        accepted = service.accept_proposal(proposal, backend.user)

    # Then
    with Session(backend.engine) as db:
        dashboard = db.query(Dashboard).filter(Dashboard.uuid == accepted.result_uuid).one()
    assert (dashboard.name, dashboard.version) == ("Costs", 1)
    assert dashboard.content["tabs"][0]["items"][0]["elementId"] == "total-cost"


def test_the_proposals_of_a_deleted_project_are_deleted(backend: _Backend) -> None:
    # Given
    proposal = backend.propose_dashboard()

    # When
    with Session(backend.engine) as db:
        db.execute(delete(Project).where(Project.uuid == backend.project))
        db.commit()

    # Then
    assert backend.decide("get_proposal", proposal) == 404
