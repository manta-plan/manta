# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import asyncio
import logging
import secrets
import time
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import httpx2
from fastapi import Depends, HTTPException
from pydantic import JsonValue, ValidationError
from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from manta.config.database_config import get_db_session, get_engine
from manta.config.datarecord_session_config import (
    datarecord_session_max_idle,
    get_datarecord_session_http,
    get_datarecord_session_launcher,
    get_quack_upstreams,
)
from manta.config.s3_config import project_read_credential, s3_bucket_name
from manta.entities import (
    DatarecordSession,
    DatarecordSessionRegistration,
    DatarecordSessionStatus,
    Project,
)
from manta.routes.v1.requests.datarecord_session_request import (
    PutDatarecordSessionDiffRequest,
    PutDatarecordSessionRegistrationRequest,
)
from manta.services.datarecord_session_launcher import (
    DATARECORD_SESSION_API_PORT,
    DATARECORD_SESSION_QUACK_PORT,
    DatarecordSessionLauncher,
    DatarecordSessionSpec,
)
from manta.services.errors import BackendError, UnreadableSessionAnswerError
from manta.services.quack_upstreams import QUACK_UPSTREAM_SECONDS, QuackUpstreams
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.datarecord_session_result import (
    CommitDatarecordSessionResult,
    DatarecordSessionApiResult,
    DatarecordSessionRegistrationResult,
    OpenDatarecordSessionResult,
    QuackConnectionResult,
    QuackUpstreamResult,
)
from manta.services.user_service import UserService

logger = logging.getLogger(__name__)

QUACK_URI = "/quack"
HEALTH_TIMEOUT = 30.0
HEALTH_INTERVAL = 0.2
_PASSED_THROUGH_STATUS_CODES = (404, 422)
SWEEP_INTERVAL = 60.0
QUACK_TOUCH_INTERVAL = timedelta(minutes=1)
_STARTING_LOCK = 4_172_903_516


class DatarecordSessionService:
    def __init__(
        self,
        db: Session = Depends(get_db_session),
        user_service: UserService = Depends(),
        launcher: DatarecordSessionLauncher = Depends(get_datarecord_session_launcher),
        http: httpx2.Client = Depends(get_datarecord_session_http),
        bucket: str = Depends(s3_bucket_name),
        quack_upstreams: QuackUpstreams = Depends(get_quack_upstreams),
    ) -> None:
        self.db = db
        self.user_service = user_service
        self.launcher = launcher
        self.http = http
        self.bucket = bucket
        self.quack_upstreams = quack_upstreams

    def open(
        self, project_uuid: UUID, user: AuthenticatedUserResult
    ) -> OpenDatarecordSessionResult:
        session, skipped = self.ensure_datarecord_session(project_uuid, user)
        result = OpenDatarecordSessionResult(
            status=session.status,
            generation=session.generation,
            quack=QuackConnectionResult(uri=QUACK_URI, token=session.quack_token),
            skipped_registrations=skipped,
        )
        self.db.commit()
        return result

    def quack_upstream(
        self, project_uuid: UUID, user: AuthenticatedUserResult
    ) -> QuackUpstreamResult:
        project = self.user_service.get_owned_project(project_uuid, user)
        session = (
            self.db.query(DatarecordSession)
            .filter_by(
                user_id=user.id, project_id=project.id, status=DatarecordSessionStatus.ACTIVE
            )
            .one_or_none()
        )
        if session is None:
            raise HTTPException(
                status_code=409,
                detail=f"No active datarecord session for project {project_uuid}, "
                f"open it with POST /v1/projects/{project_uuid}/datarecord-session",
            )
        now = datetime.now(UTC)
        unlocked = (
            select(DatarecordSession.id)
            .filter_by(id=session.id)
            .where(DatarecordSession.last_used_at < now - QUACK_TOUCH_INTERVAL)
            .with_for_update(skip_locked=True)
        )
        self.db.execute(
            update(DatarecordSession)
            .where(DatarecordSession.id.in_(unlocked))
            .values(last_used_at=now)
        )
        self.db.commit()
        return QuackUpstreamResult(upstream=_quack_upstream(session))

    def suspend(self, project_uuid: UUID, user: AuthenticatedUserResult) -> None:
        project = self.user_service.get_owned_project(project_uuid, user)
        session = self._locked_session(project, user)
        if session.status == DatarecordSessionStatus.ACTIVE:
            self._stop(session)
            logger.info("Suspended datarecord session %s", session.uuid)
        self.db.commit()

    def put_registration(
        self,
        project_uuid: UUID,
        user: AuthenticatedUserResult,
        name: str,
        request: PutDatarecordSessionRegistrationRequest,
    ) -> DatarecordSessionRegistrationResult:
        session, _ = self.ensure_datarecord_session(project_uuid, user)
        registration = self._find_registration(session, name)
        if registration is None:
            registration = DatarecordSessionRegistration(
                datarecord_session_id=session.id, name=name
            )
            self.db.add(registration)
        registration.kind = request.kind
        registration.store = request.store
        if isinstance(request, PutDatarecordSessionDiffRequest):
            registration.revision_uuid = request.after
            registration.before_revision_uuid = request.before
            registration.packs = []
        else:
            registration.revision_uuid = request.revision
            registration.before_revision_uuid = None
            registration.packs = request.packs
        self.db.flush()
        result = DatarecordSessionRegistrationResult.from_session(
            registration, self._apply(session, registration).json()
        )
        self.db.commit()
        return result

    def get_registration(
        self, project_uuid: UUID, user: AuthenticatedUserResult, name: str
    ) -> DatarecordSessionRegistrationResult:
        session, _ = self.ensure_datarecord_session(project_uuid, user)
        registration = self._get_registration(session, name)
        response = self._request(session, "GET", f"/registrations/{name}")
        result = DatarecordSessionRegistrationResult.from_session(registration, response.json())
        self.db.commit()
        return result

    def delete_registration(
        self, project_uuid: UUID, user: AuthenticatedUserResult, name: str
    ) -> None:
        project = self.user_service.get_owned_project(project_uuid, user)
        session = self._locked_session(project, user)
        self.db.delete(self._get_registration(session, name))
        self.db.flush()
        if session.status == DatarecordSessionStatus.ACTIVE and not self._is_healthy(session):
            logger.warning("Datarecord session %s does not answer, stopping it", session.uuid)
            self._stop(session)
        if session.status == DatarecordSessionStatus.ACTIVE:
            try:
                self._request(session, "DELETE", f"/registrations/{name}")
            except HTTPException as error:
                if error.status_code != 404:
                    raise
        self.db.commit()

    def running(
        self, project: Project, user: AuthenticatedUserResult
    ) -> DatarecordSessionApiResult:
        """The API of the session of `project`, started if need be and marked used, with its
        row released: the calls to it that follow hold no lock."""
        session, _ = self._ensure(project, user)
        api = _api(session)
        self.db.commit()
        return api

    def commit(
        self, api: DatarecordSessionApiResult, request: dict[str, Any]
    ) -> CommitDatarecordSessionResult:
        """Send a commit to the session at `api`, and answer the manifest of its success.

        Only a refusal of the changeset, a 422 with a `code`, passes on. Any other error
        answer is the backend's or datarecord's fault and answers 502: datarecord's own
        faults, such as a denied key or a claim committed concurrently, reach the backend
        as a bare 500.
        """
        claim = request["claim"]["id"]
        try:
            response = self._send(api, "POST", "/commits", json=request)
        except httpx2.TransportError as error:
            raise _unanswered(
                error,
                f"The datarecord session {api.session} did not answer the commit of claim "
                f"{claim}, so revision {claim} may still be committed",
            ) from error
        detail = _json_detail(response) if response.status_code == 422 else None
        if isinstance(detail, dict) and detail.get("code") is not None:
            raise HTTPException(status_code=422, detail=detail)
        if response.is_error:
            raise BackendError(
                status_code=502,
                detail=f"The datarecord session {api.session} failed to commit claim {claim}, "
                f"it answered {response.status_code}: {response.text}",
            )
        try:
            return CommitDatarecordSessionResult.model_validate_json(response.text)
        except ValidationError as error:
            raise UnreadableSessionAnswerError(error) from error

    def sweep(self, unused_since: datetime) -> None:
        self._stop_unused(unused_since)
        self._remove_orphans()

    def ensure_datarecord_session(
        self, project_uuid: UUID, user: AuthenticatedUserResult
    ) -> tuple[DatarecordSession, list[str]]:
        return self._ensure(self.user_service.get_owned_project(project_uuid, user), user)

    def _ensure(
        self, project: Project, user: AuthenticatedUserResult
    ) -> tuple[DatarecordSession, list[str]]:
        session = self._locked_session(project, user)
        if session.status == DatarecordSessionStatus.ACTIVE and not self._is_healthy(session):
            logger.warning("Datarecord session %s does not answer, restarting it", session.uuid)
            self._stop(session)
        skipped: list[str] = []
        while session.status == DatarecordSessionStatus.STOPPED:
            skipped = self._start(session, project, user)
            self.db.commit()
            session = self._locked_session(project, user)
        session.last_used_at = datetime.now(UTC)
        return session, skipped

    def _locked_session(self, project: Project, user: AuthenticatedUserResult) -> DatarecordSession:
        query = (
            self.db.query(DatarecordSession)
            .filter_by(user_id=user.id, project_id=project.id)
            .with_for_update()
            .populate_existing()
        )
        session = query.one_or_none()
        if session is not None:
            return session
        new_session = insert(DatarecordSession).values(
            user_id=user.id,
            project_id=project.id,
            status=DatarecordSessionStatus.STOPPED,
            generation=0,
            quack_token=secrets.token_urlsafe(32),
            api_secret=secrets.token_urlsafe(32),
        )
        self.db.execute(
            new_session.on_conflict_do_nothing(index_elements=["user_id", "project_id"])
        )
        return query.one()

    def _stop_unused(self, unused_since: datetime) -> None:
        query = (
            self.db.query(DatarecordSession)
            .filter(
                DatarecordSession.status == DatarecordSessionStatus.ACTIVE,
                DatarecordSession.last_used_at < unused_since,
            )
            .with_for_update(skip_locked=True)
            .populate_existing()
            .limit(1)
        )
        while (session := query.one_or_none()) is not None:
            self._stop(session)
            logger.info(
                "Stopped datarecord session %s, unused since %s",
                session.uuid,
                session.last_used_at,
            )
            self.db.commit()

    def _remove_orphans(self) -> None:
        if not self.db.scalar(select(func.pg_try_advisory_xact_lock(_STARTING_LOCK))):
            logger.info("A session is starting or another sweep runs, leaving orphans for later")
            return
        active = select(DatarecordSession.instance_ref).filter_by(
            status=DatarecordSessionStatus.ACTIVE
        )
        for ref in self.launcher.list() - set(self.db.scalars(active)):
            self.launcher.stop(ref)
            logger.info("Removed orphaned datarecord session container %s", ref)
        self.db.commit()

    def _start(
        self, session: DatarecordSession, project: Project, user: AuthenticatedUserResult
    ) -> list[str]:
        self.db.execute(select(func.pg_advisory_xact_lock_shared(_STARTING_LOCK)))
        spec = DatarecordSessionSpec(
            session_uuid=session.uuid,
            user_uuid=user.uuid,
            project_uuid=project.uuid,
            store_root=f"s3://{self.bucket}/{project.uuid}/",
            s3_credential=project_read_credential(project.uuid),
            quack_token=session.quack_token,
            api_secret=session.api_secret,
        )
        instance = self.launcher.start(spec)
        session.instance_ref = instance.ref
        session.endpoint = instance.endpoint
        try:
            self._wait_until_healthy(session)
            skipped = self._replay(session, project)
        except Exception:
            self.launcher.stop(instance.ref)
            raise
        session.status = DatarecordSessionStatus.ACTIVE
        session.generation += 1
        session.started_at = session.last_used_at = datetime.now(UTC)
        logger.info(
            "Started datarecord session %s (generation %d)", session.uuid, session.generation
        )
        return skipped

    def _stop(self, session: DatarecordSession) -> None:
        ref, _ = _instance(session)
        self.quack_upstreams.stopped(_quack_upstream(session))
        self.launcher.stop(ref)
        session.status = DatarecordSessionStatus.STOPPED
        session.instance_ref = None
        session.endpoint = None

    def _replay(self, session: DatarecordSession, project: Project) -> list[str]:
        registrations = (
            self.db.query(DatarecordSessionRegistration)
            .filter_by(datarecord_session_id=session.id)
            .order_by(DatarecordSessionRegistration.id)
            .all()
        )
        skipped: list[str] = []
        for registration in registrations:
            try:
                self._apply(session, registration)
            except HTTPException as error:
                if error.status_code not in _PASSED_THROUGH_STATUS_CODES:
                    raise
                logger.warning(
                    "Skipped registration %r of project %s on replay, the session answered %d: %s",
                    registration.name,
                    project.uuid,
                    error.status_code,
                    error.detail,
                )
                skipped.append(registration.name)
        return skipped

    def _is_healthy(self, session: DatarecordSession) -> bool:
        try:
            response = self._send(_api(session), "GET", "/health")
        except httpx2.HTTPError:
            return False
        return response.is_success

    def _wait_until_healthy(self, session: DatarecordSession) -> None:
        deadline = time.monotonic() + HEALTH_TIMEOUT
        while not self._is_healthy(session):
            if time.monotonic() > deadline:
                raise BackendError(
                    status_code=503, detail="The datarecord session did not become healthy"
                )
            time.sleep(HEALTH_INTERVAL)

    def _apply(
        self, session: DatarecordSession, registration: DatarecordSessionRegistration
    ) -> httpx2.Response:
        if registration.kind == "diff":
            body = {
                "kind": "diff",
                "store": registration.store,
                "after": str(registration.revision_uuid),
                "before": str(registration.before_revision_uuid),
            }
        else:
            body = {
                "kind": registration.kind,
                "store": registration.store,
                "revision": str(registration.revision_uuid),
                "packs": registration.packs,
            }
        return self._request(session, "PUT", f"/registrations/{registration.name}", json=body)

    def _request(
        self, session: DatarecordSession, method: str, path: str, json: Any = None
    ) -> httpx2.Response:
        """Call `session`, passing on its 404 and 422."""
        try:
            response = self._send(_api(session), method, path, json=json)
        except httpx2.TransportError as error:
            raise _unanswered(
                error, f"The datarecord session {session.uuid} did not answer {method} {path}"
            ) from error
        if response.status_code in _PASSED_THROUGH_STATUS_CODES:
            detail = _json_detail(response)
            if detail is None:
                raise BackendError(
                    status_code=502,
                    detail=f"The datarecord session {session.uuid} answered {method} {path} "
                    f"with {response.status_code} but no JSON detail: {response.text}",
                )
            raise HTTPException(status_code=response.status_code, detail=detail)
        response.raise_for_status()
        return response

    def _send(
        self, api: DatarecordSessionApiResult, method: str, path: str, json: Any = None
    ) -> httpx2.Response:
        return self.http.request(
            method,
            f"{api.url}{path}",
            json=json,
            headers={"Authorization": f"Bearer {api.secret}"},
        )

    def _find_registration(
        self, session: DatarecordSession, name: str
    ) -> DatarecordSessionRegistration | None:
        return (
            self.db.query(DatarecordSessionRegistration)
            .filter_by(datarecord_session_id=session.id, name=name)
            .one_or_none()
        )

    def _get_registration(
        self, session: DatarecordSession, name: str
    ) -> DatarecordSessionRegistration:
        registration = self._find_registration(session, name)
        if registration is None:
            raise HTTPException(status_code=404, detail=f"Registration {name!r} not found")
        return registration


async def run_datarecord_session_sweeps() -> None:
    while True:
        try:
            await asyncio.to_thread(_sweep_datarecord_sessions)
        except Exception:
            logger.exception("Sweeping datarecord sessions failed")
        await asyncio.sleep(SWEEP_INTERVAL)


def _sweep_datarecord_sessions() -> None:
    with Session(get_engine()) as db:
        service = DatarecordSessionService(
            db,
            UserService(db),
            get_datarecord_session_launcher(),
            get_datarecord_session_http(),
            s3_bucket_name(),
            get_quack_upstreams(),
        )
        service.sweep(idle_cutoff())


def idle_cutoff() -> datetime:
    """Since when a session must be unused for the sweep to stop it. `last_used_at` can
    be behind the last query by the interval between two touches, and by the time a
    Quack check is answered without one."""
    behind = QUACK_TOUCH_INTERVAL + timedelta(seconds=QUACK_UPSTREAM_SECONDS)
    return datetime.now(UTC) - datarecord_session_max_idle() - behind


def _instance(session: DatarecordSession) -> tuple[str, str]:
    if session.instance_ref is None or session.endpoint is None:
        raise BackendError(
            detail=f"Datarecord session {session.uuid} is active without an instance"
        )
    return session.instance_ref, session.endpoint


def _quack_upstream(session: DatarecordSession) -> str:
    """The address Caddy proxies the Quack requests of `session` to."""
    _, endpoint = _instance(session)
    return f"{endpoint}:{DATARECORD_SESSION_QUACK_PORT}"


def _api(session: DatarecordSession) -> DatarecordSessionApiResult:
    _, endpoint = _instance(session)
    return DatarecordSessionApiResult(
        session=session.uuid,
        url=f"http://{endpoint}:{DATARECORD_SESSION_API_PORT}",
        secret=session.api_secret,
    )


def _unanswered(error: httpx2.TransportError, detail: str) -> BackendError:
    timed_out = isinstance(error, httpx2.ReadTimeout)
    return BackendError(status_code=504 if timed_out else 502, detail=f"{detail}: {error!r}")


def _json_detail(response: httpx2.Response) -> JsonValue:
    """The `detail` of the session's error answer, or None when its body is no JSON object."""
    try:
        body = response.json()
    except ValueError:
        return None
    return body.get("detail") if isinstance(body, dict) else None
