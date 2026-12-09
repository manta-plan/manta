# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import json
import logging
import re
import time
import zipfile
from collections.abc import Iterator
from contextlib import suppress
from dataclasses import dataclass
from typing import TYPE_CHECKING
from urllib.parse import urlparse
from uuid import UUID, uuid4

from fastapi import Depends, HTTPException, status
from playbook.blocks import DEBUG_FILES_META, RevisionRef
from playbook.playbooks import BlockStep, Playbook, Step, parse_doc, plan, playbook_from_doc

# TODO(post-MVP): a direct dependency on one concrete block library here is an
# MVP corner-cut, not the intended shape — see the TODO on these two
# dependencies in backend/pyproject.toml.
from playbook_library import library_catalogue
from prefect.client.orchestration import get_client
from prefect.client.schemas.filters import (
    ArtifactFilter,
    ArtifactFilterFlowRunId,
    ArtifactFilterKey,
    FlowRunFilter,
    FlowRunFilterId,
    FlowRunFilterParentFlowRunId,
    FlowRunFilterState,
    FlowRunFilterStateType,
    LogFilter,
    LogFilterFlowRunId,
)
from prefect.client.schemas.objects import TERMINAL_STATES, FlowRun, StateType
from prefect.deployments import run_deployment
from prefect.exceptions import ObjectNotFound
from prefect.states import Cancelling
from runner.flows import (
    DEBUG_ARTIFACT_KEY,
    OUTPUT_ARTIFACT_KEY,
    PLAYBOOK_DEPLOYMENT,
    TIMED_OUT_STATE_NAME,
    catalogue_parameter,
    parse_catalogue_parameter,
)
from sqlalchemy import desc, func, select
from sqlalchemy.orm import Session

from manta.config.database_config import get_db_session
from manta.config.run_limit_config import max_concurrent_runs_per_user
from manta.entities import Project, Run
from manta.services.datarecord_store_file_service import (
    ROOT_REFERENCE,
    DatarecordStoreFileService,
    StoreFile,
    StoreReference,
)
from manta.services.debug_download_token import (
    DebugDownloadGrant,
    read_debug_download,
    sign_debug_download,
)
from manta.services.errors import AuthorizationError, StoreNotFoundError
from manta.services.playbook_service import PlaybookService
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.run_result import (
    CreateRunResult,
    DataRecordResult,
    DebugDownloadResult,
    GetRunDebugFilesResult,
    GetRunLogsResult,
    GetRunResult,
    GetRunStepsResult,
    GetRunSummaryResult,
    ListRunsResult,
    ListUserRunsResult,
    PublishedRunResult,
    PublishRunResultsResult,
    RunDebugFileResult,
    RunStepResult,
    UserRunResult,
)
from manta.services.s3_file_storage_service import S3FileStorageService
from manta.services.user_service import UserService

if TYPE_CHECKING:
    from manta.services.datarecord_store_service import DatarecordStoreService

logger = logging.getLogger(__name__)

_USER_RUNS_STATUS_SCAN = 50
"""How many of a user's newest runs list_user_runs() looks through for a status. A
run's status is only known to Prefect, one request per run."""


TIMED_OUT_STATUS = "TIMED_OUT"
"""The status of a run, or of one of its steps, that exceeded its timeout."""

STOPPED_BY_USER_MESSAGE = "Stopped by the user."
"""The message of the Prefect state of a run its user stopped."""

RUN_LOG_PAGE_SIZE = 200
"""The most log lines one read of a run's logs returns. It is also the most Prefect
returns for a read that names no limit, and it is named here so that a change to the
Prefect server's settings cannot change what the endpoint returns."""

_RUN_LIMIT_LOCK_CLASS = 1
"""The first key of the advisory lock that admits one of a user's run requests at a time;
the second is the user's id. Any other advisory lock in the backend needs a first key of
its own."""


RESULT_BLOCKS = frozenset(
    {
        "overnight_capacity_expansion",
        "myopic_capacity_expansion",
        "perfect_capacity_expansion",
        "rolling_horizon_dispatch",
    }
)
"""The blocks whose output revision is a result of a run, which `publish_results` adds to
the store as a reference."""

RESULT_KIND = "result"
"""The `kind` a published result reference carries."""

RUN_ID_LENGTH = 8
"""How many hex digits of a run's uuid a published reference's name and label carry."""


class PrefectUnavailableError(Exception):
    pass


def ensure_prefect_ready() -> None:
    """Called once at app startup (see main.create_app()) — confirms the
    configured Prefect API (PREFECT_API_URL) is actually reachable, the same
    way S3FileStorageService.ensure_bucket_exists() confirms S3 is."""
    with get_client(sync_client=True) as client:
        error = client.api_healthcheck()
    if error is not None:
        raise PrefectUnavailableError(f"Prefect API is not reachable: {error}") from error


def _read_flow_runs(flow_run_ids: list[UUID]) -> dict[UUID, FlowRun]:
    if not flow_run_ids:
        return {}
    with get_client(sync_client=True) as client:
        flow_runs = {}
        for flow_run_id in flow_run_ids:
            flow_runs[flow_run_id] = client.read_flow_run(flow_run_id)
        return flow_runs


def _read_existing_flow_runs(flow_run_ids: list[UUID]) -> dict[UUID, FlowRun]:
    """Like `_read_flow_runs`, but leaves out a flow run Prefect no longer has. For the
    deletion preflight only: an earlier, partly failed delete may have removed some."""
    if not flow_run_ids:
        return {}
    with get_client(sync_client=True) as client:
        flow_runs = {}
        for flow_run_id in flow_run_ids:
            with suppress(ObjectNotFound):
                flow_runs[flow_run_id] = client.read_flow_run(flow_run_id)
        return flow_runs


def _count_active_flow_runs(flow_run_ids: list[UUID]) -> int:
    """How many of the flow runs have not reached a final Prefect state. One that is
    still queued counts, and one Prefect no longer has does not."""
    if not flow_run_ids:
        return 0
    with get_client(sync_client=True) as client:
        return client.count_flow_runs(
            flow_run_filter=FlowRunFilter(
                id=FlowRunFilterId(any_=flow_run_ids),
                state=FlowRunFilterState(
                    type=FlowRunFilterStateType(not_any_=list(TERMINAL_STATES))
                ),
            )
        )


def _run_already_finished(status: str) -> HTTPException:
    """The 409 for a request to stop a run that has reached a final state."""
    return HTTPException(
        status_code=409,
        detail=f"The run has already finished ({status}), so it cannot be stopped",
    )


def _cancel_flow_run(flow_run_id: UUID) -> FlowRun:
    """Ask Prefect to cancel a playbook's flow run, and return the flow run as it is then.

    Prefect sets a queued flow run to `CANCELLED` at once, as nothing executes it yet. It
    sets a claimed or running one to `CANCELLING`, and the playbook worker then ends its
    process. That process cancels the step it was waiting for on its way out (see
    runner.flows._wait_for_block_run), which stops the step's container.

    A flow run that is already `CANCELLING` is left as it is, so asking twice is harmless.
    One that has finished is a 409, also when it finishes between the read and the request.
    """
    with get_client(sync_client=True) as client:
        flow_run = client.read_flow_run(flow_run_id)
        state = flow_run.state
        if state is not None and state.is_final():
            raise _run_already_finished(_flow_run_status(flow_run))
        if state is not None and state.type == StateType.CANCELLING:
            return flow_run

        client.set_flow_run_state(flow_run_id, Cancelling(message=STOPPED_BY_USER_MESSAGE))
        flow_run = client.read_flow_run(flow_run_id)

    state = flow_run.state
    if state is not None and state.type in (StateType.CANCELLING, StateType.CANCELLED):
        return flow_run
    if state is not None and state.is_final():
        raise _run_already_finished(_flow_run_status(flow_run))
    raise HTTPException(
        status_code=status.HTTP_502_BAD_GATEWAY,
        detail=f"Prefect did not cancel the run, which is still {_flow_run_status(flow_run)}",
    )


def _read_flow_run_logs(flow_run_id: UUID, offset: int) -> list[str]:
    """The messages of one flow run's own log, oldest first: at most RUN_LOG_PAGE_SIZE
    of them, starting after the first `offset`. The log of a child flow run is not part
    of it."""
    with get_client(sync_client=True) as client:
        logs = client.read_logs(
            log_filter=LogFilter(flow_run_id=LogFilterFlowRunId(any_=[flow_run_id])),
            limit=RUN_LOG_PAGE_SIZE,
            offset=offset,
        )
        return [log.message for log in logs]


def _read_block_runs(client, flow_run_id: UUID) -> list[FlowRun]:
    """The flow run of every block a playbook's flow run has dispatched so far."""
    return client.read_flow_runs(
        flow_run_filter=FlowRunFilter(
            parent_flow_run_id=FlowRunFilterParentFlowRunId(any_=[flow_run_id])
        )
    )


def _read_flow_run_with_block_runs(flow_run_id: UUID) -> tuple[FlowRun, list[FlowRun]]:
    """A playbook's flow run, plus the flow run of every block it has dispatched so far.

    Each block runs as a child flow run of its playbook's flow run (see
    runner.flows.PrefectBlockRunner). `parent_flow_run_id` is the filter that finds
    those — not `parent_task_run_id`, which matches something else entirely.
    """
    with get_client(sync_client=True) as client:
        flow_run = client.read_flow_run(flow_run_id)
        return flow_run, _read_block_runs(client, flow_run_id)


def _latest_block_runs_by_step_name(block_runs: list[FlowRun]) -> dict[str, FlowRun]:
    """Each step's block run, by the step name it was dispatched with. Should a step
    ever have more than one (the playbook run was retried), the latest wins."""
    return {
        block_run.parameters["step_name"]: block_run
        for block_run in sorted(block_runs, key=lambda block_run: block_run.created)
    }


def _step_not_found(step_name: str) -> HTTPException:
    """The 404 for a step name the run's playbook has no step of."""
    return HTTPException(
        status_code=404, detail=f"Step {step_name} not found in the run's playbook"
    )


def _step_block_run(flow_run: FlowRun, block_runs: list[FlowRun], step_name: str) -> FlowRun | None:
    """The block run of the step `step_name` of a playbook's flow run, or None for a
    step with no block run: one that has not started, is skipped, or runs a nested
    playbook. A name the playbook has no step of is a 404."""
    if step_name not in {step.id for step in _flow_run_playbook(flow_run).steps}:
        raise _step_not_found(step_name)
    return _latest_block_runs_by_step_name(block_runs).get(step_name)


def _flow_run_status(flow_run: FlowRun) -> str:
    """A flow run's status: the type of its Prefect state, except for a timeout.

    Prefect has no state type for a flow run that exceeded its timeout. Such a run
    is `FAILED`, and only the name of its state says why. A caller has to tell it
    from a run that failed for another reason, so it gets a status of its own.
    """
    state = flow_run.state
    if state is None:
        return "UNKNOWN"
    if state.type == StateType.FAILED and state.name == TIMED_OUT_STATE_NAME:
        return TIMED_OUT_STATUS
    return state.type.value


def _flow_run_data_record(flow_run: FlowRun) -> DataRecordResult:
    # TODO(post-MVP): a shortcut for the MVP — the revision a run started from is read
    # back from the parameters Prefect stored on its flow run, since Manta doesn't
    # persist it itself. Store it on Run itself once data records are tracked in
    # Manta's database.
    return _data_record_result(flow_run.parameters["revision"])


def _flow_run_debug(flow_run: FlowRun) -> bool:
    """Whether a flow run was dispatched with `debug`: a run as created, or a block run
    as the playbook run decided for its step. Read back from the flow run's parameters
    as `_flow_run_data_record` reads its revision. A flow run dispatched before flows had
    `debug` has no such parameter, and ran without."""
    return flow_run.parameters.get("debug", False)


def _data_record_result(data: dict) -> DataRecordResult:
    """A revision as runner.flows passes it around (RevisionRef.to_dict()), for the API."""
    ref = RevisionRef.from_dict(data)
    return DataRecordResult(store_url=ref.store, revision_uuid=ref.id)


def _flow_run_ids(runs: list[Run]) -> list[UUID]:
    """The Prefect flow run of each run that has one, which every run but a snapshot does."""
    return [run.prefect_flow_run_id for run in runs if run.prefect_flow_run_id is not None]


def _run_status(run: Run, flow_runs: dict[UUID, FlowRun]) -> str:
    """A snapshot run's recorded status, or else its Prefect flow run's."""
    if run.snapshot is not None:
        return run.snapshot["status"]
    return _flow_run_status(flow_runs[run.prefect_flow_run_id])


@dataclass(frozen=True)
class _Snapshot:
    """A run served as recorded in Run.snapshot, rather than read from Prefect. Its
    revisions are in the project's own copy of the store it ran on, at `store_url`."""

    data: dict
    store_url: str

    @property
    def status(self) -> str:
        return self.data["status"]

    def record(self, revision: str) -> DataRecordResult:
        return DataRecordResult(store_url=self.store_url, revision_uuid=UUID(revision))

    def steps(self) -> list[RunStepResult]:
        return [
            RunStepResult.model_validate(
                {
                    "debug": False,
                    **{key: value for key, value in step.items() if key != "logs"},
                    "output": None if step["output"] is None else self.record(step["output"]),
                }
            )
            for step in self.data["steps"]
        ]

    def step(self, step_name: str) -> dict:
        """The recorded step `step_name`. A name the run has no step of is a 404."""
        steps = {step["name"]: step for step in self.data["steps"]}
        if step_name not in steps:
            raise _step_not_found(step_name)
        return steps[step_name]

    def logs(self, step_name: str | None, offset: int) -> list[str]:
        """One page of the recorded log of the playbook's own flow run, or of `step_name`'s
        block run, as `_read_flow_run_logs` pages a log in Prefect."""
        lines = self.data["logs"] if step_name is None else self.step(step_name)["logs"]
        return lines[offset : offset + RUN_LOG_PAGE_SIZE]


def _flow_run_playbook(flow_run: FlowRun) -> Playbook:
    # TODO(post-MVP): the same shortcut as _flow_run_data_record — the playbook a run
    # was started with is rebuilt from its flow run's parameters (the document and
    # catalogue it was dispatched with), rather than looked up live in the library
    # by Run.playbook, which may have changed since. Read it from the playbook
    # entity once that exists (see the TODO on Run.playbook).
    parameters = flow_run.parameters
    return playbook_from_doc(
        parse_doc(parameters["playbook"]),
        catalogue=parse_catalogue_parameter(parameters["catalogue"]),
    )


def _read_block_run_records(
    block_runs: list[FlowRun], keys: list[str]
) -> dict[str, dict[UUID, DataRecordResult]]:
    """The revision each block run published under each of the artifact `keys`, by key
    and then by block run id. A block run that hasn't finished has none yet."""
    # TODO(post-MVP): a run's outputs are only found through the artifacts its block
    # runs publish to Prefect (see runner.flows.run_block). Once data records are
    # tracked in Manta's own database, a run's outputs are stored there instead.
    records: dict[str, dict[UUID, DataRecordResult]] = {key: {} for key in keys}
    if not block_runs:
        return records
    with get_client(sync_client=True) as client:
        artifacts = client.read_artifacts(
            artifact_filter=ArtifactFilter(
                flow_run_id=ArtifactFilterFlowRunId(
                    any_=[block_run.id for block_run in block_runs]
                ),
                key=ArtifactFilterKey(any_=keys),
            )
        )
    for artifact in artifacts:
        [row] = json.loads(artifact.data)
        records[artifact.key][artifact.flow_run_id] = _data_record_result(row)
    return records


def _read_block_run_debug_record(block_run: FlowRun) -> DataRecordResult | None:
    """The revision whose `meta` names the files a block run kept in debug: its output
    once it completed, or else the revision it published when its solve failed (see
    runner.flows.DEBUG_ARTIFACT_KEY). None for a block run that published neither."""
    records = _read_block_run_records([block_run], [OUTPUT_ARTIFACT_KEY, DEBUG_ARTIFACT_KEY])
    output = records[OUTPUT_ARTIFACT_KEY].get(block_run.id)
    return output if output is not None else records[DEBUG_ARTIFACT_KEY].get(block_run.id)


def _build_run_step_result(
    step: Step,
    active_step_names: set[str],
    block_runs_by_step_name: dict[str, FlowRun],
    outputs: dict[UUID, DataRecordResult],
) -> RunStepResult:
    block = step.block.name if isinstance(step, BlockStep) else None
    block_run = block_runs_by_step_name.get(step.id) if block is not None else None

    if block_run is not None:
        status = _flow_run_status(block_run)
    elif step.id not in active_step_names:
        status = "SKIPPED"
    elif block is None:
        # A nested playbook has no flow run of its own: its blocks run as children
        # of this run under their own step names, so they can't be told apart yet.
        # For the same reason it has no output either.
        status = "UNKNOWN"
    else:
        status = "NOT_STARTED"

    return RunStepResult(
        name=step.id,
        block=block,
        status=status,
        start_time=block_run.start_time if block_run is not None else None,
        end_time=block_run.end_time if block_run is not None else None,
        output=outputs.get(block_run.id) if block_run is not None else None,
        message=block_run.state.message
        if block_run is not None and block_run.state is not None
        else None,
        debug=block_run is not None and _flow_run_debug(block_run),
    )


def _block_title(block: str) -> str:
    """A block's name as a title: `rolling_horizon_dispatch` is `Rolling horizon dispatch`."""
    return block.replace("_", " ").capitalize()


def _scenario_reference(
    kinds: dict[str, str | None], revision: UUID, file: StoreFile
) -> str | None:
    """The name of the scenario reference of `file` that points to `revision`, or None.

    A reference is a scenario unless its effective kind is `result`: its own `kind`, else
    the `manta.kind` of its revision, as `kinds` gives them by name. A run does not record
    the scenario it started from, so when several scenarios share the revision the root
    `base` is chosen, then the alphabetically first name."""
    candidates = [
        name
        for name, reference in file.references.items()
        if reference.revision == revision and kinds.get(name) != RESULT_KIND
    ]
    return min(candidates, key=lambda name: (name != ROOT_REFERENCE, name), default=None)


def _read_publishable_flow_run(run: Run) -> FlowRun:
    """The completed flow run of `run`: a 404 when Prefect has none, a 409 when it has not
    completed."""
    try:
        flow_run = _read_flow_runs([run.prefect_flow_run_id])[run.prefect_flow_run_id]
    except ObjectNotFound as error:
        raise HTTPException(
            status_code=404, detail=f"Run {run.uuid} has no flow run in Prefect"
        ) from error
    if _flow_run_status(flow_run) != "COMPLETED":
        raise HTTPException(
            status_code=409, detail=f"Run {run.uuid} is not completed, so it has no results"
        )
    return flow_run


def _published_result(name: str, reference: StoreReference) -> PublishedRunResult:
    return PublishedRunResult(
        name=name,
        revision=reference.revision,
        label=reference.label,
        base=reference.base,
        kind=reference.kind,
        run=reference.run,
        step=reference.step,
    )


def _normalize_status_filters(status_filters: list[str] | None) -> set[str] | None:
    if status_filters is None:
        return None

    normalized_status_filters = {status_filter.upper() for status_filter in status_filters}
    return normalized_status_filters or None


def _build_run_summary(run_results: list[GetRunResult]) -> GetRunSummaryResult:
    statuses: dict[str, int] = {}

    for run_result in run_results:
        status = run_result.status.upper()
        statuses[status] = statuses.get(status, 0) + 1

    return GetRunSummaryResult(total=len(run_results), statuses=statuses)


class _ChunkSink:
    """A write-only file that holds what is written to it until `take`. Without `seek`
    or `tell`, zipfile writes to it as to a stream."""

    def __init__(self) -> None:
        self._chunks: list[bytes] = []

    def write(self, data: bytes) -> int:
        self._chunks.append(bytes(data))
        return len(data)

    def flush(self) -> None:
        return None

    def take(self) -> bytes:
        data = b"".join(self._chunks)
        self._chunks.clear()
        return data


class RunService:
    def __init__(
        self,
        db: Session = Depends(get_db_session),
        storage: S3FileStorageService = Depends(),
        playbook_service: PlaybookService = Depends(),
        user_service: UserService = Depends(),
    ) -> None:
        self.db = db
        self.storage = storage
        self.playbook_service = playbook_service
        self.user_service = user_service

    def create_run(
        self,
        project_uuid: UUID,
        playbook: str,
        inputs: dict,
        settings: dict[str, dict],
        store_url: str,
        revision_uuid: UUID,
        user: AuthenticatedUserResult,
        debug: bool = False,
    ) -> CreateRunResult:
        project = self.user_service.get_owned_project(project_uuid, user)

        # Before a run is minted or anything is dispatched, so inputs and settings that
        # cannot work are refused here with every reason, rather than failing minutes
        # later inside a block's container.
        self.playbook_service.raise_for_config_issues(playbook, inputs, settings)
        self._raise_for_record_issues(project, store_url, revision_uuid)

        self._raise_if_at_run_limit(user)

        run_uuid = uuid4()
        run_playbook = self.playbook_service.run_playbook(playbook, settings)
        run_document = run_playbook.to_doc().model_dump(
            mode="json", by_alias=True, exclude_unset=True
        )

        flow_run = run_deployment(
            PLAYBOOK_DEPLOYMENT,
            parameters={
                "playbook": run_document,
                "inputs": inputs,
                "revision": RevisionRef(store=store_url, id=revision_uuid).to_dict(),
                "catalogue": catalogue_parameter(library_catalogue()),
                "debug": debug,
            },
            timeout=0,
        )

        run = Run(
            uuid=run_uuid,
            project_id=project.id,
            prefect_flow_run_id=flow_run.id,
            playbook=playbook,
            inputs=inputs,
            settings=settings,
        )
        self.db.add(run)
        try:
            self.db.commit()
        except Exception:
            logger.error(
                f"Failed to persist run for prefect_flow_run_id={flow_run.id} "
                f"(project {project.uuid}); flow run was already started and is now orphaned"
            )
            raise

        logger.info(
            f"Created run {run.uuid} for project {project.uuid} (prefect_flow_run_id={flow_run.id})"
        )

        return CreateRunResult(
            uuid=run.uuid,
            project_uuid=project.uuid,
            playbook=run.playbook,
            created_at=run.created_at,
        )

    def _raise_for_record_issues(
        self, project: Project, store_url: str, revision_uuid: UUID
    ) -> None:
        store = self._project_store_name(project, store_url)
        if not self.storage.file_exists(
            project.uuid, f"{store}/layers/{revision_uuid}/manifest.json"
        ):
            raise HTTPException(
                status_code=404,
                detail=f"Revision {revision_uuid} not found in {store_url!r}",
            )

    def _project_store_name(self, project: Project, store_url: str) -> str:
        """The name of the store at `store_url`. A run writes its revisions into it, so it
        must be one of the project's own."""
        url = urlparse(store_url)
        project_prefix = f"/{project.uuid}/"
        if (
            url.scheme != "s3"
            or url.netloc != self.storage.bucket
            or not url.path.startswith(project_prefix)
        ):
            raise AuthorizationError(detail="data record store is not in the project's storage")
        return url.path.removeprefix(project_prefix).rstrip("/")

    def _raise_if_at_run_limit(self, user: AuthenticatedUserResult) -> None:
        """Raises a 429 while the user has as many active runs as
        MANTA_MAX_CONCURRENT_RUNS_PER_USER allows, counted over all of their projects.

        Only one of the user's run requests is counted at a time, so a second request of
        theirs passes only once this one has committed its run or been refused. Otherwise
        both could pass at once."""
        self._raise_if_run_request_in_flight(user)

        limit = max_concurrent_runs_per_user()
        if self._count_user_active_runs(user) >= limit:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=(
                    f"Active run limit reached ({limit}). "
                    "Wait for one of your runs to finish, or stop one, then try again."
                ),
            )

    def _raise_if_run_request_in_flight(self, user: AuthenticatedUserResult) -> None:
        """Raises a 429 while another request of the same user is between this point and
        the end of its transaction, whether that one commits or rolls back.

        It tries for a Postgres advisory lock, which is on a pair of numbers rather than
        on a row. So nothing that reads or changes the user, or anything of theirs, waits
        for it.

        A request that finds the lock taken is refused rather than left to wait. A waiting
        request keeps its database connection, so a burst of them from one user would
        leave no connection for anyone else."""
        lock = select(func.pg_try_advisory_xact_lock(_RUN_LIMIT_LOCK_CLASS, user.id))
        if not self.db.execute(lock).scalar_one():
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Another run of yours is still being started. Try again in a moment.",
            )

    def _count_user_active_runs(self, user: AuthenticatedUserResult) -> int:
        """How many runs the user has that are not finished, over all of their projects.

        Which runs are the user's is known to the database alone, and whether a run has
        finished to Prefect alone, so the user's runs are read here and counted there."""
        return _count_active_flow_runs(_flow_run_ids(self._list_user_runs(user)))

    def _list_user_runs(self, user: AuthenticatedUserResult) -> list[Run]:
        return (
            self.db.query(Run)
            .join(Project, Run.project_id == Project.id)
            .filter(Project.owner_id == user.id)
            .all()
        )

    def list_runs(
        self,
        project_uuid: UUID,
        limit: int,
        offset: int,
        status_filters: list[str] | None,
        user: AuthenticatedUserResult,
    ) -> ListRunsResult:
        project = self.user_service.get_owned_project(project_uuid, user)

        runs = self._list_project_runs(project.id)
        flow_runs = self._read_project_flow_runs(runs)
        normalized_status_filters = _normalize_status_filters(status_filters)
        run_results = self._build_run_results(project.uuid, runs, flow_runs)
        filtered_run_results = [
            run_result
            for run_result in run_results
            if normalized_status_filters is None
            or run_result.status.upper() in normalized_status_filters
        ]
        paginated_run_results = filtered_run_results[offset : offset + limit]

        return ListRunsResult(
            items=paginated_run_results,
            total=len(filtered_run_results),
            limit=limit,
            offset=offset,
            summary=_build_run_summary(run_results),
        )

    def list_user_runs(
        self, user: AuthenticatedUserResult, limit: int, status_filters: list[str] | None = None
    ) -> ListUserRunsResult:
        """The user's newest runs over all their projects, newest first.

        With `status_filters`, only the newest `_USER_RUNS_STATUS_SCAN` runs are
        looked through, so an older run with that status is not found."""
        projects = {
            project.id: project
            for project in self.db.query(Project).filter(Project.owner_id == user.id).all()
        }
        normalized_status_filters = _normalize_status_filters(status_filters)
        runs = (
            self.db.query(Run)
            .filter(Run.project_id.in_(list(projects)))
            .order_by(desc(Run.created_at))
            .limit(limit if normalized_status_filters is None else _USER_RUNS_STATUS_SCAN)
            .all()
        )
        flow_runs = self._read_project_flow_runs(runs)

        items = [
            UserRunResult(
                uuid=run.uuid,
                project_uuid=projects[run.project_id].uuid,
                project_name=projects[run.project_id].name,
                playbook=run.playbook,
                status=_run_status(run, flow_runs),
                created_at=run.created_at,
            )
            for run in runs
        ]
        if normalized_status_filters is not None:
            items = [item for item in items if item.status.upper() in normalized_status_filters]
        return ListUserRunsResult(items=items[:limit])

    def owns_run(self, run_uuid: UUID, user: AuthenticatedUserResult) -> bool:
        """Whether the run exists and is the user's. Reads the database only, so it
        answers without Prefect."""
        try:
            self._get_run_with_project(run_uuid, user)
        except HTTPException as error:
            if error.status_code in (403, 404):
                return False
            raise
        return True

    def get_run_summary(
        self, project_uuid: UUID, user: AuthenticatedUserResult
    ) -> GetRunSummaryResult:
        project = self.user_service.get_owned_project(project_uuid, user)

        runs = self._list_project_runs(project.id)
        flow_runs = self._read_project_flow_runs(runs)
        return _build_run_summary(self._build_run_results(project.uuid, runs, flow_runs))

    def ensure_no_active_runs(self, project: Project, user: AuthenticatedUserResult) -> None:
        """Raises a 409 if any run of the project has not reached a final Prefect state.
        A run in flight would write to S3 again after the project's cleanup. A run whose
        state is unknown counts as active. A flow run Prefect no longer has is skipped, so a
        delete retried after a partial failure is not blocked by its own earlier cleanup."""
        self.user_service.ensure_project_owner(project, user)

        runs = self._list_project_runs(project.id)
        flow_runs = _read_existing_flow_runs(_flow_run_ids(runs))
        if any(
            flow_run.state is None or not flow_run.state.is_final()
            for flow_run in flow_runs.values()
        ):
            raise HTTPException(
                status_code=409,
                detail="Only projects without active runs can be deleted",
            )

    def delete_flow_runs(self, project: Project, user: AuthenticatedUserResult) -> None:
        """Deletes the Prefect flow run of each of the project's runs, together with the
        block flow runs dispatched under it. A flow run that is already gone is skipped,
        so a retry after a partial failure picks up where it stopped."""
        self.user_service.ensure_project_owner(project, user)

        flow_run_ids = _flow_run_ids(self._list_project_runs(project.id))
        if not flow_run_ids:
            return
        with get_client(sync_client=True) as client:
            for flow_run_id in flow_run_ids:
                block_runs = client.read_flow_runs(
                    flow_run_filter=FlowRunFilter(
                        parent_flow_run_id=FlowRunFilterParentFlowRunId(any_=[flow_run_id])
                    )
                )
                for doomed_id in [*(block_run.id for block_run in block_runs), flow_run_id]:
                    with suppress(ObjectNotFound):
                        client.delete_flow_run(doomed_id)

    def _list_project_runs(self, project_id: int) -> list[Run]:
        return (
            self.db.query(Run)
            .filter(Run.project_id == project_id)
            .order_by(desc(Run.created_at))
            .all()
        )

    def _read_project_flow_runs(self, runs: list[Run]) -> dict[UUID, FlowRun]:
        return _read_flow_runs(_flow_run_ids(runs))

    def _snapshot(self, run: Run, project_uuid: UUID) -> _Snapshot | None:
        if run.snapshot is None:
            return None
        store_url = f"s3://{self.storage.bucket}/{project_uuid}/{run.snapshot['store']}"
        return _Snapshot(run.snapshot, store_url)

    def _build_run_results(
        self, project_uuid: UUID, runs: list[Run], flow_runs: dict[UUID, FlowRun]
    ) -> list[GetRunResult]:
        return [self._build_run_result(project_uuid, run, flow_runs) for run in runs]

    def _build_run_result(
        self, project_uuid: UUID, run: Run, flow_runs: dict[UUID, FlowRun]
    ) -> GetRunResult:
        snapshot = self._snapshot(run, project_uuid)
        if snapshot is None:
            flow_run = flow_runs[run.prefect_flow_run_id]
            data_record, status = _flow_run_data_record(flow_run), _flow_run_status(flow_run)
            debug = _flow_run_debug(flow_run)
        else:
            data_record, status = snapshot.record(snapshot.data["revision"]), snapshot.status
            debug = False
        return GetRunResult(
            uuid=run.uuid,
            project_uuid=project_uuid,
            playbook=run.playbook,
            inputs=run.inputs,
            settings=run.settings,
            data_record=data_record,
            debug=debug,
            status=status,
            created_at=run.created_at,
        )

    def _get_run_with_project(
        self, run_uuid: UUID, user: AuthenticatedUserResult
    ) -> tuple[Run, Project]:
        run = self.db.query(Run).filter(Run.uuid == run_uuid).one_or_none()
        if run is None:
            raise HTTPException(status_code=404, detail=f"Run {run_uuid} not found")

        project = self.db.query(Project).filter(Project.id == run.project_id).one_or_none()
        if project is None:
            raise HTTPException(status_code=404, detail=f"Project {run.project_id} not found")
        self.user_service.ensure_project_owner(project, user)

        return run, project

    def get_run(self, run_uuid: UUID, user: AuthenticatedUserResult) -> GetRunResult:
        run, project = self._get_run_with_project(run_uuid, user)
        return self._build_run_result(project.uuid, run, self._read_project_flow_runs([run]))

    def cancel_run(self, run_uuid: UUID, user: AuthenticatedUserResult) -> GetRunResult:
        """Asks Prefect to cancel the run, and returns the run as it is then: `CANCELLED`
        if it was still queued, and else `CANCELLING` until its step has been stopped.

        The run counts toward its user's limit until it is `CANCELLED`, as its step holds
        a container until then."""
        run, project = self._get_run_with_project(run_uuid, user)
        snapshot = self._snapshot(run, project.uuid)
        if snapshot is not None:
            raise _run_already_finished(snapshot.status)

        flow_run = _cancel_flow_run(run.prefect_flow_run_id)
        logger.info(f"Run {run.uuid} was stopped by its user (now {_flow_run_status(flow_run)})")
        return self._build_run_result(project.uuid, run, {run.prefect_flow_run_id: flow_run})

    def get_run_steps(self, run_uuid: UUID, user: AuthenticatedUserResult) -> GetRunStepsResult:
        run, project = self._get_run_with_project(run_uuid, user)
        snapshot = self._snapshot(run, project.uuid)
        if snapshot is not None:
            return GetRunStepsResult(
                uuid=run.uuid, steps=snapshot.steps(), run_status=snapshot.status
            )
        flow_run, block_runs = _read_flow_run_with_block_runs(run.prefect_flow_run_id)
        playbook = _flow_run_playbook(flow_run)
        planned = plan(playbook, flow_run.parameters["inputs"])
        active_step_names = {step.path[-1] for step in planned.steps}
        block_runs_by_step_name = _latest_block_runs_by_step_name(block_runs)
        outputs = _read_block_run_records(
            list(block_runs_by_step_name.values()), [OUTPUT_ARTIFACT_KEY]
        )[OUTPUT_ARTIFACT_KEY]

        return GetRunStepsResult(
            uuid=run.uuid,
            steps=[
                _build_run_step_result(step, active_step_names, block_runs_by_step_name, outputs)
                for step in playbook.steps
            ],
            run_status=_flow_run_status(flow_run),
        )

    def get_run_logs(
        self,
        run_uuid: UUID,
        user: AuthenticatedUserResult,
        step: str | None = None,
        offset: int = 0,
    ) -> GetRunLogsResult:
        """One page of a run's log: that of the block run of `step`, or without one,
        that of the playbook's own flow run."""
        run, project = self._get_run_with_project(run_uuid, user)
        snapshot = self._snapshot(run, project.uuid)
        if snapshot is not None:
            return GetRunLogsResult(
                uuid=run.uuid, logs=snapshot.logs(step, offset), run_status=snapshot.status
            )
        if step is None:
            flow_run = _read_flow_runs([run.prefect_flow_run_id])[run.prefect_flow_run_id]
            logs = _read_flow_run_logs(run.prefect_flow_run_id, offset)
        else:
            flow_run, block_runs = _read_flow_run_with_block_runs(run.prefect_flow_run_id)
            block_run = _step_block_run(flow_run, block_runs, step)
            logs = _read_flow_run_logs(block_run.id, offset) if block_run is not None else []

        return GetRunLogsResult(uuid=run.uuid, logs=logs, run_status=_flow_run_status(flow_run))

    def publish_results(
        self,
        project_uuid: UUID,
        run_uuid: UUID,
        user: AuthenticatedUserResult,
        store_files: DatarecordStoreFileService,
        stores: DatarecordStoreService,
    ) -> PublishRunResultsResult:
        """Add the output revision of each completed result step of a run to its store as
        a reference, and return every result reference of that run.

        The references of one run go in one write, and a run whose results the store
        already holds is not read from Prefect again, so calling it twice changes nothing.
        Results are added when the store holds none with the run's uuid: deleting all of a
        run's results makes the next call add them again, and deleting only some leaves the
        rest as they are. An output outside the run's input store, or whose revision the
        store does not hold, is left out. A snapshot run has none to add: its results are in
        its store already. The store services are passed in, not injected."""
        run, project = self._get_run_with_project(run_uuid, user)
        if project.uuid != project_uuid:
            raise HTTPException(status_code=404, detail=f"Run {run_uuid} not found")
        if run.snapshot is not None:
            return PublishRunResultsResult(results=[])

        flow_run = _read_publishable_flow_run(run)
        record = _flow_run_data_record(flow_run)
        store = self._project_store_name(project, record.store_url)
        file = stores.store_file(project.uuid, store)
        if file is None:
            raise StoreNotFoundError(project.uuid, store)

        published = {
            name: reference
            for name, reference in file.references.items()
            if reference.run == run_uuid
        }
        if not published:
            kinds = {
                reference.name: reference.kind
                for reference in stores.list_revisions(project.uuid, store, user).references
            }
            base = _scenario_reference(kinds, record.revision_uuid, file)
            if base is None:
                raise HTTPException(
                    status_code=409,
                    detail=f"Revision {record.revision_uuid} the run started from is not a "
                    f"scenario reference of store {store!r}",
                )
            new = self._result_references(
                run, flow_run, project, store, base, file.references[base].label
            )
            added = store_files.add_references(project.uuid, store, new) if new else {}
            published = {
                name: reference for name, reference in added.items() if reference.run == run_uuid
            }

        return PublishRunResultsResult(
            results=[_published_result(name, reference) for name, reference in published.items()]
        )

    def _result_references(
        self, run: Run, flow_run: FlowRun, project: Project, store: str, base: str, base_label: str
    ) -> dict[str, StoreReference]:
        """The references for the completed result steps of the run, by name."""
        with get_client(sync_client=True) as client:
            block_runs = _read_block_runs(client, run.prefect_flow_run_id)
        block_runs_by_step_name = _latest_block_runs_by_step_name(block_runs)
        outputs = _read_block_run_records(
            list(block_runs_by_step_name.values()), [OUTPUT_ARTIFACT_KEY]
        )[OUTPUT_ARTIFACT_KEY]
        short_id = run.uuid.hex[:RUN_ID_LENGTH]
        references = {}
        for step in _flow_run_playbook(flow_run).steps:
            if not isinstance(step, BlockStep) or step.block.name not in RESULT_BLOCKS:
                continue
            block_run = block_runs_by_step_name.get(step.id)
            if block_run is None or _flow_run_status(block_run) != "COMPLETED":
                continue
            output = outputs.get(block_run.id)
            if output is None or not self._is_in_store(project, store, output):
                continue
            references[f"{base}/{step.id}-{short_id}"] = StoreReference(
                revision=output.revision_uuid,
                base=base,
                label=f"{base_label}: {_block_title(step.block.name)} (run {short_id})",
                description="",
                kind=RESULT_KIND,
                run=run.uuid,
                step=step.id,
            )
        return references

    def _is_in_store(self, project: Project, store: str, output: DataRecordResult) -> bool:
        """Whether the output revision is committed in `store`: a reference to a missing
        revision would make the store unreadable."""
        try:
            output_store = self._project_store_name(project, output.store_url)
        except AuthorizationError:
            return False
        return output_store == store and self.storage.file_exists(
            project.uuid, f"{store}/layers/{output.revision_uuid}/manifest.json"
        )

    def get_run_debug_files(
        self, run_uuid: UUID, step: str, user: AuthenticatedUserResult
    ) -> GetRunDebugFilesResult:
        """The files the step `step` of a run kept in debug, by name."""
        _, _, sizes = self._debug_file_sizes(run_uuid, step, user)
        return GetRunDebugFilesResult(
            uuid=run_uuid,
            step=step,
            files=[RunDebugFileResult(name=name, size=sizes[name]) for name in sorted(sizes)],
        )

    def create_debug_files_link(
        self, run_uuid: UUID, step: str, name: str | None, user: AuthenticatedUserResult
    ) -> str:
        """A token for `download_debug_files` to stream the file `name` that
        `get_run_debug_files` lists, or all of them for None, as `user`."""
        self._debug_files(run_uuid, step, name, user)
        return sign_debug_download(DebugDownloadGrant(run_uuid, step, name, user.uuid))

    def download_debug_files(self, token: str) -> DebugDownloadResult:
        """The file a `create_debug_files_link` token names, as stored, or a ZIP of all
        of the step's files. Checks again that the token's user may read them."""
        grant = read_debug_download(token)
        user = self.user_service.get_user(grant.user_uuid)
        project, folder, names = self._debug_files(grant.run_uuid, grant.step, grant.name, user)
        if grant.name is None:
            return DebugDownloadResult(
                filename=f"{re.sub(r'[^A-Za-z0-9._-]', '_', grant.step)}-debug-files.zip",
                media_type="application/zip",
                size=None,
                content=self._zip_debug_files(project, folder, names),
            )
        file = self.storage.get_file(project.uuid, f"{folder}{grant.name}")
        return DebugDownloadResult(
            filename=grant.name, media_type="application/gzip", size=file.size, content=file.content
        )

    def _debug_files(
        self, run_uuid: UUID, step: str, name: str | None, user: AuthenticatedUserResult
    ) -> tuple[Project, str, list[str]]:
        """The project, the debug folder and the names of the files `get_run_debug_files`
        lists that `name` picks: that one, or all for None. Picking none is a 404, so that
        no other file of the project can be read through a name."""
        project, folder, sizes = self._debug_file_sizes(run_uuid, step, user)
        picked = [file for file in sorted(sizes) if name in (None, file)]
        if folder is None or not picked:
            raise HTTPException(
                status_code=404, detail=f"Debug file {name or '(any)'} not found for step {step}"
            )
        return project, folder, picked

    def _debug_file_sizes(
        self, run_uuid: UUID, step: str, user: AuthenticatedUserResult
    ) -> tuple[Project, str | None, dict[str, int]]:
        """The project, the folder of the files the step `step` kept in debug, and the
        size of each file in it, by name."""
        run, project = self._get_run_with_project(run_uuid, user)
        folder = self._step_debug_folder(run, project, step)
        if folder is None:
            return project, None, {}
        prefix = f"{project.uuid}/{folder}"
        files = self.storage.list_files(project.uuid, folder)
        return project, folder, {file.key.removeprefix(prefix): file.size for file in files}

    def _zip_debug_files(self, project: Project, folder: str, names: list[str]) -> Iterator[bytes]:
        """A ZIP of the files `names` in `folder`, stored as they are, since they are
        gzip-compressed already. Built while it is read: each file is read chunk by chunk,
        and each chunk of the ZIP is handed on as soon as it is written."""
        sink = _ChunkSink()
        with zipfile.ZipFile(sink, "w", compression=zipfile.ZIP_STORED) as archive:
            for name in names:
                entry = zipfile.ZipInfo(name, time.localtime()[:6])
                entry.external_attr = 0o644 << 16
                with archive.open(entry, "w", force_zip64=True) as stream:
                    for chunk in self.storage.get_file(project.uuid, f"{folder}{name}").content:
                        stream.write(chunk)
                        yield sink.take()
        yield sink.take()

    def _step_debug_folder(self, run: Run, project: Project, step: str) -> str | None:
        """The folder of the files the step `step` kept in debug, as a path within the
        project's storage that ends in `/`. The `meta` of the step's revision names it
        under DEBUG_FILES_META. None for a step that kept none, and for every step of a
        snapshot run. A name the playbook has no step of is a 404. A folder outside the
        store's layers, such as one that climbs out with `..`, is a 409, because a block
        writes it under `layers/` and anything else is a corrupt or forged manifest."""
        snapshot = self._snapshot(run, project.uuid)
        if snapshot is not None:
            snapshot.step(step)
            return None
        flow_run, block_runs = _read_flow_run_with_block_runs(run.prefect_flow_run_id)
        block_run = _step_block_run(flow_run, block_runs, step)
        record = None if block_run is None else _read_block_run_debug_record(block_run)
        if record is None:
            return None
        store = self._project_store_name(project, record.store_url)
        manifest = self.storage.get_file(
            project.uuid, f"{store}/layers/{record.revision_uuid}/manifest.json"
        )
        folder = json.loads(b"".join(manifest.content))["meta"].get(DEBUG_FILES_META)
        if folder is None:
            return None
        in_layers = folder.startswith("layers/") and ".." not in folder.split("/")
        if not in_layers or not folder.endswith("/"):
            raise HTTPException(
                status_code=409,
                detail=f"Revision {record.revision_uuid} in {record.store_url!r} names the debug "
                f"folder {folder!r}, which is not a folder within the store's layers",
            )
        return f"{store}/{folder}"
