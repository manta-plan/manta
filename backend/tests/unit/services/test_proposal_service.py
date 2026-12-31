# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import re
from datetime import UTC, datetime, timedelta
from functools import cache
from pathlib import Path
from unittest.mock import MagicMock
from uuid import UUID, uuid4

import pytest
from fastapi import HTTPException

from manta.config.ai_changes_config import ai_changes_enabled
from manta.config.block_library_config import block_catalogue, block_playbooks
from manta.entities import Dashboard, Project, Proposal
from manta.entities.proposal import ProposalKind, ProposalSource, ProposalStatus
from manta.services.dashboard_service import DashboardService
from manta.services.datarecord_store_service import DatarecordStoreService
from manta.services.errors import BackendError, ProposalRefusedError
from manta.services.playbook_service import PlaybookService
from manta.services.proposal_service import (
    APPLY_FAILED_MESSAGE,
    DASHBOARD_ELEMENTS,
    MAX_PENDING_PROPOSALS,
    PROJECT_NOT_FOUND_MESSAGE,
    PROPOSAL_LIFETIME,
    ProposalService,
)
from manta.services.redaction_service import RedactionService
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.datarecord_store_result import (
    DatarecordReferenceResult,
    DatarecordStoreResult,
    ListDatarecordRevisionsResult,
    ListDatarecordStoresResult,
)
from manta.services.run_service import RunService
from manta.services.user_service import UserService

_PLAYBOOK = "capacity-expansion"
_REVISION = uuid4()
_TABS = [("Total", ["total-cost", "dispatch-stack"])]


@cache
def _playbook_service() -> PlaybookService:
    return PlaybookService(playbooks=block_playbooks(), catalogue=block_catalogue())


def _user(user_id: int = 1) -> AuthenticatedUserResult:
    return AuthenticatedUserResult(id=user_id, uuid=uuid4(), username="alice")


def _project(owner_id: int = 1) -> Project:
    project = Project(name="North Sea Wind", owner_id=owner_id)
    project.id, project.uuid = 10, uuid4()
    return project


def _proposal(
    kind: ProposalKind = ProposalKind.START_RUN,
    status: ProposalStatus = ProposalStatus.PENDING,
    expires_in: timedelta = PROPOSAL_LIFETIME,
) -> Proposal:
    now = datetime.now(UTC)
    payloads = {
        ProposalKind.START_RUN: {
            "playbook_id": _PLAYBOOK,
            "playbook_name": "Long-term planning",
            "store": "model",
            "scenario": "base",
            "revision_uuid": str(_REVISION),
            "inputs": {"a": 1},
            "settings": {"solve": {"b": 2}},
        },
        ProposalKind.CREATE_DASHBOARD: {
            "name": "Costs",
            "result": "latest:base",
            "tabs": [
                {"label": "Total", "elements": [{"id": "total-cost", "title": "Headline figures"}]}
            ],
        },
    }
    proposal = Proposal(
        user_id=1,
        project_id=10,
        kind=kind,
        source=ProposalSource.MCP,
        source_name="Laptop",
        payload=payloads[kind],
        status=status,
        expires_at=now + expires_in,
    )
    proposal.id, proposal.uuid, proposal.created_at = 5, uuid4(), now
    return proposal


def _stores() -> MagicMock:
    def reference(name: str, kind: str) -> DatarecordReferenceResult:
        return DatarecordReferenceResult(
            name=name, kind=kind, revision=_REVISION, base=None, label=name, description=None
        )

    stores = MagicMock(spec=DatarecordStoreService)
    stores.root = "s3://manta"
    stores.list_stores.return_value = ListDatarecordStoresResult(
        items=[DatarecordStoreResult(name="model", label="Model", description=None)]
    )
    stores.list_revisions.return_value = ListDatarecordRevisionsResult(
        store="model",
        revisions=[],
        references=[reference("base", "scenario"), reference("solved", "result")],
    )
    return stores


class _Setup:
    def __init__(self, mock_db_class, proposal=None, project=None, enabled: bool = True) -> None:
        self.project = project or _project()
        self.db = mock_db_class({Project: self.project, Proposal: proposal, Dashboard: None})
        self.run_service = MagicMock(spec=RunService)
        self.stores = _stores()
        users = UserService(self.db)
        self.service = ProposalService(
            db=self.db,
            user_service=users,
            run_service=self.run_service,
            dashboard_service=DashboardService(self.db, users),
            playbook_service=_playbook_service(),
            stores=self.stores,
            redaction_service=RedactionService("manta"),
            enabled=enabled,
        )

    def propose_run(self, user=None, **change):
        arguments = {
            "playbook": _PLAYBOOK,
            "store": "model",
            "scenario": None,
            "inputs": {},
            "settings": {},
            **change,
        }
        return self.service.propose_run(self.project.uuid, user=user or _user(), **arguments)

    def propose_dashboard(self, result: str | None = None):
        return self.service.propose_dashboard(
            self.project.uuid, name="Costs", tabs=_TABS, result=result, user=_user()
        )


@pytest.mark.parametrize(
    ("value", "expected"),
    [("true", True), ("True", True), ("false", False), ("1", False), ("yes", False), ("", False)],
)
def test_only_true_turns_ai_changes_on(monkeypatch, value: str, expected: bool) -> None:
    # Given
    monkeypatch.setenv("AI_CHANGES_ENABLED", value)

    # When/Then
    assert ai_changes_enabled() is expected


def test_with_ai_changes_off_the_list_says_so_and_nothing_else_answers(mock_db_class) -> None:
    # Given
    proposal = _proposal()
    setup = _Setup(mock_db_class, proposal, enabled=False)
    calls = [
        lambda: setup.service.get_proposal(proposal.uuid, _user()),
        lambda: setup.service.accept_proposal(proposal.uuid, _user()),
        lambda: setup.service.reject_proposal(proposal.uuid, _user()),
        setup.propose_run,
        setup.propose_dashboard,
    ]

    # When
    listed = setup.service.list_proposals(_user())
    statuses = []
    for call in calls:
        with pytest.raises(HTTPException) as error:
            call()
        statuses.append(error.value.status_code)

    # Then
    assert (listed.enabled, listed.items) == (False, [])
    assert statuses == [404] * 5
    setup.db.commit.assert_not_called()


def test_a_proposed_run_is_pinned_to_the_revision_that_was_checked(mock_db_class) -> None:
    # Given
    setup = _Setup(mock_db_class)

    # When
    proposal = setup.propose_run(source_name="Laptop")

    # Then
    checked = setup.run_service.check_run.call_args.kwargs
    assert (checked["scenario"], checked["revision_uuid"]) == ("base", _REVISION)
    assert checked["store_url"] == f"s3://manta/{setup.project.uuid}/model"
    assert (proposal.change.scenario, proposal.change.revision_uuid) == ("base", _REVISION)
    assert (proposal.source, proposal.source_name) == ("mcp", "Laptop")
    assert proposal.status == "pending"
    assert "s3://" not in proposal.model_dump_json()
    setup.run_service.create_run.assert_not_called()


def test_storing_a_proposal_first_drops_what_the_checks_left_in_the_session(mock_db_class) -> None:
    # Given
    setup = _Setup(mock_db_class)
    order = MagicMock()
    order.attach_mock(setup.db.rollback, "rollback")
    order.attach_mock(setup.db.add, "add")
    order.attach_mock(setup.db.commit, "commit")

    # When
    setup.propose_dashboard()

    # Then
    assert [call[0] for call in order.mock_calls] == ["rollback", "add", "commit"]


@pytest.mark.parametrize(
    ("change", "message"),
    [
        ({"playbook": "made-up"}, "The playbook ids are: "),
        ({"store": "../other/model"}, "The project's data records are: model."),
        ({"scenario": "made-up"}, "The scenarios of 'model' are: base."),
        ({"scenario": "solved"}, "The scenarios of 'model' are: base."),
    ],
    ids=["playbook", "path_as_store", "scenario", "result_as_scenario"],
)
def test_a_run_that_names_something_unknown_is_refused_with_what_exists(
    mock_db_class, change: dict, message: str
) -> None:
    # Given
    setup = _Setup(mock_db_class)

    # When/Then
    with pytest.raises(ProposalRefusedError, match=re.escape(message)):
        setup.propose_run(**change)
    setup.run_service.check_run.assert_not_called()
    setup.db.add.assert_not_called()


def test_a_missing_project_and_someone_elses_get_the_same_answer(mock_db_class) -> None:
    # Given
    missing = _Setup(mock_db_class)
    missing.db._query_results[Project] = None
    foreign = _Setup(mock_db_class, project=_project(owner_id=2))

    # When
    answers = []
    for setup in (missing, foreign):
        with pytest.raises(ProposalRefusedError) as error:
            setup.propose_run()
        answers.append(error.value.detail)

    # Then
    assert answers == [PROJECT_NOT_FOUND_MESSAGE] * 2


def test_the_issues_of_a_run_come_back_in_words_the_model_can_act_on(mock_db_class) -> None:
    # Given
    setup = _Setup(mock_db_class)
    issue = {
        "kind": "config",
        "message": "must be a number",
        "step_path": ["solve"],
        "input_path": None,
        "setting_path": ["horizon", 0],
    }
    setup.run_service.check_run.side_effect = HTTPException(
        422, {"message": "Playbook 'x' cannot run", "issues": [issue]}
    )

    # When/Then
    with pytest.raises(ProposalRefusedError) as error:
        setup.propose_run()
    assert error.value.detail == "Playbook 'x' cannot run: solve.horizon.0: must be a number"
    setup.db.add.assert_not_called()


def test_a_server_error_while_checking_is_not_quoted_as_a_refusal(mock_db_class) -> None:
    # Given
    setup = _Setup(mock_db_class)
    setup.run_service.check_run.side_effect = BackendError(detail="s3://manta/secret is broken")

    # When/Then
    with pytest.raises(BackendError):
        setup.propose_run()


def test_no_more_proposals_are_stored_at_the_pending_limit(mock_db_class) -> None:
    # Given
    setup = _Setup(mock_db_class, [_proposal() for _ in range(MAX_PENDING_PROPOSALS)])

    # When/Then
    with pytest.raises(ProposalRefusedError, match="already waiting"):
        setup.propose_dashboard()
    setup.db.add.assert_not_called()


def test_a_dashboard_shows_a_run_only_of_its_own_project(mock_db_class) -> None:
    # Given
    setup = _Setup(mock_db_class)
    run_uuid = uuid4()
    setup.run_service.owns_run.return_value = True
    setup.run_service.get_run.return_value.project_uuid = setup.project.uuid

    # When
    own = setup.propose_dashboard(str(run_uuid).upper())
    setup.run_service.get_run.return_value.project_uuid = uuid4()
    refusals = []
    for result in (str(run_uuid), "latest:made-up", "latest:solved", "newest"):
        with pytest.raises(ProposalRefusedError) as error:
            setup.propose_dashboard(result)
        refusals.append(error.value.detail)

    # Then
    assert own.change.result == str(run_uuid), "written as the web app compares run IDs"
    assert refusals[0] == "Run not found in this project."
    assert "The project's scenarios are: base." in refusals[1]
    assert "The project's scenarios are: base." in refusals[2]
    assert "latest:<scenario>" in refusals[3]


def test_accepting_a_run_starts_exactly_what_was_proposed(mock_db_class) -> None:
    # Given
    proposal = _proposal()
    setup = _Setup(mock_db_class, proposal)
    run_uuid = uuid4()

    def create_run(**_arguments):
        assert proposal.status == ProposalStatus.APPLYING, "it is taken before the run starts"
        setup.db.commit.assert_called_once()
        return MagicMock(uuid=run_uuid)

    setup.run_service.create_run.side_effect = create_run
    user = _user()

    # When
    accepted = setup.service.accept_proposal(proposal.uuid, user)

    # Then
    setup.run_service.create_run.assert_called_once_with(
        project_uuid=setup.project.uuid,
        playbook=_PLAYBOOK,
        inputs={"a": 1},
        settings={"solve": {"b": 2}},
        store_url=f"s3://manta/{setup.project.uuid}/model",
        revision_uuid=_REVISION,
        scenario="base",
        user=user,
        stores=setup.stores,
    )
    assert (accepted.status, accepted.result_uuid) == ("accepted", run_uuid)
    assert accepted.decided_at is not None


def test_accepting_a_dashboard_saves_the_document_the_web_app_reads(mock_db_class) -> None:
    # Given
    proposal = _proposal(ProposalKind.CREATE_DASHBOARD)
    setup = _Setup(mock_db_class, proposal)

    # When
    accepted = setup.service.accept_proposal(proposal.uuid, _user())

    # Then
    [saved] = [call.args[0] for call in setup.db.add.call_args_list]
    [tab] = saved.content["tabs"]
    [item] = tab["items"]
    assert (saved.name, saved.content["result"]) == ("Costs", "latest:base")
    assert saved.content["comparison"] is None
    assert tab["label"] == "Total"
    assert (item["kind"], item["elementId"]) == ("preset", "total-cost")
    assert UUID(tab["id"]) != UUID(item["id"])
    assert accepted.result_uuid == saved.uuid


@pytest.mark.parametrize(
    ("failure", "error"),
    [
        (
            HTTPException(404, "Revision 1 not found in 's3://manta/p/model'"),
            "Revision 1 not found in '[storage path]'",
        ),
        (HTTPException(429, "Active run limit reached (2)."), "Active run limit reached (2)."),
        (BackendError(detail="password=hunter2"), APPLY_FAILED_MESSAGE),
        (RuntimeError("http://prefect:4200 refused"), APPLY_FAILED_MESSAGE),
    ],
    ids=["storage_path", "limit", "server_error", "crash"],
)
def test_a_change_that_cannot_be_applied_ends_failed_with_a_safe_reason(
    mock_db_class, caplog, failure: Exception, error: str
) -> None:
    # Given
    proposal = _proposal()
    setup = _Setup(mock_db_class, proposal)
    setup.run_service.create_run.side_effect = failure

    # When
    result = setup.service.accept_proposal(proposal.uuid, _user())

    # Then
    assert (result.status, result.error, result.result_uuid) == ("failed", error, None)
    assert "prefect:4200" not in caplog.text


@pytest.mark.parametrize("action", ["accept_proposal", "reject_proposal"])
@pytest.mark.parametrize(
    "ended",
    [
        {"status": ProposalStatus.APPLYING},
        {"status": ProposalStatus.ACCEPTED},
        {"status": ProposalStatus.REJECTED},
        {"status": ProposalStatus.FAILED},
        {"expires_in": timedelta(0)},
    ],
    ids=["applying", "accepted", "rejected", "failed", "expired"],
)
def test_only_a_pending_proposal_can_be_decided(mock_db_class, action: str, ended: dict) -> None:
    # Given
    proposal = _proposal(**ended)
    setup = _Setup(mock_db_class, proposal)

    # When/Then
    with pytest.raises(HTTPException) as error:
        getattr(setup.service, action)(proposal.uuid, _user())
    assert error.value.status_code == 409
    setup.run_service.create_run.assert_not_called()
    setup.db.commit.assert_not_called()


def test_a_rejected_proposal_applies_nothing(mock_db_class) -> None:
    # Given
    proposal = _proposal()
    setup = _Setup(mock_db_class, proposal)

    # When
    rejected = setup.service.reject_proposal(proposal.uuid, _user())

    # Then
    assert rejected.status == "rejected"
    setup.run_service.create_run.assert_not_called()


def test_a_pending_proposal_past_its_end_reads_as_expired(mock_db_class) -> None:
    # Given
    proposal = _proposal(expires_in=timedelta(0))

    # When
    read = _Setup(mock_db_class, proposal).service.get_proposal(proposal.uuid, _user())

    # Then
    assert (read.status, proposal.status) == ("expired", "pending")


def test_the_dashboard_elements_match_those_of_the_web_app() -> None:
    # Given
    library = (
        Path(__file__).resolve().parents[4] / "frontend/src/features/analyse/lib/element-library.ts"
    )

    # When
    entries = re.findall(
        r'id: "([\w-]+)",\s+title: "([^"]+)",\s+hint', library.read_text(encoding="utf-8")
    )

    # Then
    offered = {id_: title for id_, title in entries if id_ != "run-difference"}
    assert offered == DASHBOARD_ELEMENTS, (
        "LIBRARY_FOLDERS changed: change DASHBOARD_ELEMENTS in proposal_service.py to match it"
    )
