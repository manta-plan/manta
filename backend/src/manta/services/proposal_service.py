# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import logging
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from fastapi import Depends, HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Query, Session

from manta.config.ai_changes_config import ai_changes_enabled
from manta.config.database_config import get_db_session
from manta.entities import Project, Proposal
from manta.entities.proposal import ProposalKind, ProposalSource, ProposalStatus
from manta.services.dashboard_service import DashboardService
from manta.services.datarecord_store_file_service import ROOT_REFERENCE
from manta.services.datarecord_store_service import DatarecordStoreService
from manta.services.errors import ProposalRefusedError
from manta.services.playbook_service import PlaybookService
from manta.services.redaction_service import RedactionService
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.datarecord_store_result import DatarecordReferenceResult
from manta.services.results.proposal_result import (
    CreateDashboardChangeResult,
    DashboardElementChangeResult,
    DashboardTabChangeResult,
    ListProposalsResult,
    ProposalResult,
    StartRunChangeResult,
)
from manta.services.run_service import RESULT_KIND, RunService
from manta.services.user_service import UserService

logger = logging.getLogger(__name__)

PROPOSAL_LIFETIME = timedelta(hours=24)
MAX_PENDING_PROPOSALS = 20
_MAX_LISTED_DECIDED = 20
_MAX_ERROR_CHARS = 2_000

_PENDING_LIMIT_LOCK_CLASS = 2
"""The first key of the advisory lock that counts and stores one of a user's proposals at a
time; the second is the user's id. RunService has the key 1."""

LATEST_PREFIX = "latest:"
"""Before a scenario, it names the newest run of that scenario as what a dashboard shows."""

DASHBOARD_ELEMENTS = {
    "installed-capacity": "Installed capacity by carrier",
    "generator-supply": "Generator supply by carrier",
    "energy-capacity": "Storage energy capacity",
    "dispatch-stack": "Dispatch, one week",
    "total-cost": "Headline figures",
    "cost-by-component": "System cost breakdown",
}
"""The title of each element a proposed dashboard can have, by id: those of LIBRARY_FOLDERS in
the web app's element-library.ts, without the one that compares two runs."""

PROPOSALS_DISABLED_MESSAGE = "AI changes are not available."
PROJECT_NOT_FOUND_MESSAGE = "Project not found. Call list_my_projects for the user's projects."
APPLY_FAILED_MESSAGE = (
    "Manta could not finish this change. Check the project before you ask for it again."
)
_NOT_PENDING_MESSAGES = {
    ProposalStatus.APPLYING: "This proposal is already being applied.",
    ProposalStatus.ACCEPTED: "This proposal was already accepted.",
    ProposalStatus.REJECTED: "This proposal was already rejected.",
    ProposalStatus.FAILED: "This proposal was accepted, but it failed. Ask for a new one.",
    ProposalStatus.EXPIRED: "This proposal has expired. Ask for a new one.",
}


class ProposalService:
    """Changes that an AI proposes and only its user, in the web app, accepts.

    A change is resolved, checked and stored whole when it is proposed. Accepting it applies
    exactly that through the services a change by hand goes through, so their checks run
    again, as the user who accepts."""

    def __init__(
        self,
        db: Session = Depends(get_db_session),
        user_service: UserService = Depends(),
        run_service: RunService = Depends(),
        dashboard_service: DashboardService = Depends(),
        playbook_service: PlaybookService = Depends(),
        stores: DatarecordStoreService = Depends(),
        redaction_service: RedactionService = Depends(),
        enabled: bool = Depends(ai_changes_enabled),
    ) -> None:
        self.db = db
        self.user_service = user_service
        self.run_service = run_service
        self.dashboard_service = dashboard_service
        self.playbook_service = playbook_service
        self.stores = stores
        self.redaction_service = redaction_service
        self.enabled = enabled

    def propose_run(
        self,
        project_uuid: UUID,
        playbook: str,
        store: str,
        scenario: str | None,
        inputs: dict,
        settings: dict[str, dict],
        user: AuthenticatedUserResult,
        source_name: str | None = None,
    ) -> ProposalResult:
        """Stores a run of `playbook` from the current revision of `scenario`, or of the
        store's root scenario, for the user to accept.

        `source_name` is the name of the personal token an outside assistant showed, None for
        Rai. Raises `ProposalRefusedError` for a run that could not start."""
        self._ensure_enabled()
        project = self._owned_project(project_uuid, user)
        playbooks = {item.id: item.name for item in self.playbook_service.list_playbooks().items}
        if playbook not in playbooks:
            raise ProposalRefusedError(
                f"Playbook {playbook!r} not found. The playbook ids are: {', '.join(playbooks)}."
            )
        scenario = scenario or ROOT_REFERENCE
        with self._refusals():
            stores = [item.name for item in self.stores.list_stores(project_uuid, user).items]
            if store not in stores:
                raise ProposalRefusedError(
                    f"Data record {store!r} not found. "
                    f"The project's data records are: {', '.join(stores)}."
                )
            scenarios = self._scenarios(project_uuid, store, user)
            if scenario not in scenarios:
                raise ProposalRefusedError(
                    f"Scenario {scenario!r} not found. "
                    f"The scenarios of {store!r} are: {', '.join(scenarios)}."
                )
            change = StartRunChangeResult(
                playbook_id=playbook,
                playbook_name=playbooks[playbook],
                store=store,
                scenario=scenario,
                revision_uuid=scenarios[scenario].revision,
                inputs=inputs,
                settings=settings,
            )
            self.run_service.check_run(
                **self._run_arguments(project_uuid, change), user=user, stores=self.stores
            )
        return self._store(project, ProposalKind.START_RUN, change, user, source_name)

    def propose_dashboard(
        self,
        project_uuid: UUID,
        name: str,
        tabs: list[tuple[str, list[str]]],
        result: str | None,
        user: AuthenticatedUserResult,
        source_name: str | None = None,
    ) -> ProposalResult:
        """Stores a dashboard for the user to accept. Each of `tabs` is a label and the ids of
        its elements, from DASHBOARD_ELEMENTS. `source_name` is as in `propose_run`."""
        self._ensure_enabled()
        project = self._owned_project(project_uuid, user)
        with self._refusals():
            result = self._checked_result(
                project_uuid, result or f"{LATEST_PREFIX}{ROOT_REFERENCE}", user
            )
        change = CreateDashboardChangeResult(
            name=name,
            result=result,
            tabs=[
                DashboardTabChangeResult(
                    label=label,
                    elements=[
                        DashboardElementChangeResult(id=element, title=DASHBOARD_ELEMENTS[element])
                        for element in elements
                    ],
                )
                for label, elements in tabs
            ],
        )
        return self._store(project, ProposalKind.CREATE_DASHBOARD, change, user, source_name)

    def list_proposals(self, user: AuthenticatedUserResult) -> ListProposalsResult:
        """The user's pending proposals, then the last decided or expired ones. Answers when
        AI changes are off too, so the web app can tell."""
        if not self.enabled:
            return ListProposalsResult(enabled=False, items=[])
        now = datetime.now(UTC)
        pending = (
            self._pending(user, now).order_by(Proposal.created_at.desc(), Proposal.id.desc()).all()
        )
        ended = (
            self.db.query(Proposal)
            .filter(
                Proposal.user_id == user.id,
                or_(Proposal.status != ProposalStatus.PENDING, Proposal.expires_at <= now),
            )
            .order_by(
                func.coalesce(Proposal.decided_at, Proposal.expires_at).desc(), Proposal.id.desc()
            )
            .limit(_MAX_LISTED_DECIDED)
            .all()
        )
        proposals = [*pending, *ended]
        project_ids = {proposal.project_id for proposal in proposals}
        projects = {
            project.id: project
            for project in self.db.query(Project).filter(Project.id.in_(project_ids)).all()
        }
        return ListProposalsResult(
            enabled=True,
            items=[_to_result(proposal, projects[proposal.project_id]) for proposal in proposals],
        )

    def get_proposal(self, proposal_uuid: UUID, user: AuthenticatedUserResult) -> ProposalResult:
        proposal = self._find(proposal_uuid, user)
        return _to_result(proposal, self._project(proposal))

    def accept_proposal(self, proposal_uuid: UUID, user: AuthenticatedUserResult) -> ProposalResult:
        """Applies the proposal, once. A change that cannot be applied ends as `failed`.

        `applying` is committed first. So a second accept finds it taken, no lock is held
        while the run is dispatched, and a crash cannot lead to a second run."""
        proposal = self._decide(proposal_uuid, user, ProposalStatus.APPLYING)
        project = self._project(proposal)
        result_uuid, error = None, None
        try:
            result_uuid = self._apply(proposal, project.uuid, user)
        except HTTPException as refusal:
            error = self._reason(refusal)
        except Exception as failure:
            # The failure's own text can quote a config value or a path.
            logger.error("Applying proposal %s failed: %s", proposal_uuid, type(failure).__name__)
            error = APPLY_FAILED_MESSAGE
        self.db.rollback()
        proposal.status = ProposalStatus.ACCEPTED if error is None else ProposalStatus.FAILED
        proposal.result_uuid = result_uuid
        proposal.error = error
        self.db.commit()
        logger.info("Proposal %s ended as %s", proposal_uuid, proposal.status)
        return _to_result(proposal, project)

    def reject_proposal(self, proposal_uuid: UUID, user: AuthenticatedUserResult) -> ProposalResult:
        proposal = self._decide(proposal_uuid, user, ProposalStatus.REJECTED)
        return _to_result(proposal, self._project(proposal))

    def _ensure_enabled(self) -> None:
        if not self.enabled:
            raise HTTPException(status_code=404, detail=PROPOSALS_DISABLED_MESSAGE)

    def _owned_project(self, project_uuid: UUID, user: AuthenticatedUserResult) -> Project:
        """The project, or one answer for a missing project and for someone else's, so a
        guessed ID does not show whether a project exists."""
        try:
            return self.user_service.get_owned_project(project_uuid, user)
        except HTTPException:
            raise ProposalRefusedError(PROJECT_NOT_FOUND_MESSAGE) from None

    @contextmanager
    def _refusals(self) -> Iterator[None]:
        """Turns the refusal of another service into one the AI may read. A server error
        passes through."""
        try:
            yield
        except HTTPException as error:
            if error.status_code >= status.HTTP_500_INTERNAL_SERVER_ERROR:
                raise
            raise ProposalRefusedError(self._reason(error)) from None

    def _reason(self, error: HTTPException) -> str:
        """Why a service refused, as one text that is safe to show. The detail of a server
        error is not."""
        if error.status_code >= status.HTTP_500_INTERNAL_SERVER_ERROR:
            return APPLY_FAILED_MESSAGE
        detail = error.detail
        if isinstance(detail, dict):
            issues = "; ".join(_issue_text(issue) for issue in detail["issues"])
            detail = f"{detail['message']}: {issues}"
        return self.redaction_service.redact(str(detail))[:_MAX_ERROR_CHARS]

    def _scenarios(
        self, project_uuid: UUID, store: str, user: AuthenticatedUserResult
    ) -> dict[str, DatarecordReferenceResult]:
        references = self.stores.list_revisions(project_uuid, store, user).references
        return {
            reference.name: reference for reference in references if reference.kind != RESULT_KIND
        }

    def _checked_result(
        self, project_uuid: UUID, result: str, user: AuthenticatedUserResult
    ) -> str:
        """`result` as the web app writes it. Refuses one that names no run of the project and
        no scenario of it. The root scenario always passes, as it does for a dashboard made by
        hand."""
        if result.startswith(LATEST_PREFIX):
            scenario = result.removeprefix(LATEST_PREFIX)
            if scenario == ROOT_REFERENCE:
                return result
            scenarios = {
                name
                for store in self.stores.list_stores(project_uuid, user).items
                for name in self._scenarios(project_uuid, store.name, user)
            }
            if scenario not in scenarios:
                raise ProposalRefusedError(
                    f"Scenario {scenario!r} not found. "
                    f"The project's scenarios are: {', '.join(sorted(scenarios))}."
                )
            return result
        try:
            run_uuid = UUID(result)
        except ValueError:
            raise ProposalRefusedError(
                f"result must be a run's ID or {LATEST_PREFIX}<scenario>, not {result!r}."
            ) from None
        if (
            not self.run_service.owns_run(run_uuid, user)
            or self.run_service.get_run(run_uuid, user=user).project_uuid != project_uuid
        ):
            raise ProposalRefusedError("Run not found in this project.")
        return str(run_uuid)

    def _store(
        self,
        project: Project,
        kind: ProposalKind,
        change: StartRunChangeResult | CreateDashboardChangeResult,
        user: AuthenticatedUserResult,
        source_name: str | None,
    ) -> ProposalResult:
        """Commits the proposal and nothing else: the session is shared with the services that
        checked it, so what they may have left in it is dropped first."""
        project_id = project.id
        self.db.rollback()
        lock = func.pg_advisory_xact_lock(_PENDING_LIMIT_LOCK_CLASS, user.id)
        self.db.execute(select(lock))
        now = datetime.now(UTC)
        if self._pending(user, now).count() >= MAX_PENDING_PROPOSALS:
            self.db.rollback()
            raise ProposalRefusedError(
                f"{MAX_PENDING_PROPOSALS} proposals are already waiting. "
                "The user has to accept or reject one in Manta first."
            )
        proposal = Proposal(
            user_id=user.id,
            project_id=project_id,
            kind=kind,
            source=ProposalSource.RAI if source_name is None else ProposalSource.MCP,
            source_name=source_name,
            payload=change.model_dump(mode="json"),
            status=ProposalStatus.PENDING,
            expires_at=now + PROPOSAL_LIFETIME,
        )
        self.db.add(proposal)
        self.db.commit()
        logger.info("Stored proposal %s of user %s (%s)", proposal.uuid, user.uuid, kind)
        return _to_result(proposal, project)

    def _pending(self, user: AuthenticatedUserResult, now: datetime) -> Query[Proposal]:
        return self.db.query(Proposal).filter(
            Proposal.user_id == user.id,
            Proposal.status == ProposalStatus.PENDING,
            Proposal.expires_at > now,
        )

    def _find(
        self, proposal_uuid: UUID, user: AuthenticatedUserResult, lock: bool = False
    ) -> Proposal:
        self._ensure_enabled()
        query = self.db.query(Proposal).filter(
            Proposal.uuid == proposal_uuid, Proposal.user_id == user.id
        )
        if lock:
            query = query.with_for_update()
        proposal = query.one_or_none()
        if proposal is None:
            raise HTTPException(status_code=404, detail=f"Proposal {proposal_uuid} not found")
        return proposal

    def _project(self, proposal: Proposal) -> Project:
        return self.db.query(Project).filter(Project.id == proposal.project_id).one_or_none()

    def _decide(
        self, proposal_uuid: UUID, user: AuthenticatedUserResult, decision: ProposalStatus
    ) -> Proposal:
        """Moves a pending proposal to `decision` and commits. The row is locked meanwhile, so
        of two decisions at once the second finds it decided and is refused with a 409."""
        proposal = self._find(proposal_uuid, user, lock=True)
        now = datetime.now(UTC)
        current = _status(proposal, now)
        if current != ProposalStatus.PENDING:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT, detail=_NOT_PENDING_MESSAGES[current]
            )
        proposal.status = decision
        proposal.decided_at = now
        self.db.commit()
        return proposal

    def _apply(self, proposal: Proposal, project_uuid: UUID, user: AuthenticatedUserResult) -> UUID:
        """Makes the change and returns the uuid of the run or the dashboard."""
        change = _change(proposal)
        if isinstance(change, StartRunChangeResult):
            return self.run_service.create_run(
                **self._run_arguments(project_uuid, change), user=user, stores=self.stores
            ).uuid
        return self.dashboard_service.save_dashboard(
            project_uuid,
            uuid4(),
            name=change.name,
            content=_dashboard_document(change),
            version=None,
            user=user,
        ).dashboard.uuid

    def _run_arguments(self, project_uuid: UUID, change: StartRunChangeResult) -> dict:
        """What the check of a proposed run and its start both take, so that they cannot
        differ."""
        return {
            "project_uuid": project_uuid,
            "playbook": change.playbook_id,
            "inputs": change.inputs,
            "settings": change.settings,
            "store_url": f"{self.stores.root}/{project_uuid}/{change.store}",
            "revision_uuid": change.revision_uuid,
            "scenario": change.scenario,
        }


def _issue_text(issue: dict) -> str:
    """An issue of a playbook (see PlaybookIssueResult) behind the step, input or setting it is
    about."""
    path = [
        *issue["step_path"],
        *(issue["input_path"] or []),
        *(str(part) for part in issue["setting_path"] or []),
    ]
    return f"{'.'.join(path)}: {issue['message']}" if path else issue["message"]


def _dashboard_document(change: CreateDashboardChangeResult) -> dict:
    """The dashboard as the web app keeps it (see Dashboard in its dashboards.ts)."""
    return {
        "result": change.result,
        "comparison": None,
        "tabs": [
            {
                "id": str(uuid4()),
                "label": tab.label,
                "items": [
                    {"id": str(uuid4()), "kind": "preset", "elementId": element.id}
                    for element in tab.elements
                ],
            }
            for tab in change.tabs
        ],
    }


def _status(proposal: Proposal, now: datetime) -> ProposalStatus:
    if proposal.status == ProposalStatus.PENDING and proposal.expires_at <= now:
        return ProposalStatus.EXPIRED
    return ProposalStatus(proposal.status)


def _change(proposal: Proposal) -> StartRunChangeResult | CreateDashboardChangeResult:
    if proposal.kind == ProposalKind.START_RUN:
        return StartRunChangeResult.model_validate(proposal.payload)
    return CreateDashboardChangeResult.model_validate(proposal.payload)


def _to_result(proposal: Proposal, project: Project) -> ProposalResult:
    return ProposalResult(
        uuid=proposal.uuid,
        kind=proposal.kind,
        source=proposal.source,
        source_name=proposal.source_name,
        project_uuid=project.uuid,
        project_name=project.name,
        status=_status(proposal, datetime.now(UTC)),
        error=proposal.error,
        result_uuid=proposal.result_uuid,
        created_at=proposal.created_at,
        expires_at=proposal.expires_at,
        decided_at=proposal.decided_at,
        change=_change(proposal),
    )
