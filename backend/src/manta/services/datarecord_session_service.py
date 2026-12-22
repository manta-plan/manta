# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import asyncio
import json
import logging
import secrets
import time
from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from itertools import chain
from typing import Any
from uuid import UUID

import httpx2
from fastapi import Depends, HTTPException
from pydantic import JsonValue, TypeAdapter, ValidationError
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
    DatarecordSessionStatus,
    Project,
)
from manta.routes.v1.requests.datarecord_session_request import (
    PutDatarecordSessionRegistrationRequest,
)
from manta.services.datarecord_session_launcher import (
    DATARECORD_SESSION_API_PORT,
    DATARECORD_SESSION_QUACK_PORT,
    DatarecordSessionLauncher,
    DatarecordSessionSpec,
)
from manta.services.errors import (
    BackendError,
    InvalidRequestError,
    MantaError,
    NotFoundError,
    UnreadableSessionAnswerError,
)
from manta.services.quack_upstreams import QUACK_UPSTREAM_SECONDS, QuackUpstreams
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.datarecord_session_result import (
    CommitDatarecordSessionResult,
    DatarecordSessionApiResult,
    DatarecordSessionErrorLine,
    DatarecordSessionRegistrationLine,
    DatarecordSessionRegistrationResult,
    DatarecordSessionStepLine,
    OpenDatarecordSessionLine,
    OpenDatarecordSessionResult,
    OpenDatarecordSessionResultLine,
    QuackConnectionResult,
    QuackUpstreamResult,
)
from manta.services.user_service import UserService

logger = logging.getLogger(__name__)

QUACK_URI = "/quack"
HEALTH_TIMEOUT = 30.0
HEALTH_INTERVAL = 0.2
_PASSED_ON: dict[int, tuple[type[MantaError], str]] = {
    404: (NotFoundError, "record.not_found"),
    422: (InvalidRequestError, "record.refused"),
}
NO_SESSION_CODE = "session.not_running"
SWEEP_INTERVAL = 60.0
QUACK_TOUCH_INTERVAL = timedelta(minutes=1)
_STARTING_LOCK = 4_172_903_516
_REGISTRATION_LINE = TypeAdapter(DatarecordSessionRegistrationLine)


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
    ) -> Iterator[OpenDatarecordSessionLine]:
        """The lines of the start of the session of `project_uuid`: a `start` step, then a
        `health` step, and the result. A session that runs and answers answers the result alone.

        The first line is ready when this returns, so an unknown project, a project of another
        user, or a failure to lock the session's row raises before it. The request's own
        database session is never used, so no connection of the pool waits for a second. The
        lines that follow run in a database session of their own, which keeps the row locked
        until the last line, and a failure then is an error line."""
        return _error_line_after_first(self._open_in_own_session(project_uuid, user))

    def quack_upstream(
        self, project_uuid: UUID, user: AuthenticatedUserResult
    ) -> QuackUpstreamResult:
        project = self.user_service.get_owned_project(project_uuid, user)
        session = self._active(project, user)
        self._touch(session)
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
    ) -> Iterator[DatarecordSessionRegistrationLine]:
        """The lines of the session's build of a registration, each as it arrives, with no
        row locked.

        The first line is ready when this returns, so a missing session, a 404 or 422 of the
        session, or a failure to reach it raises before it. A failure after it is an error line.
        A stream that the session ends with no `result` or `error` line ends as it is."""
        api = self._running(project_uuid, user)
        return _error_line_after_first(self._registration_lines(api, name, request))

    def get_registration(
        self, project_uuid: UUID, user: AuthenticatedUserResult, name: str
    ) -> DatarecordSessionRegistrationResult:
        api = self._running(project_uuid, user)
        return _registration(api, self._request(api, "GET", f"/registrations/{name}"))

    def delete_registration(
        self, project_uuid: UUID, user: AuthenticatedUserResult, name: str
    ) -> None:
        api = self._running(project_uuid, user)
        self._request(api, "DELETE", f"/registrations/{name}")

    def running(
        self, project: Project, user: AuthenticatedUserResult
    ) -> DatarecordSessionApiResult:
        """Return the API of the running session of `project`, and mark the session as used.

        No row is locked on return, so the calls that follow hold no lock. If the
        project has no running session, this raises a 409 `session.not_running`, because
        only `open` starts one."""
        session = self._check(project, user)
        api = _api(session, project.uuid)
        self._touch(session)
        return api

    def require_answering(self, api: DatarecordSessionApiResult) -> None:
        """Raise a 409 `session.not_running` unless the session at `api` passes its
        health check.

        No row is locked during the check. Call this before claiming a revision for a
        commit. If the session cannot be reached after the claim, the commit fails with
        a 502 and leaves the claim behind, whereas this 409 leaves nothing behind."""
        try:
            healthy = self._send(api, "GET", "/health").is_success
        except httpx2.HTTPError:
            healthy = False
        if not healthy:
            raise no_session(api.project)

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
            raise BackendError(
                status_code=504 if isinstance(error, httpx2.ReadTimeout) else 502,
                detail=f"The datarecord session {api.session} did not answer the commit of claim "
                f"{claim}, so revision {claim} may still be committed: {error!r}",
            ) from error
        detail = _json_detail(response) if response.status_code == 422 else None
        if isinstance(detail, dict) and detail.get("code") is not None:
            raise _passed_on(422, detail)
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

    def _running(
        self, project_uuid: UUID, user: AuthenticatedUserResult
    ) -> DatarecordSessionApiResult:
        return self.running(self.user_service.get_owned_project(project_uuid, user), user)

    def _active(self, project: Project, user: AuthenticatedUserResult) -> DatarecordSession:
        session = (
            self.db.query(DatarecordSession)
            .filter_by(
                user_id=user.id, project_id=project.id, status=DatarecordSessionStatus.ACTIVE
            )
            .one_or_none()
        )
        if session is None:
            raise no_session(project.uuid)
        return session

    def _check(self, project: Project, user: AuthenticatedUserResult) -> DatarecordSession:
        """Return the session of `project`, with its row locked in shared mode.

        The shared lock waits until a start in progress ends. If the session is not
        running, this raises a 409 `session.not_running` and leaves the row as it is,
        because only `open` restarts a session.

        There is no health check here, because a hung container would hold the lock for
        as long as it takes to answer. If the session is gone, the registration call
        that follows fails to connect and gives the same 409. If that call times out, it
        gives a 504. A commit calls `require_answering` once the lock is released."""
        session = (
            self.db.query(DatarecordSession)
            .filter_by(user_id=user.id, project_id=project.id)
            .with_for_update(read=True)
            .populate_existing()
            .one_or_none()
        )
        if session is None or session.status != DatarecordSessionStatus.ACTIVE:
            self.db.rollback()
            raise no_session(project.uuid)
        return session

    def _touch(self, session: DatarecordSession) -> None:
        """Mark `session` used, unless another request holds its row or marked it within
        `QUACK_TOUCH_INTERVAL`, and release the row."""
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

    def _open_in_own_session(
        self, project_uuid: UUID, user: AuthenticatedUserResult
    ) -> Iterator[OpenDatarecordSessionLine]:
        """`_open_lines` on a database session of its own, because the stream outlives the
        request's."""
        with Session(self.db.get_bind()) as db:
            service = DatarecordSessionService(
                db, UserService(db), self.launcher, self.http, self.bucket, self.quack_upstreams
            )
            yield from service._open_lines(project_uuid, user)

    def _open_lines(
        self, project_uuid: UUID, user: AuthenticatedUserResult
    ) -> Iterator[OpenDatarecordSessionLine]:
        project = self.user_service.get_owned_project(project_uuid, user)
        session = self._locked_session(project, user)
        if session.status == DatarecordSessionStatus.ACTIVE and not self._is_healthy(
            session, project
        ):
            logger.warning("Datarecord session %s does not answer, restarting it", session.uuid)
            self._stop(session)
        while session.status == DatarecordSessionStatus.STOPPED:
            yield from self._start(session, project, user)
            self.db.commit()
            session = self._locked_session(project, user)
        session.last_used_at = datetime.now(UTC)
        result = OpenDatarecordSessionResult(
            status=session.status,
            generation=session.generation,
            quack=QuackConnectionResult(uri=QUACK_URI, token=session.quack_token),
        )
        self.db.commit()
        yield OpenDatarecordSessionResultLine(result=result)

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
    ) -> Iterator[DatarecordSessionStepLine]:
        """Start the container of `session`, and say its two steps before each begins."""
        self.db.execute(select(func.pg_advisory_xact_lock_shared(_STARTING_LOCK)))
        session.quack_token = secrets.token_urlsafe(32)
        spec = DatarecordSessionSpec(
            session_uuid=session.uuid,
            user_uuid=user.uuid,
            project_uuid=project.uuid,
            store_root=f"s3://{self.bucket}/{project.uuid}/",
            s3_credential=project_read_credential(project.uuid),
            quack_token=session.quack_token,
            api_secret=session.api_secret,
        )
        yield DatarecordSessionStepLine(step="start")
        instance = self.launcher.start(spec)
        session.instance_ref = instance.ref
        session.endpoint = instance.endpoint
        try:
            yield DatarecordSessionStepLine(step="health")
            self._wait_until_healthy(session, project)
        except BaseException:
            self.launcher.stop(instance.ref)
            raise
        session.status = DatarecordSessionStatus.ACTIVE
        session.generation += 1
        session.started_at = session.last_used_at = datetime.now(UTC)
        logger.info(
            "Started datarecord session %s (generation %d)", session.uuid, session.generation
        )

    def _stop(self, session: DatarecordSession) -> None:
        ref, _ = _instance(session)
        self.quack_upstreams.stopped(_quack_upstream(session))
        self.launcher.stop(ref)
        session.status = DatarecordSessionStatus.STOPPED
        session.instance_ref = None
        session.endpoint = None

    def _is_healthy(self, session: DatarecordSession, project: Project) -> bool:
        try:
            response = self._send(_api(session, project.uuid), "GET", "/health")
        except httpx2.HTTPError:
            return False
        return response.is_success

    def _wait_until_healthy(self, session: DatarecordSession, project: Project) -> None:
        deadline = time.monotonic() + HEALTH_TIMEOUT
        while not self._is_healthy(session, project):
            if time.monotonic() > deadline:
                raise BackendError(
                    status_code=503, detail="The datarecord session did not become healthy"
                )
            time.sleep(HEALTH_INTERVAL)

    def _request(
        self, api: DatarecordSessionApiResult, method: str, path: str, json: Any = None
    ) -> httpx2.Response:
        """Call the session at `api`, passing on its 404 and 422."""
        try:
            response = self._send(api, method, path, json=json)
        except httpx2.TransportError as error:
            raise _unanswered(error, _did_not_answer(api, method, path), api.project) from error
        _raise_for_status(api, method, path, response)
        return response

    def _registration_lines(
        self,
        api: DatarecordSessionApiResult,
        name: str,
        request: PutDatarecordSessionRegistrationRequest,
    ) -> Iterator[DatarecordSessionRegistrationLine]:
        """Stream `PUT /registrations/{name}` of the session at `api`, line by line, up to its
        `result` or `error` line. The httpx read timeout of the client applies to each wait for
        the next chunk, not to the call."""
        path = f"/registrations/{name}"
        started = False
        try:
            with self.http.stream(
                "PUT",
                f"{api.url}{path}",
                json=request.model_dump(mode="json"),
                headers={"Authorization": f"Bearer {api.secret}"},
            ) as response:
                if response.is_error:
                    response.read()
                _raise_for_status(api, "PUT", path, response)
                for text in response.iter_lines():
                    if not text.strip():
                        continue
                    line = _registration_line(api, text)
                    started = True
                    yield line
                    if line.type != "step":
                        return
        except httpx2.TransportError as error:
            if started:
                raise
            raise _unanswered(error, _did_not_answer(api, "PUT", path), api.project) from error

    def _send(
        self, api: DatarecordSessionApiResult, method: str, path: str, json: Any = None
    ) -> httpx2.Response:
        return self.http.request(
            method,
            f"{api.url}{path}",
            json=json,
            headers={"Authorization": f"Bearer {api.secret}"},
        )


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


def _api(session: DatarecordSession, project_uuid: UUID) -> DatarecordSessionApiResult:
    _, endpoint = _instance(session)
    return DatarecordSessionApiResult(
        session=session.uuid,
        project=project_uuid,
        url=f"http://{endpoint}:{DATARECORD_SESSION_API_PORT}",
        secret=session.api_secret,
    )


def no_session(project_uuid: UUID) -> HTTPException:
    """The 409 of a project with no running session, which `detail.code` sets apart from
    the 409 of a commit whose reference moved."""
    return HTTPException(
        status_code=409,
        detail={
            "code": NO_SESSION_CODE,
            "message": f"No active datarecord session for project {project_uuid}, "
            f"open it with POST /v1/projects/{project_uuid}/datarecord-session",
        },
    )


def _unanswered(error: httpx2.TransportError, detail: str, project: UUID) -> HTTPException:
    """Return the error for a call that the session did not answer.

    A read timeout gives a 504, because the session is busy. Any other transport error
    gives a 409 `session.not_running`, because a session that refuses or drops the
    connection is gone."""
    if isinstance(error, httpx2.ReadTimeout):
        return BackendError(status_code=504, detail=f"{detail}: {error!r}")
    return no_session(project)


def _did_not_answer(api: DatarecordSessionApiResult, method: str, path: str) -> str:
    return f"The datarecord session {api.session} did not answer {method} {path}"


def _raise_for_status(
    api: DatarecordSessionApiResult, method: str, path: str, response: httpx2.Response
) -> None:
    """Pass on the 404 or 422 of the session as its own. Any other error status raises."""
    if response.status_code in _PASSED_ON:
        detail = _json_detail(response)
        if detail is None:
            raise BackendError(
                status_code=502,
                detail=f"The datarecord session {api.session} answered {method} {path} "
                f"with {response.status_code} but no JSON detail: {response.text}",
            )
        raise _passed_on(response.status_code, detail)
    response.raise_for_status()


def _passed_on(status_code: int, detail: JsonValue) -> MantaError:
    """Return the session's 404 or 422 as a `MantaError` that keeps the keys of its `detail`.

    If `detail` has no `code`, or an empty one, the code is `record.not_found` for a 404
    and `record.refused` for a 422. If `detail` has no `message`, or an empty one, the
    message is the whole `detail` as JSON. The message is also JSON if `detail` is
    neither text nor a mapping, such as the list for a request that the session cannot
    read.
    """
    error, code = _PASSED_ON[status_code]
    if not isinstance(detail, dict):
        return error(code, detail if isinstance(detail, str) else json.dumps(detail))
    extra = {key: value for key, value in detail.items() if key not in {"code", "message"}}
    message = detail.get("message") or json.dumps(detail)
    return error(str(detail.get("code") or code), str(message), extra=extra)


def _registration_line(
    api: DatarecordSessionApiResult, text: str
) -> DatarecordSessionRegistrationLine:
    try:
        return _REGISTRATION_LINE.validate_json(text)
    except ValidationError as error:
        raise BackendError(
            status_code=502,
            detail=f"The datarecord session {api.session} sent a registration line "
            f"the backend cannot read: {error}",
        ) from error


def _error_line_after_first[Line](
    lines: Iterator[Line],
) -> Iterator[Line | DatarecordSessionErrorLine]:
    """`lines`, with its first line already taken, so that a failure raises before the 200 goes
    out, and with any failure after it ended by an error line of the step it was in."""
    first = next(lines)
    return _lines_ending_in_error(first, lines)


def _lines_ending_in_error[Line](
    first: Line, rest: Iterator[Line]
) -> Iterator[Line | DatarecordSessionErrorLine]:
    step = ""
    try:
        for line in chain([first], rest):
            if isinstance(line, DatarecordSessionStepLine):
                step = line.step
            yield line
    except Exception as error:
        yield DatarecordSessionErrorLine(step=step, detail=_failure_detail(error))


def _failure_detail(error: Exception) -> str:
    """The `detail` of the error line for `error`, which logs the faults of the backend."""
    if isinstance(error, MantaError):
        return error.message
    if isinstance(error, HTTPException | BackendError):
        return str(error.detail)
    if isinstance(error, httpx2.TransportError):
        return f"The datarecord session did not answer: {error!r}"
    logger.exception("A datarecord session stream failed", exc_info=error)
    return "The backend failed to continue the stream"


def _registration(
    api: DatarecordSessionApiResult, response: httpx2.Response
) -> DatarecordSessionRegistrationResult:
    try:
        return DatarecordSessionRegistrationResult.from_session(response.json())
    except (ValueError, ValidationError) as error:
        raise BackendError(
            status_code=502,
            detail=f"The datarecord session {api.session} answered a registration "
            f"the backend cannot read: {error}",
        ) from error


def _json_detail(response: httpx2.Response) -> JsonValue:
    """The `detail` of the session's error answer, or None when its body is no JSON object."""
    try:
        body = response.json()
    except ValueError:
        return None
    return body.get("detail") if isinstance(body, dict) else None
