# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import json
import logging
from collections.abc import Callable
from contextlib import suppress
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any
from uuid import UUID, uuid4

from fastapi import Depends, HTTPException, status
from playbook.blocks import RevisionRef
from playbook.playbooks import BlockStep, Playbook, Step, parse_doc, plan, playbook_from_doc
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
    TaskRunFilter,
    TaskRunFilterId,
)
from prefect.client.schemas.objects import TERMINAL_STATES, FlowRun, Log, StateType
from prefect.deployments import run_deployment
from prefect.exceptions import ObjectNotFound
from prefect.states import Cancelling
from runner.flows import (
    CACHED_FROM_TAG_PREFIX,
    CACHED_STATE_NAME,
    OUTPUT_ARTIFACT_KEY,
    PLAYBOOK_DEPLOYMENT,
    TIMED_OUT_STATE_NAME,
    catalogue_parameter,
    parse_catalogue_parameter,
)
from sqlalchemy import desc, func, select
from sqlalchemy.orm import Session

from manta.config.database_config import get_db_session
from manta.config.example_data_config import EXAMPLE_RUNS
from manta.config.run_limit_config import max_concurrent_runs_per_user
from manta.entities import Project, Run
from manta.services.datarecord_store_file_service import (
    ROOT_REFERENCE,
    DatarecordStoreFileService,
    StoreFile,
    StoreReference,
)
from manta.services.datarecord_store_service import STORE_NAME
from manta.services.errors import AuthorizationError, StoreNotFoundError
from manta.services.playbook_service import PlaybookService
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.run_result import (
    CachedFromResult,
    CreateRunResult,
    DataRecordResult,
    GetResultSelectionResult,
    GetRunLogsResult,
    GetRunResult,
    GetRunStepsResult,
    GetRunSummaryResult,
    ListRunsResult,
    ListUserRunsResult,
    PublishedRunResult,
    PublishRunResultsResult,
    RenameRunResult,
    RunStepResult,
    UserRunResult,
)
from manta.services.s3_file_storage_service import S3FileStorageService
from manta.services.user_service import UserService
from manta.usage import record_usage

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

PREFECT_PAGE_SIZE = 200
"""The most flow runs or artifacts one read asks Prefect for, which is also the most it
returns for a read that names no limit."""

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
    """Called once at app startup (see main.prepare()) — confirms the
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


def _log_line(log: Log) -> str:
    """A log message behind the time it was logged at, in UTC to the second:
    `[2026-12-09 08:07:59 UTC] Solving the model`. A message of several lines, such as a
    traceback, has the time on its first line only."""
    return f"[{log.timestamp.astimezone(UTC):%Y-%m-%d %H:%M:%S} UTC] {log.message}"


def _read_flow_run_logs(flow_run_id: UUID, offset: int) -> list[str]:
    """The lines of one flow run's own log, oldest first, each as `_log_line` writes it:
    at most RUN_LOG_PAGE_SIZE of them, starting after the first `offset`. The log of a
    child flow run is not part of it."""
    with get_client(sync_client=True) as client:
        logs = client.read_logs(
            log_filter=LogFilter(flow_run_id=LogFilterFlowRunId(any_=[flow_run_id])),
            limit=RUN_LOG_PAGE_SIZE,
            offset=offset,
        )
        return [_log_line(log) for log in logs]


def _read_block_runs(client, flow_run_id: UUID) -> list[FlowRun]:
    """The flow run of every block a playbook's flow run has dispatched so far."""
    return client.read_flow_runs(
        flow_run_filter=FlowRunFilter(
            parent_flow_run_id=FlowRunFilterParentFlowRunId(any_=[flow_run_id])
        )
    )


def _read_all_pages[T](read: Callable[..., list[T]], **filters: Any) -> list[T]:
    """Everything the Prefect client method `read` returns for `filters`, read a page at
    a time."""
    items: list[T] = []
    while True:
        page = read(**filters, limit=PREFECT_PAGE_SIZE, offset=len(items))
        items.extend(page)
        if len(page) < PREFECT_PAGE_SIZE:
            return items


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


def _flow_run_times(flow_run: FlowRun) -> tuple[datetime | None, datetime | None]:
    """When a flow run started to execute and when it ended.

    Prefect gives a flow run that ends without having run, such as one stopped or
    failed while still queued, its end time as its start time too. Such a run never
    started, so it gets no start time here."""
    start_time, end_time = flow_run.start_time, flow_run.end_time
    if end_time is not None and start_time == end_time:
        return None, end_time
    return start_time, end_time


def _flow_run_cached(flow_run: FlowRun) -> bool:
    """Whether a block run reused the output of an earlier run with the same block,
    settings and input instead of running its block. Prefect has no state type for it:
    the runner completes such a run in a state named CACHED_STATE_NAME."""
    state = flow_run.state
    return (
        state is not None and state.type == StateType.COMPLETED and state.name == CACHED_STATE_NAME
    )


def _cached_source_id(block_run: FlowRun) -> UUID | None:
    """The id of the block run that computed the output a cached block run reused, from
    the tag the runner records it in. None for a block run cached before the runner
    recorded it."""
    sources = [
        tag.removeprefix(CACHED_FROM_TAG_PREFIX)
        for tag in block_run.tags
        if tag.startswith(CACHED_FROM_TAG_PREFIX)
    ]
    if not sources:
        return None
    [source] = sources
    return UUID(source)


def _read_source_block_runs(block_run_ids: list[UUID]) -> dict[UUID, tuple[UUID, str]]:
    """The playbook flow run and the step name of each of the block runs `block_run_ids`,
    by block run id. Leaves out a block run Prefect no longer has.

    A block run's parent is a task run of its playbook's flow run, as `run_deployment`
    links one (see runner.flows.PrefectBlockRunner).
    """
    with get_client(sync_client=True) as client:
        block_runs = client.read_flow_runs(
            flow_run_filter=FlowRunFilter(id=FlowRunFilterId(any_=block_run_ids))
        )
        parent_ids = [block_run.parent_task_run_id for block_run in block_runs]
        task_runs = client.read_task_runs(
            task_run_filter=TaskRunFilter(
                id=TaskRunFilterId(any_=[parent for parent in parent_ids if parent is not None])
            )
        )
    playbook_run_ids = {
        task_run.id: task_run.flow_run_id
        for task_run in task_runs
        if task_run.flow_run_id is not None
    }
    return {
        block_run.id: (
            playbook_run_ids[block_run.parent_task_run_id],
            block_run.parameters["step_name"],
        )
        for block_run in block_runs
        if block_run.parent_task_run_id in playbook_run_ids
    }


def _flow_run_data_record(flow_run: FlowRun) -> DataRecordResult:
    # TODO(post-MVP): a shortcut for the MVP — the revision a run started from is read
    # back from the parameters Prefect stored on its flow run, since Manta doesn't
    # persist it itself. Store it on Run itself once data records are tracked in
    # Manta's database.
    return _data_record_result(flow_run.parameters["revision"])


def _data_record_result(data: dict) -> DataRecordResult:
    """A revision as runner.flows passes it around (RevisionRef.to_dict()), for the API."""
    ref = RevisionRef.from_dict(data)
    return DataRecordResult(store_url=ref.store, revision_uuid=ref.id, selection=ref.selection)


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
        return DataRecordResult(
            store_url=self.store_url, revision_uuid=UUID(revision), selection={}
        )

    def steps(self) -> list[RunStepResult]:
        return [
            RunStepResult.model_validate(
                {
                    "cached": False,
                    "cached_from": None,
                    **{key: value for key, value in step.items() if key != "logs"},
                    "output": None if step["output"] is None else self.record(step["output"]),
                }
            )
            for step in self.data["steps"]
        ]

    def result_revision(self) -> UUID | None:
        """The revision the run's last step wrote, which stands for the run's results as a
        published result does for a run of the project's own. The record the snapshot came
        with names those results after the run that first wrote them, not after this one."""
        outputs = [step["output"] for step in self.data["steps"] if step["output"] is not None]
        return UUID(outputs[-1]) if outputs else None

    def times(self) -> tuple[datetime | None, datetime | None]:
        """When the run started and ended. A snapshot has the times of its steps
        only, so these are the start of its first step and the end of its last."""
        steps = self.steps()
        starts = [step.start_time for step in steps if step.start_time is not None]
        ends = [step.end_time for step in steps if step.end_time is not None]
        return min(starts, default=None), max(ends, default=None)

    def logs(self, step_name: str | None, offset: int) -> list[str]:
        """One page of the recorded log of the playbook's own flow run, or of `step_name`'s
        block run, as `_read_flow_run_logs` pages a log in Prefect. The lines are as
        recorded, without the time `_log_line` puts before a line read from Prefect."""
        if step_name is None:
            lines = self.data["logs"]
        else:
            steps = {step["name"]: step for step in self.data["steps"]}
            if step_name not in steps:
                raise _step_not_found(step_name)
            lines = steps[step_name]["logs"]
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


def _read_block_run_outputs(block_runs: list[FlowRun]) -> dict[UUID, DataRecordResult]:
    """The output revision each block run published, by block run id. A block run that
    hasn't finished has none yet."""
    # TODO(post-MVP): a run's outputs are only found through the artifacts its block
    # runs publish to Prefect (see runner.flows.run_block). Once data records are
    # tracked in Manta's own database, a run's outputs are stored there instead.
    if not block_runs:
        return {}
    with get_client(sync_client=True) as client:
        artifacts = client.read_artifacts(
            artifact_filter=ArtifactFilter(
                flow_run_id=ArtifactFilterFlowRunId(
                    any_=[block_run.id for block_run in block_runs]
                ),
                key=ArtifactFilterKey(any_=[OUTPUT_ARTIFACT_KEY]),
            )
        )
    outputs = {}
    for artifact in artifacts:
        [row] = json.loads(artifact.data)
        outputs[artifact.flow_run_id] = _data_record_result(row)
    return outputs


def _build_run_step_result(
    step: Step,
    active_step_names: set[str],
    block_runs_by_step_name: dict[str, FlowRun],
    outputs: dict[UUID, DataRecordResult],
    cached_from: dict[UUID, CachedFromResult],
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
        cached=block_run is not None and _flow_run_cached(block_run),
        cached_from=cached_from.get(block_run.id) if block_run is not None else None,
        start_time=block_run.start_time if block_run is not None else None,
        end_time=block_run.end_time if block_run is not None else None,
        output=outputs.get(block_run.id) if block_run is not None else None,
        message=block_run.state.message
        if block_run is not None and block_run.state is not None
        else None,
    )


def _block_title(block: str) -> str:
    """A block's name as a title: `rolling_horizon_dispatch` is `Rolling horizon dispatch`."""
    return block.replace("_", " ").capitalize()


def _run_scenario(
    recorded: str | None, kinds: dict[str, str | None], revision: UUID, file: StoreFile
) -> str | None:
    """The scenario a run is numbered and published under: the one it recorded while that is
    still a scenario reference of `file`, else the one `_scenario_reference` finds."""
    if recorded in file.references and kinds.get(recorded) != RESULT_KIND:
        return recorded
    return _scenario_reference(kinds, revision, file)


def _scenario_reference(
    kinds: dict[str, str | None], revision: UUID, file: StoreFile
) -> str | None:
    """The name of the scenario reference of `file` that points to `revision`, or None.

    A reference is a scenario unless its effective kind is `result`: its own `kind`, else
    the `manta.kind` of its revision, as `kinds` gives them by name. It is for a run that did
    not record the scenario it started from, so when several scenarios share the revision
    the root `base` is chosen, then the alphabetically first name."""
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


def _matches_search(run_result: GetRunResult, search: str | None) -> bool:
    """Whether `search` is in the run's UUID, its name, its playbook, its scenario, the name
    of its data record or a member the record is narrowed to, whatever the case. Every run
    matches no search."""
    needle = (search or "").strip().casefold()
    data_record = run_result.data_record
    searched = [
        str(run_result.uuid),
        run_result.name or "",
        run_result.playbook,
        run_result.scenario or "",
        data_record.store_url.rstrip("/").rsplit("/", 1)[-1],
        *data_record.selection.values(),
    ]
    return any(needle in text.casefold() for text in searched)


def _build_run_summary(run_results: list[GetRunResult]) -> GetRunSummaryResult:
    statuses: dict[str, int] = {}

    for run_result in run_results:
        status = run_result.status.upper()
        statuses[status] = statuses.get(status, 0) + 1

    return GetRunSummaryResult(total=len(run_results), statuses=statuses)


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
        scenario: str | None = None,
        stores: DatarecordStoreService | None = None,
    ) -> CreateRunResult:
        """Starts a run of `playbook` from `revision_uuid` of the store at `store_url`.

        `scenario` is the scenario of that store the revision is the current one of, which
        the run keeps as its own. It is checked against the store, which is passed in, not
        injected."""
        project = self.user_service.get_owned_project(project_uuid, user)

        # Before a run is minted or anything is dispatched, so inputs and settings that
        # cannot work are refused here with every reason, rather than failing minutes
        # later inside a block's container.
        self._raise_for_run_issues(
            project, playbook, inputs, settings, store_url, revision_uuid, user, scenario, stores
        )

        self._raise_if_at_run_limit(user)

        run_uuid = uuid4()
        run_playbook = self.playbook_service.run_playbook(playbook, settings)
        run_document = run_playbook.to_doc().model_dump(
            mode="json", by_alias=True, exclude_unset=True, exclude_computed_fields=True
        )

        flow_run = run_deployment(
            PLAYBOOK_DEPLOYMENT,
            parameters={
                "playbook": run_document,
                "inputs": inputs,
                "revision": RevisionRef(store=store_url, id=revision_uuid).to_dict(),
                "catalogue": catalogue_parameter(self.playbook_service.catalogue),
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
            scenario=scenario,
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
        record_usage("run_created", playbook=playbook)

        return CreateRunResult(
            uuid=run.uuid,
            project_uuid=project.uuid,
            playbook=run.playbook,
            created_at=run.created_at,
        )

    def check_run(
        self,
        project_uuid: UUID,
        playbook: str,
        inputs: dict,
        settings: dict[str, dict],
        store_url: str,
        revision_uuid: UUID,
        user: AuthenticatedUserResult,
        scenario: str | None = None,
        stores: DatarecordStoreService | None = None,
    ) -> None:
        """Refuses what `create_run` would refuse now, with the same errors, and starts
        nothing. It holds no place for the run, which can still be refused later, and it
        does not count as a run request in flight."""
        project = self.user_service.get_owned_project(project_uuid, user)
        self._raise_for_run_issues(
            project, playbook, inputs, settings, store_url, revision_uuid, user, scenario, stores
        )
        self._raise_if_too_many_active_runs(user)

    def _raise_for_run_issues(
        self,
        project: Project,
        playbook: str,
        inputs: dict,
        settings: dict[str, dict],
        store_url: str,
        revision_uuid: UUID,
        user: AuthenticatedUserResult,
        scenario: str | None,
        stores: DatarecordStoreService | None,
    ) -> None:
        self.playbook_service.raise_for_config_issues(playbook, inputs, settings)
        self._raise_for_record_issues(project, store_url, revision_uuid)
        if scenario is not None:
            self._raise_for_scenario_issues(
                project, store_url, revision_uuid, scenario, user, stores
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

    def _raise_for_scenario_issues(
        self,
        project: Project,
        store_url: str,
        revision_uuid: UUID,
        scenario: str,
        user: AuthenticatedUserResult,
        stores: DatarecordStoreService | None,
    ) -> None:
        """Raises a 422 unless `scenario` is a scenario reference of the store, other than
        a result, that points to `revision_uuid`: the run would be named after a scenario
        it did not start from."""
        store = self._project_store_name(project, store_url)
        references = {
            reference.name: reference
            for reference in stores.list_revisions(project.uuid, store, user).references
        }
        reference = references.get(scenario)
        if reference is None or reference.kind == RESULT_KIND:
            raise HTTPException(
                status_code=422,
                detail=f"{scenario!r} is not a scenario of store {store!r}",
            )
        if reference.revision != revision_uuid:
            raise HTTPException(
                status_code=422,
                detail=f"Scenario {scenario!r} no longer points to revision {revision_uuid}",
            )

    def _project_store_name(self, project: Project, store_url: str) -> str:
        """The name of the store at `store_url`. A run writes its revisions into it, so it
        must be one of the project's own: a folder directly under the project's, with a
        name a store may have. That refuses a URL that starts in the project's folder and
        leaves it again with `..`, because the object store resolves such a path."""
        project_root = f"s3://{self.storage.bucket}/{project.uuid}/"
        store = store_url.removeprefix(project_root).rstrip("/")
        if not store_url.startswith(project_root) or not STORE_NAME.fullmatch(store):
            raise AuthorizationError(detail="data record store is not in the project's storage")
        return store

    def _raise_if_at_run_limit(self, user: AuthenticatedUserResult) -> None:
        """Raises a 429 while the user has as many active runs as
        MANTA_MAX_CONCURRENT_RUNS_PER_USER allows, counted over all of their projects.

        Only one of the user's run requests is counted at a time, so a second request of
        theirs passes only once this one has committed its run or been refused. Otherwise
        both could pass at once."""
        self._raise_if_run_request_in_flight(user)
        self._raise_if_too_many_active_runs(user)

    def _raise_if_too_many_active_runs(self, user: AuthenticatedUserResult) -> None:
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
        scenario: str | None = None,
        stores: DatarecordStoreService | None = None,
        search: str | None = None,
    ) -> ListRunsResult:
        """A page of the project's runs that have one of `status_filters` and match `search`
        (see _matches_search), newest first, or oldest first by `number` when `scenario`
        names one. The summary counts all the project's runs. Without `stores` the runs carry
        the scenario they were created with, but no number, and none of a run created without
        one; only a snapshot run carries a result revision. The store service is passed in,
        not injected."""
        project = self.user_service.get_owned_project(project_uuid, user)

        runs = self._list_project_runs(project.id)
        flow_runs = self._read_project_flow_runs(runs)
        normalized_status_filters = _normalize_status_filters(status_filters)
        run_results = self._build_run_results(project.uuid, runs, flow_runs)
        if stores is not None:
            run_results = self._place_runs(project, run_results, user, stores)
        filtered_run_results = [
            run_result
            for run_result in run_results
            if (
                normalized_status_filters is None
                or run_result.status.upper() in normalized_status_filters
            )
            and (scenario is None or run_result.scenario == scenario)
            and _matches_search(run_result, search)
        ]
        if scenario is not None:
            filtered_run_results.sort(key=lambda run_result: run_result.number or 0)
        paginated_run_results = filtered_run_results[offset : offset + limit]

        return ListRunsResult(
            items=paginated_run_results,
            total=len(filtered_run_results),
            limit=limit,
            offset=offset,
            summary=_build_run_summary(run_results),
        )

    def list_user_runs(
        self,
        user: AuthenticatedUserResult,
        limit: int,
        status_filters: list[str] | None = None,
        stores: DatarecordStoreService | None = None,
    ) -> ListUserRunsResult:
        """The user's newest runs over all their projects, newest first.

        With `status_filters`, only the newest `_USER_RUNS_STATUS_SCAN` runs are
        looked through, so an older run with that status is not found. Without `stores`
        the runs carry no scenario, scenario label or number; with it, every run of each
        project with a listed run is read, as `get_run` does. The store service is passed
        in, not injected."""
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

        items = []
        for run in runs:
            project = projects[run.project_id]
            start_time, end_time = self._run_times(run, project.uuid, flow_runs)
            items.append(
                UserRunResult(
                    uuid=run.uuid,
                    project_uuid=project.uuid,
                    project_name=project.name,
                    name=run.name,
                    playbook=run.playbook,
                    status=_run_status(run, flow_runs),
                    created_at=run.created_at,
                    start_time=start_time,
                    end_time=end_time,
                )
            )
        if normalized_status_filters is not None:
            items = [item for item in items if item.status.upper() in normalized_status_filters]
        items = items[:limit]
        if stores is not None:
            items = self._place_user_runs(items, projects, flow_runs, user, stores)
        return ListUserRunsResult(items=items)

    def _place_user_runs(
        self,
        items: list[UserRunResult],
        projects: dict[int, Project],
        flow_runs: dict[UUID, FlowRun],
        user: AuthenticatedUserResult,
        stores: DatarecordStoreService,
    ) -> list[UserRunResult]:
        """`items` with the scenario, its label and the number of each run, placed by
        `_place_runs` among all the runs of its project. Only projects with a listed run
        are read, and only the flow runs missing from `flow_runs` are read from Prefect."""
        placements: dict[UUID, dict] = {}
        listed_uuids = {item.uuid for item in items}
        listed_project_uuids = {item.project_uuid for item in items}
        for project in projects.values():
            if project.uuid not in listed_project_uuids:
                continue
            runs = self._list_project_runs(project.id)
            missing = [
                flow_run_id for flow_run_id in _flow_run_ids(runs) if flow_run_id not in flow_runs
            ]
            project_flow_runs = {**flow_runs, **_read_flow_runs(missing)}
            results = self._build_run_results(project.uuid, runs, project_flow_runs)
            listed = [
                result
                for result in self._place_runs(project, results, user, stores)
                if result.uuid in listed_uuids
            ]
            labels = self._scenario_labels(project, listed, stores)
            for result in listed:
                placements[result.uuid] = {
                    "scenario": result.scenario,
                    "scenario_label": labels.get(result.uuid),
                    "number": result.number,
                }
        return [item.model_copy(update=placements[item.uuid]) for item in items]

    def _scenario_labels(
        self, project: Project, results: list[GetRunResult], stores: DatarecordStoreService
    ) -> dict[UUID, str]:
        """The label of the scenario each placed run of `results` started from, by run.
        Reads the store file of each store once more, after `_place_runs` read it."""
        files: dict[str, StoreFile | None] = {}
        labels: dict[UUID, str] = {}
        for result in results:
            if result.scenario is None:
                continue
            store_url = result.data_record.store_url
            if store_url not in files:
                store = self._project_store_name(project, store_url)
                files[store_url] = stores.store_file(project.uuid, store)
            file = files[store_url]
            if file is not None and result.scenario in file.references:
                labels[result.uuid] = file.references[result.scenario].label
        return labels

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
        block flow runs dispatched under it and the artifacts they published, which
        Prefect keeps after their flow run is gone: each step's output and its entry in
        the step cache (see runner.flows.CACHE_ARTIFACT_PREFIX). A flow run or artifact
        that is already gone is skipped, so a retry after a partial failure picks up
        where it stopped."""
        self.user_service.ensure_project_owner(project, user)

        flow_run_ids = _flow_run_ids(self._list_project_runs(project.id))
        if not flow_run_ids:
            return
        with get_client(sync_client=True) as client:
            for flow_run_id in flow_run_ids:
                children = FlowRunFilterParentFlowRunId(any_=[flow_run_id])
                block_runs = _read_all_pages(
                    client.read_flow_runs,
                    flow_run_filter=FlowRunFilter(parent_flow_run_id=children),
                )
                doomed_ids = [*(block_run.id for block_run in block_runs), flow_run_id]
                of_doomed = ArtifactFilterFlowRunId(any_=doomed_ids)
                artifacts = _read_all_pages(
                    client.read_artifacts, artifact_filter=ArtifactFilter(flow_run_id=of_doomed)
                )
                for artifact in artifacts:
                    with suppress(ObjectNotFound):
                        client.delete_artifact(artifact.id)
                for doomed_id in doomed_ids:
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

    def _read_cached_from(
        self, project_id: int, block_runs: list[FlowRun]
    ) -> dict[UUID, CachedFromResult]:
        """The run and step that computed the output each cached block run reused, by
        block run id. Leaves out a block run whose source is gone, or is not a run of the
        project `project_id`, which its user may not open."""
        source_ids = {
            block_run.id: source
            for block_run in block_runs
            if _flow_run_cached(block_run) and (source := _cached_source_id(block_run)) is not None
        }
        if not source_ids:
            return {}
        sources = _read_source_block_runs(list(set(source_ids.values())))
        playbook_run_ids = {playbook_run_id for playbook_run_id, _ in sources.values()}
        run_uuids = dict(
            self.db.execute(
                select(Run.prefect_flow_run_id, Run.uuid).where(
                    Run.project_id == project_id, Run.prefect_flow_run_id.in_(playbook_run_ids)
                )
            ).all()
        )
        cached_from = {}
        for block_run_id, source_id in source_ids.items():
            if source_id not in sources:
                continue
            playbook_run_id, step = sources[source_id]
            if playbook_run_id in run_uuids:
                cached_from[block_run_id] = CachedFromResult(
                    run_uuid=run_uuids[playbook_run_id], step=step
                )
        return cached_from

    def _snapshot(self, run: Run, project_uuid: UUID) -> _Snapshot | None:
        if run.snapshot is None:
            return None
        store_url = f"s3://{self.storage.bucket}/{project_uuid}/{run.snapshot['store']}"
        return _Snapshot(run.snapshot, store_url)

    def _run_times(
        self, run: Run, project_uuid: UUID, flow_runs: dict[UUID, FlowRun]
    ) -> tuple[datetime | None, datetime | None]:
        """When a run started and ended: as its snapshot recorded, or else as Prefect
        has it."""
        snapshot = self._snapshot(run, project_uuid)
        if snapshot is None:
            return _flow_run_times(flow_runs[run.prefect_flow_run_id])
        return snapshot.times()

    def _build_run_results(
        self, project_uuid: UUID, runs: list[Run], flow_runs: dict[UUID, FlowRun]
    ) -> list[GetRunResult]:
        return [self._build_run_result(project_uuid, run, flow_runs) for run in runs]

    def _build_run_result(
        self, project_uuid: UUID, run: Run, flow_runs: dict[UUID, FlowRun]
    ) -> GetRunResult:
        snapshot = self._snapshot(run, project_uuid)
        result_revision = None
        if snapshot is None:
            flow_run = flow_runs[run.prefect_flow_run_id]
            data_record, status = _flow_run_data_record(flow_run), _flow_run_status(flow_run)
        else:
            data_record, status = snapshot.record(snapshot.data["revision"]), snapshot.status
            result_revision = snapshot.result_revision()
        start_time, end_time = self._run_times(run, project_uuid, flow_runs)
        return GetRunResult(
            uuid=run.uuid,
            project_uuid=project_uuid,
            name=run.name,
            playbook=run.playbook,
            inputs=run.inputs,
            settings=run.settings,
            data_record=data_record,
            scenario=run.scenario,
            status=status,
            created_at=run.created_at,
            start_time=start_time,
            end_time=end_time,
            result_revision_uuid=result_revision,
        )

    def _place_runs(
        self,
        project: Project,
        results: list[GetRunResult],
        user: AuthenticatedUserResult,
        stores: DatarecordStoreService,
    ) -> list[GetRunResult]:
        """`results` with the scenario, number and result revision of each run, read from
        the stores the runs started from. A run keeps the scenario it was created with while
        the store still has that scenario. Otherwise, as for a run that recorded none, the
        scenario is the one that points to its revision now, so a run in a store the project
        does not have, or from a revision no scenario points to, has none of them. A run
        the store publishes no result for keeps the result revision it came with, which is
        the one a snapshot run's last step wrote (see `_Snapshot.result_revision`)."""
        scenarios: dict[UUID, tuple[str, str]] = {}
        result_revisions: dict[UUID, UUID] = {}
        for store_url in {result.data_record.store_url for result in results}:
            try:
                store = self._project_store_name(project, store_url)
            except AuthorizationError:
                continue
            file = stores.store_file(project.uuid, store)
            if file is None:
                continue
            kinds = {
                reference.name: reference.kind
                for reference in stores.list_revisions(project.uuid, store, user).references
            }
            for result in results:
                if result.data_record.store_url != store_url:
                    continue
                scenario = _run_scenario(
                    result.scenario, kinds, result.data_record.revision_uuid, file
                )
                if scenario is not None:
                    scenarios[result.uuid] = (store_url, scenario)
                published = [
                    reference.revision
                    for reference in file.references.values()
                    if reference.run == result.uuid
                ]
                if published:
                    result_revisions[result.uuid] = published[-1]
        counts: dict[tuple[str, str], int] = {}
        numbers: dict[UUID, int] = {}
        for result in sorted(results, key=lambda result: result.created_at):
            key = scenarios.get(result.uuid)
            if key is not None:
                counts[key] = numbers[result.uuid] = counts.get(key, 0) + 1
        return [
            result.model_copy(
                update={
                    "scenario": scenarios[result.uuid][1] if result.uuid in scenarios else None,
                    "number": numbers.get(result.uuid),
                    "result_revision_uuid": result_revisions.get(
                        result.uuid, result.result_revision_uuid
                    ),
                }
            )
            for result in results
        ]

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

    def get_run(
        self,
        run_uuid: UUID,
        user: AuthenticatedUserResult,
        stores: DatarecordStoreService | None = None,
    ) -> GetRunResult:
        """One run. Without `stores` it carries the scenario it was created with but no number,
        and no result revision unless it is a snapshot run:
        the number counts the project's other runs, so with `stores` they are all read.
        The store service is passed in, not injected."""
        run, project = self._get_run_with_project(run_uuid, user)
        if stores is None:
            return self._build_run_result(project.uuid, run, self._read_project_flow_runs([run]))
        runs = self._list_project_runs(project.id)
        placed = self._place_runs(
            project,
            self._build_run_results(project.uuid, runs, self._read_project_flow_runs(runs)),
            user,
            stores,
        )
        return next(result for result in placed if result.uuid == run_uuid)

    def rename_run(
        self, run_uuid: UUID, name: str, user: AuthenticatedUserResult
    ) -> RenameRunResult:
        """Gives the run the name its user chose, replacing any it had. Reads and writes
        the database only, so it works without Prefect and for a snapshot run. The log
        names the run by its uuid alone, since the name is its user's own text."""
        run, _ = self._get_run_with_project(run_uuid, user)
        run.name = name
        self.db.commit()

        logger.info(f"Run {run_uuid} was renamed by its user")
        return RenameRunResult(uuid=run_uuid, name=name)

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

    def get_result_selection(
        self,
        project_uuid: UUID,
        store: str,
        revision_uuid: UUID,
        user: AuthenticatedUserResult,
        stores: DatarecordStoreService,
    ) -> GetResultSelectionResult:
        """The selection of the step that wrote a published revision, or None for an
        imported result without a recorded run. Example copies share output revision
        ids but each project assigns its own run ids."""
        project = self.user_service.get_owned_project(project_uuid, user)
        file = stores.store_file(project_uuid, store)
        if file is None:
            raise StoreNotFoundError(project_uuid, store)
        references = [ref for ref in file.references.values() if ref.revision == revision_uuid]
        if not references:
            raise HTTPException(status_code=404, detail="No reference matches this revision.")
        for example in EXAMPLE_RUNS:
            if example["store"] == store:
                for step in example["steps"]:
                    if step["output"] == str(revision_uuid):
                        return GetResultSelectionResult(selection=step["select"])
        for reference in references:
            if reference.run is None:
                continue
            run = (
                self.db.query(Run)
                .filter(Run.uuid == reference.run, Run.project_id == project.id)
                .one_or_none()
            )
            if run is None:
                raise HTTPException(status_code=404, detail=f"Run {reference.run} not found")
            flow = _read_publishable_flow_run(run)
            planned = plan(_flow_run_playbook(flow), flow.parameters["inputs"])
            for active in planned.steps:
                if active.path[-1] == reference.step:
                    return GetResultSelectionResult(selection=active.select)
            raise HTTPException(status_code=409, detail="No run step matches this result revision.")
        return GetResultSelectionResult(selection=None)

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
        latest_block_runs = list(block_runs_by_step_name.values())
        outputs = _read_block_run_outputs(latest_block_runs)
        cached_from = self._read_cached_from(run.project_id, latest_block_runs)

        return GetRunStepsResult(
            uuid=run.uuid,
            steps=[
                _build_run_step_result(
                    step, active_step_names, block_runs_by_step_name, outputs, cached_from
                )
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
            placed = self.get_run(run_uuid, user, stores)
            if placed.scenario is None or placed.number is None:
                raise HTTPException(
                    status_code=409,
                    detail=f"Revision {record.revision_uuid} the run started from is not a "
                    f"scenario reference of store {store!r}",
                )
            new = self._result_references(
                run, placed.number, flow_run, project, store, placed.scenario
            )
            added = store_files.add_references(project.uuid, store, new) if new else {}
            published = {
                name: reference for name, reference in added.items() if reference.run == run_uuid
            }

        return PublishRunResultsResult(
            results=[_published_result(name, reference) for name, reference in published.items()]
        )

    def _result_references(
        self, run: Run, number: int, flow_run: FlowRun, project: Project, store: str, base: str
    ) -> dict[str, StoreReference]:
        """The references for the completed result steps of the run, by name."""
        with get_client(sync_client=True) as client:
            block_runs = _read_block_runs(client, run.prefect_flow_run_id)
        block_runs_by_step_name = _latest_block_runs_by_step_name(block_runs)
        outputs = _read_block_run_outputs(list(block_runs_by_step_name.values()))
        short_id = run.uuid.hex[:RUN_ID_LENGTH]
        playbook = _flow_run_playbook(flow_run)
        references = {}
        for step in playbook.steps:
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
                label=f"Run #{number} (step: {_block_title(step.block.name)})",
                description=f"{playbook.name}, run {short_id}",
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
