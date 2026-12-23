# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The two Prefect flows every playbook run is made of.

`run-playbook` walks a playbook document with `playbook`'s engine and dispatches
each step to `run-block`. Every `run-block` flow run is picked up by the docker
work pool, so each step executes in its own throwaway container from that
environment's execution image.

Both flows are deployed once, statically (see `deploy.py`). Playbooks are data
passed in as parameters, so nothing is ever deployed per playbook or per block.

Everything passed in has crossed a process boundary, so revisions arrive as plain
`{"store": ..., "id": ...}` data (`RevisionRef.to_dict()`): a store and one of its
revisions. A loaded model could never travel this way, which is exactly why blocks
pass pointers to data rather than the data itself.
"""

import hashlib
import json
import logging
import time
from uuid import UUID

from playbook.blocks import BlockSpec, Catalogue, RevisionRef
from playbook.blocks.registry import import_block
from playbook.playbooks import execute_playbook, parse_doc, playbook_from_doc
from prefect import Task, flow, get_run_logger
from prefect.artifacts import create_table_artifact
from prefect.client.orchestration import SyncPrefectClient, get_client
from prefect.client.schemas.actions import ArtifactCreate
from prefect.client.schemas.filters import (
    ArtifactFilter,
    ArtifactFilterFlowRunId,
    ArtifactFilterKey,
)
from prefect.client.schemas.objects import Artifact, FlowRun
from prefect.client.schemas.sorting import ArtifactSort
from prefect.deployments import run_deployment
from prefect.events import emit_event
from prefect.runtime import flow_run as current_flow_run
from prefect.settings import PREFECT_LOGGING_EXTRA_LOGGERS, PREFECT_LOGGING_LEVEL
from prefect.states import Cancelling, Completed, Pending

from runner.config import (
    block_timeout_seconds,
    exec_image,
    playbook_heartbeat_seconds,
    playbook_timeout_seconds,
)

logger = logging.getLogger(__name__)

BLOCK_FLOW_NAME = "run-block"
PLAYBOOK_FLOW_NAME = "run-playbook"

OUTPUT_ARTIFACT_KEY = "block-output"
"""The key of the one-row table artifact `run-block` publishes its output revision as.
It is how that revision travels back out of the block's container: to the orchestrator,
which hands it to the next step, and to Manta's backend, which reports it."""

CACHE_ARTIFACT_PREFIX = "block-cache-"
"""The start of the key of the artifact that records a step's output revision as the
cached output of every later step with the same block, settings (defaults filled
in), input and image (see `block_cache_key`). Each completed block run writes one;
the latest of a key wins.

An entry never points at a revision that is gone while its input is still there: a
block writes its output into its input's store, and Manta deletes a store only whole,
with its project, whose runs' artifacts go too (see the backend's `delete_flow_runs`).

TODO(post-MVP): like the reading of a step's output in `_block_output`, this index
lives in Prefect artifacts. Move it to a table in Manta's own Postgres, together with
that output, once data records are tracked in Manta's own database."""

CACHED_STATE_NAME = "Cached"
"""The name of the `COMPLETED` state of a step that reused an earlier step's output
rather than running its block."""

CACHED_FROM_TAG_PREFIX = "cached-from:"
"""The start of the tag that names, by its id, the `run-block` flow run that computed
the output a step marked `CACHED_STATE_NAME` reused."""

TIMED_OUT_STATE_NAME = "TimedOut"
"""The name Prefect gives the `FAILED` state of a flow run that exceeded its timeout,
or that raised a `TimeoutError`. Nothing else tells a timeout from another failure:
`PrefectBlockRunner` reads it off a step, and Manta's backend off a run."""

BLOCK_POLL_SECONDS = 5
"""How often `PrefectBlockRunner` asks whether a step has finished. The same interval
`run_deployment` polls at when it does the waiting itself."""

AWAITED_EVENT = "manta.playbook-step.awaited"
"""What a playbook run sends for the step it is waiting for, at the heartbeat interval.
`deploy.py` registers the automation that cancels a step which stops getting it."""


def deployment_name(flow_name: str) -> str:
    """A flow's deployment, in Prefect's own `"<flow>/<deployment>"` form.

    Every flow here has exactly one deployment (see `deploy.py`), and that
    deployment's own name is simply the flow's name — so this is the one place
    that turns a flow name into the string `run_deployment`/`to_deployment` need,
    rather than writing `f"{name}/{name}"` at each call site.
    """
    return f"{flow_name}/{flow_name}"


BLOCK_DEPLOYMENT = deployment_name(BLOCK_FLOW_NAME)
PLAYBOOK_DEPLOYMENT = deployment_name(PLAYBOOK_FLOW_NAME)
"""What a caller dispatches a playbook run at, once `deploy.py` has run."""


class BlockRunFailedError(Exception):
    """Raised when a step's flow run did not complete."""


class StaleCatalogueError(Exception):
    """Raised when a block's settings in its image differ from those the catalogue a
    step was resolved against describes, so the defaults filled into its cache key
    may not be the ones it would run with."""


class BlockTimedOutError(BlockRunFailedError, TimeoutError):
    """Raised when a step's flow run exceeded the block timeout.

    A `TimeoutError` on purpose: Prefect ends a flow run that raises one as timed
    out, so the playbook run reports the timeout as well, not a failure of some
    other kind.
    """


def catalogue_parameter(catalogue: Catalogue) -> str:
    """Encode a catalogue for crossing Prefect as a `run-playbook` parameter.

    Must be a JSON **string**, never a dict: Prefect walks dict flow parameters
    and resolves any `{"$ref": ...}` inside them as its own block-document
    reference. A catalogue of JSON schemas is full of `$ref`s, so passing one as
    a dict crashes the flow run with "Block document ID '#/$defs/...' is not a
    valid UUID". `run_playbook` decodes it with `parse_catalogue_parameter`.
    """
    return catalogue.model_dump_json()


def parse_catalogue_parameter(raw: str) -> Catalogue:
    """The inverse of `catalogue_parameter`."""
    return Catalogue.model_validate_json(raw)


def set_block_log_levels() -> None:
    """Give each block logger without a level of its own the level Prefect logs at.

    Prefect ships the loggers `PREFECT_LOGGING_EXTRA_LOGGERS` names, but each still
    drops what is below its level, by default that of the root logger. A level the
    block library set, for a framework it runs, is its own and stays.
    """
    for name in PREFECT_LOGGING_EXTRA_LOGGERS.value():
        block_logger = logging.getLogger(name)
        if block_logger.level == logging.NOTSET:
            block_logger.setLevel(PREFECT_LOGGING_LEVEL.value())


@flow(
    name=BLOCK_FLOW_NAME,
    # Fills in from this flow's own call parameters below, not from anything
    # read in the function body — this is the only place `step_name` is used.
    flow_run_name="{step_name}[{block}]",
    # A block's own print()s are part of its log, and solvers are talkative.
    log_prints=True,
    # Read when this module is imported, so in the block's own container (see
    # config.job_environment). Once it passes, Prefect raises inside the block: the
    # flow run ends as timed out, and its container exits and is removed.
    timeout_seconds=block_timeout_seconds(),
)
def run_block(
    block: str,
    locator: str,
    step_name: str,
    config: dict,
    revision: dict,
    settings_schema: str,
) -> dict:
    """Run one block by name, in this container, and report where its result went.

    Every block shares the one deployment of this flow, so the block to run arrives as
    a parameter: its name, and `locator`, the `module:Class` that the catalogue of the
    dispatching process gives for it. Only that module is imported, so this container
    loads no block library it was not asked for, and runs exactly the block the
    catalogue describes. `step_name` is the path of the step that uses this block within its
    playbook, as ids joined by `/`. It differs from the name of the block, because
    more than one step can use the same block. `step_name` names the flow run above
    only, and plays no part in running the block. `settings_schema` is the
    `settings_schema_digest` of the block's settings as the catalogue the step was
    resolved against describes them; the block refuses to run if its own differ.

    This is the only code in this runtime that runs inside a block's own
    environment, and it does not import a block until asked for one.
    """
    # Imported here: only a block's own image installs `playbook[run]`, and the
    # control image imports this module to dispatch at this flow.
    from playbook.blocks.run import run_block_on

    set_block_log_levels()
    block_cls = import_block(locator)
    if settings_schema_digest(block_cls.CONFIG.model_json_schema()) != settings_schema:
        raise StaleCatalogueError(
            f"step {step_name!r} was resolved against a catalogue whose settings of block "
            f"{block!r} differ from this image's: start the run again, so that it is "
            "resolved against the catalogue that matches this image"
        )
    output = run_block_on(block_cls, config, RevisionRef.from_dict(revision)).to_dict()
    create_table_artifact(table=[output], key=OUTPUT_ARTIFACT_KEY)
    return output


class PrefectBlockRunner:
    """`playbook`'s BlockRunner seam, implemented as one flow run per block.

    The engine hands over one fully spelled-out block invocation at a time; each
    becomes a `run-block` flow run on the docker work pool, which the worker turns
    into a fresh container. Moving execution to Kubernetes later means changing
    the work pool's type, not this class.

    A block declares the environment it needs as a name, and that name picks the
    container image for that block alone. Two frameworks that could never share a
    virtualenv can therefore appear in one playbook: `block.env` is on the spec
    the catalogue provides, so this works in a process that cannot import a block.
    """

    def run_block(
        self,
        block: BlockSpec,
        *,
        step_path: tuple[str, ...],
        config: dict,
        revision: RevisionRef,
    ) -> RevisionRef:
        step_name = "/".join(step_path)
        image = exec_image(block.env)
        settings_schema = settings_schema_digest(block.config_schema)
        parameters = {
            "block": block.name,
            "locator": block.description.module,
            "step_name": step_name,
            "config": config,
            "revision": revision.to_dict(),
            "settings_schema": settings_schema,
        }
        settings = _settings_with_defaults(block.config_schema, config)
        cache_key = block_cache_key(
            block.name, block.description.module, settings, revision, image, settings_schema
        )
        cached = _cached_output(cache_key)
        if cached is not None:
            return _reuse_output(*cached, image=image, parameters=parameters)
        # Dispatching from inside a flow makes the block run a child of the
        # playbook run, which is what groups a run's steps under it in Prefect.
        # Prefect records job_variables on the flow run, so which image ran a
        # given step stays answerable after the fact.
        flow_run = run_deployment(
            name=BLOCK_DEPLOYMENT,
            job_variables={"image": image},
            parameters=parameters,
            # Only create the flow run: `_wait_for_block_run` does the waiting, so
            # that the step can be cancelled if this playbook run stops waiting.
            timeout=0,
        )
        flow_run = _wait_for_block_run(flow_run)
        state = flow_run.state
        if state is not None and state.name == TIMED_OUT_STATE_NAME:
            raise BlockTimedOutError(
                f"step {step_name!r} ({block.name}) exceeded the block timeout; "
                f"its log is on flow run {flow_run.id}"
            )
        if state is None or not state.is_completed():
            raise BlockRunFailedError(
                f"step {step_name!r} ({block.name}) ended in state "
                f"{state.type.value if state else 'UNKNOWN'}; "
                f"its log is on flow run {flow_run.id}"
            )
        output = _block_output(flow_run.id, step_name)
        with get_client(sync_client=True) as client:
            _publish_revision(client, cache_key, flow_run.id, output)
        return output


def _settings_with_defaults(schema: dict, config: dict) -> dict:
    """`config` as the block receives it: with every setting it leaves out that has a
    default in the block's settings `schema` filled in.

    The block's settings model cannot be imported here, so the defaults come from its
    JSON schema, as pydantic writes it. Nested settings are filled too, whether given in
    full, in part, or left out. A nested model left out has no `default` in the schema,
    because pydantic gives it a default factory instead; it is filled from an empty one,
    which describing a block in `playbook` checks is what the factory builds.
    Of a union (`anyOf`), a given value is filled only if its one other branch is `null`,
    as in the `Model | None` that pydantic writes for an optional nested model. Any other
    union is left as given, because a dict filled from one branch could have been meant
    for another, such as the `dict` of `Model | dict`.
    """
    definitions = schema.get("$defs", {})

    def resolved(node: dict) -> dict:
        return definitions[node["$ref"].rpartition("/")[2]] if "$ref" in node else node

    def model(node: dict) -> dict | None:
        """The object schema `node` describes, directly or as the only branch of a union
        that is not `null`."""
        branches = [resolved(branch) for branch in resolved(node).get("anyOf", [node])]
        models = [branch for branch in branches if branch.get("type") != "null"]
        return models[0] if len(models) == 1 and "properties" in models[0] else None

    def fill(node: dict, value: object) -> object:
        target = model(node)
        if target is None or not isinstance(value, dict):
            return value
        filled = dict(value)
        for key, child in target["properties"].items():
            if key in value:
                filled[key] = fill(child, value[key])
            elif "default" in child:
                filled[key] = fill(child, child["default"])
            elif key not in target.get("required", []) and "properties" in resolved(child):
                filled[key] = fill(child, {})
        return filled

    return fill(schema, config)


def settings_schema_digest(schema: dict) -> str:
    """A digest of a block's settings `schema`, which names the version of the
    catalogue entry that a step's settings were filled in from."""
    return hashlib.sha256(json.dumps(schema, sort_keys=True).encode()).hexdigest()


def block_cache_key(
    block: str,
    locator: str,
    config: dict,
    revision: RevisionRef,
    image: str,
    settings_schema: str,
) -> str:
    """The key of the artifact that caches the output of running `block`, imported from
    `locator`, with `config` on `revision` in `image`, with its defaults filled in from
    the settings schema whose digest is `settings_schema`.

    `config` is the block's settings with their defaults filled in (see
    `_settings_with_defaults`), so that two steps that spell out a default or leave it
    out share a key. A hash of all six, so that a step reuses an earlier output only
    when nothing that could change it differs. That holds because the blocks are deterministic,
    and because `image` is pinned to a digest (see `deploy.pinned_exec_images`): it
    names the block code exactly, where a tag could move on to a new build.
    `locator` names the class in that image, which a change of block libraries can
    point at another class under the same block name.
    `settings_schema` binds the filled-in defaults to that code: a run still queued
    with an older catalogue gets a key of its own, and its block refuses to run in an
    image whose settings differ (see `run_block`), so it never writes one.
    """
    payload = {
        "block": block,
        "locator": locator,
        "config": config,
        "revision": revision.to_dict(),
        "image": image,
        "settings_schema": settings_schema,
    }
    digest = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
    return f"{CACHE_ARTIFACT_PREFIX}{digest}"


def _cached_output(cache_key: str) -> tuple[RevisionRef, UUID] | None:
    """The output revision cached under `cache_key` and the id of the `run-block` flow
    run that computed it, or None if no step has written one."""
    with get_client(sync_client=True) as client:
        artifacts = client.read_artifacts(
            artifact_filter=ArtifactFilter(key=ArtifactFilterKey(any_=[cache_key])),
            sort=ArtifactSort.CREATED_DESC,
            limit=1,
        )
    if not artifacts:
        return None
    [artifact] = artifacts
    if artifact.flow_run_id is None:
        raise RuntimeError(f"cache artifact {artifact.id} ({cache_key}) has no flow run")
    return _artifact_revision(artifact), artifact.flow_run_id


def _reuse_output(
    cached: RevisionRef, source: UUID, *, image: str, parameters: dict
) -> RevisionRef:
    """Record a step as a `run-block` flow run that completed with the output `cached`,
    which the `run-block` flow run `source` computed, without starting a container, and
    return that output.

    The flow run gets the parameters, image and `block-output` artifact a real run
    of the step would have, and the playbook run as its parent, linked through a
    task run of it as `run_deployment` links one. That is what Manta's backend reads
    a run's steps from, so the step shows as completed with its output. Its
    `CACHED_FROM_TAG_PREFIX` tag names `source`, which the backend links the step to.
    """
    step_name, block = parameters["step_name"], parameters["block"]
    playbook_run_id = current_flow_run.id
    if playbook_run_id is None:
        raise RuntimeError(
            f"step {step_name!r} can only reuse a cached output inside a {PLAYBOOK_FLOW_NAME} "
            "flow run, which its flow run is recorded under"
        )
    message = (
        f"step {step_name!r} ({block}) reuses revision {cached.id} of {cached.store}, "
        "which an earlier run wrote from the same input, settings and image"
    )
    dispatch = Task(name=BLOCK_DEPLOYMENT, fn=lambda: None)
    with get_client(sync_client=True) as client:
        deployment = client.read_deployment_by_name(BLOCK_DEPLOYMENT)
        parent = client.create_task_run(
            task=dispatch,
            flow_run_id=UUID(playbook_run_id),
            dynamic_key=step_name,
            state=Pending(),
        )
        flow_run = client.create_flow_run_from_deployment(
            deployment.id,
            parameters=parameters,
            state=Completed(name=CACHED_STATE_NAME, message=message),
            name=f"{step_name}[{block}]",
            parent_task_run_id=parent.id,
            job_variables={"image": image},
            tags=[f"{CACHED_FROM_TAG_PREFIX}{source}"],
        )
        _publish_revision(client, OUTPUT_ARTIFACT_KEY, flow_run.id, cached)
    get_run_logger().info(message)
    return cached


def emit_flow_run_event(event: str, flow_run: FlowRun, flow_name: str) -> None:
    """Send an event about a flow run of the flow `flow_name`, shaped like the ones
    Prefect sends for it: the flow run is the event's resource and its flow is related.
    That is what lets one automation take both kinds as events of the same flow run."""
    emit_event(
        event=event,
        resource={
            "prefect.resource.id": f"prefect.flow-run.{flow_run.id}",
            "prefect.resource.name": flow_run.name,
        },
        related=[
            {
                "prefect.resource.id": f"prefect.flow.{flow_run.flow_id}",
                "prefect.resource.role": "flow",
                "prefect.resource.name": flow_name,
            }
        ],
    )


class _AwaitedStep:
    """Tells Prefect that a playbook run is still waiting for a step, at the heartbeat
    interval and for as long as it is asked to."""

    def __init__(self) -> None:
        self._due = time.monotonic()

    def report_if_due(self, flow_run: FlowRun) -> None:
        now = time.monotonic()
        if now < self._due:
            return
        emit_flow_run_event(AWAITED_EVENT, flow_run, BLOCK_FLOW_NAME)
        self._due = now + playbook_heartbeat_seconds()


def _wait_for_block_run(flow_run: FlowRun) -> FlowRun:
    """Wait until a step's flow run is final, and cancel it if the wait is cut short.

    The wait is cut short when the playbook run itself is ending: by its own
    timeout, which Prefect raises in here, by a cancellation, or because its worker
    is shutting down. The step would then run on with nothing waiting for its
    result, so it is cancelled, which stops its container.
    """
    awaited = _AwaitedStep()
    try:
        with get_client(sync_client=True) as client:
            while flow_run.state is not None and not flow_run.state.is_final():
                awaited.report_if_due(flow_run)
                time.sleep(BLOCK_POLL_SECONDS)
                flow_run = client.read_flow_run(flow_run.id)
    except BaseException:
        _cancel_block_run(flow_run.id)
        raise
    return flow_run


def _cancel_block_run(flow_run_id: UUID) -> None:
    """Ask Prefect to cancel a step's flow run, which stops and removes its container.

    The process Prefect runs beside the block in that container acts on this: it
    kills the block from outside, whatever the block is doing. Best effort, as the
    playbook run is already ending for a reason of its own that must not be masked.
    """
    try:
        with get_client(sync_client=True) as client:
            client.set_flow_run_state(
                flow_run_id,
                Cancelling(message="The playbook run ended before this step finished."),
            )
    except Exception:
        logger.exception(
            "Could not cancel flow run %s; its container may still be running", flow_run_id
        )


def _block_output(flow_run_id: UUID, step_name: str) -> RevisionRef:
    """The output revision a completed `run-block` flow run published (see `run_block`)."""
    # TODO(post-MVP): like the backend's reading of a run's outputs, this only finds a
    # step's output through the artifact its block run publishes to Prefect. Once data
    # records are tracked in Manta's own database, consider reading it from there.
    with get_client(sync_client=True) as client:
        artifacts = client.read_artifacts(
            artifact_filter=ArtifactFilter(
                flow_run_id=ArtifactFilterFlowRunId(any_=[flow_run_id]),
                key=ArtifactFilterKey(any_=[OUTPUT_ARTIFACT_KEY]),
            )
        )
    if not artifacts:
        raise BlockRunFailedError(
            f"step {step_name!r} completed without publishing its output revision; "
            f"its log is on flow run {flow_run_id}"
        )
    return _artifact_revision(artifacts[0])


def _artifact_revision(artifact: Artifact) -> RevisionRef:
    """The revision in a one-row table artifact, as `run_block` and `_publish_revision`
    write one."""
    [row] = json.loads(artifact.data)
    return RevisionRef.from_dict(row)


def _publish_revision(
    client: SyncPrefectClient, key: str, flow_run_id: UUID, revision: RevisionRef
) -> None:
    """Publish `revision` as a one-row table artifact of the flow run `flow_run_id`, in
    the form `run_block` publishes its output in."""
    client.create_artifact(
        ArtifactCreate(
            key=key,
            type="table",
            data=json.dumps([revision.to_dict()]),
            flow_run_id=flow_run_id,
        )
    )


@flow(
    name=PLAYBOOK_FLOW_NAME,
    # Read when this module is imported, so in the playbook worker. It covers the
    # whole playbook. A step still running when it passes is cancelled (see
    # `_wait_for_block_run`), and the run ends as timed out, which frees its slot.
    timeout_seconds=playbook_timeout_seconds(),
)
def run_playbook(playbook: dict, inputs: dict, revision: dict, catalogue: str) -> dict:
    """Run a whole playbook with `inputs`, given its document rather than the playbook itself.

    `catalogue` is what `playbook`'s blocks are resolved against — this process
    never imports a block library itself (see runner/tests/test_isolation.py), so the
    caller has to describe every block the playbook could use, encoded with
    `catalogue_parameter`.
    """
    resolved_catalogue = parse_catalogue_parameter(catalogue)
    built = playbook_from_doc(parse_doc(playbook), catalogue=resolved_catalogue)
    result = execute_playbook(
        built,
        RevisionRef.from_dict(revision),
        inputs,
        runner=PrefectBlockRunner(),
    )
    return result.to_dict()
