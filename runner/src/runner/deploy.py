# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Make this stack able to run playbooks: create its work pools, register its deployments.

    python -m runner.deploy

Run as the one-shot `playbooks-provision` service in compose, before the workers
start. Running it again is harmless — pools and deployments are created or
updated, never duplicated, which is also how an image or wiring change rolls out.

Two kinds of pool, because the two kinds of work want different things:

- **docker**, for blocks. Each step gets its own throwaway container, with the
  pool's job template carrying the image, network and environment those
  containers need.
- **process**, for the playbook orchestration flow. `run_playbook` blocks for
  the whole playbook, so it runs inside a long-lived worker rather than in a
  container that would idle for hours waiting on its steps. This pool carries
  the limit on how many playbook runs go at once.

It pins each block environment's image to a digest first, through the Docker
daemon, and hands the pinned map to the playbook worker through the `run-playbook`
deployment (see `pinned_exec_images`).

It also registers the two automations that clear up after a playbook run whose
process is gone: one ends the run as `CRASHED` once its heartbeats stop, the
other cancels the step it was waiting for. docs/explanation/platform/orchestration.md
describes both. A third ends a cancellation that no worker acted on (see
`unfinished_cancellation_automation`).

This is the local apply layer: `playbook` works out *what* a playbook needs, and
this file decides *how* it exists here. A Kubernetes-based apply layer is the
same seam, changing the pool's type rather than anything above it.
"""

import logging
from datetime import timedelta

from prefect import Flow
from prefect.client.orchestration import get_client
from prefect.client.schemas.actions import WorkPoolCreate, WorkPoolUpdate
from prefect.client.schemas.filters import (
    FlowFilter,
    FlowFilterName,
    FlowRunFilter,
    FlowRunFilterState,
    FlowRunFilterStateType,
)
from prefect.client.schemas.objects import TERMINAL_STATES, FlowRun, StateType
from prefect.events.actions import ChangeFlowRunState
from prefect.events.schemas.automations import AutomationCore, EventTrigger, Posture
from prefect.exceptions import ObjectAlreadyExists
from prefect.runner.storage import LocalStorage
from prefect.types.entrypoint import EntrypointType

from runner import config
from runner.flows import (
    AWAITED_EVENT,
    BLOCK_FLOW_NAME,
    PLAYBOOK_FLOW_NAME,
    emit_flow_run_event,
    run_block,
    run_playbook,
)

logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)

CODE_PATH = "/app"
"""Where the worker already has this package; matches the WORKDIR both
`docker/runner-image.Dockerfile` and `docker/block-image.Dockerfile`'s
`block-prefect-runtime` stage set, since both deployments below use it.

Prefect's default storage step copies a deployment's whole working directory
before every run. Pointing it at a directory that is already there makes starting
a run a `cd` rather than a copy.
"""

SILENT_RUN_AUTOMATION = "crash-silent-playbook-runs"
UNAWAITED_STEP_AUTOMATION = "cancel-unawaited-playbook-steps"
UNFINISHED_CANCELLATION_AUTOMATION = "finish-playbook-run-cancellations"

CANCELLATION_TIMEOUT_SECONDS = 60
"""How long a playbook run may stay `CANCELLING`. Twice the 30 seconds Prefect gives
the process of a run to exit before it kills it."""

HEARTBEAT_EVENT = "prefect.flow-run.heartbeat"

CLAIMED_EVENT = "prefect.flow-run.Pending"
"""What Prefect sends when a worker claims a flow run. The automation watches from
here, so a run whose worker dies before the first heartbeat is ended too."""

WATCH_EVENT = "manta.flow-run.watched"
"""What the provisioner sends for a flow run that exists already, so that the
automations watch it too (see `watch_unfinished_runs`)."""


def _state_events(*state_names: str) -> frozenset[str]:
    """The events Prefect sends when a flow run enters the states with these names.
    Prefect names the event after the state's name, not its type."""
    return frozenset(f"prefect.flow-run.{state_name}" for state_name in state_names)


ENDED_EVENTS = _state_events("Completed", "Failed", "TimedOut", "Crashed", "Cancelled")

REQUEUED_EVENTS = _state_events("Scheduled", "AwaitingRetry", "AwaitingConcurrencySlot")
"""What Prefect sends when a flow run is back in the queue, where no process is
answerable for it."""

CANCELLING_EVENT = "prefect.flow-run.Cancelling"

PAGE_SIZE = 200


def docker_job_template() -> dict:
    """A docker work pool's job template: each job is a container running a block.

    The network, the environment, and the memory and CPU limits become defaults
    for every job the pool runs. The image deliberately does not: it is a property
    of the *step's* environment, not of the pool, so every run supplies its own
    (see PrefectBlockRunner).
    """
    from prefect_docker.worker import DockerWorker

    template = DockerWorker.get_default_base_job_template()
    defaults = {
        # Images are built locally and never pushed, so a `latest` tag must not
        # send the worker to a registry first.
        "image_pull_policy": "Never",
        # Job containers are throwaway by design; their logs live in Prefect.
        "auto_remove": True,
        "env": config.job_environment(),
        "networks": [config.docker_network()],
        **config.job_limits(),
    }
    variables = template["variables"]["properties"]
    for key, value in defaults.items():
        variables[key]["default"] = value
    return template


def ensure_docker_pool(name: str, base_job_template: dict) -> None:
    """Create the docker work pool `name`, or bring it up to date.

    An existing pool is updated rather than left alone: the template carries the
    image and wiring, and re-provisioning is how changes to those roll out.
    """
    create = WorkPoolCreate(name=name, type="docker", base_job_template=base_job_template)
    with get_client(sync_client=True) as client:
        try:
            client.create_work_pool(create)
            logger.info("Created work pool %r", name)
        except ObjectAlreadyExists:
            client.update_work_pool(
                work_pool_name=name, work_pool=WorkPoolUpdate(base_job_template=base_job_template)
            )
            logger.info("Updated work pool %r", name)


def ensure_process_pool(name: str, concurrency_limit: int) -> None:
    """Create the process work pool `name`, or bring its concurrency limit up to date.

    At most `concurrency_limit` of the pool's flow runs are active at once; further
    ones stay queued in Prefect until a slot frees up. An existing pool is updated
    too, because re-provisioning is how a changed limit rolls out.
    """
    with get_client(sync_client=True) as client:
        try:
            client.create_work_pool(
                WorkPoolCreate(name=name, type="process", concurrency_limit=concurrency_limit)
            )
            logger.info("Created work pool %r, limited to %d runs at once", name, concurrency_limit)
        except ObjectAlreadyExists:
            client.update_work_pool(
                work_pool_name=name, work_pool=WorkPoolUpdate(concurrency_limit=concurrency_limit)
            )
            logger.info("Updated work pool %r, limited to %d runs at once", name, concurrency_limit)


def pinned_image(tag: str) -> str:
    """The image `tag` names in the local Docker daemon, pinned so it cannot move.

    Its registry digest (`repo@sha256:...`) if it has one for the tag's repository,
    else its local image ID (`sha256:...`), which the docker pool can start as it
    never pulls (see `docker_job_template`). Raises if the daemon has no such image.
    """
    import docker
    from docker.utils import parse_repository_tag

    image = docker.from_env().images.get(tag)
    repository = parse_repository_tag(tag)[0]
    return next(
        (digest for digest in image.attrs["RepoDigests"] if digest.split("@", 1)[0] == repository),
        image.id,
    )


def pinned_exec_images() -> dict[str, str]:
    """Each image of `config.exec_images`, pinned (see `pinned_image`).

    The playbook worker gets this in place of the tags, so the image of each step it
    dispatches names the block code exactly, which the step cache relies on (see
    `flows.block_cache_key`), without that worker having access to Docker.
    """
    return {env: pinned_image(tag) for env, tag in config.exec_images().items()}


def deploy(flow: Flow, name: str, pool: str, job_variables: dict | None = None) -> str:
    """Create or update one of the two deployments a playbook run is made of."""
    deployment = flow.to_deployment(
        name=name,
        work_pool_name=pool,
        job_variables=job_variables,
        # Record `runner.flows:<flow>` rather than a file path: whatever runs it
        # finds the flow by importing it from its own installed packages.
        entrypoint_type=EntrypointType.MODULE_PATH,
    )
    deployment.storage = LocalStorage(path=CODE_PATH)
    deployment_id = str(deployment.apply())
    logger.info("Deployed %s/%s onto pool %r", name, name, pool)
    return deployment_id


def _silence_trigger(
    flow_name: str, after: set[str], expect: set[str], timeout_seconds: int
) -> EventTrigger:
    """A trigger that fires for a flow run of `flow_name` once none of the `expect`
    events has arrived for `timeout_seconds`, counted from the last `after` event.
    Each flow run is waited for on its own."""
    return EventTrigger(
        match={"prefect.resource.id": "prefect.flow-run.*"},
        match_related={"prefect.resource.role": "flow", "prefect.resource.name": flow_name},
        after=after,
        expect=expect,
        for_each={"prefect.resource.id"},
        posture=Posture.Proactive,
        threshold=1,
        within=timedelta(seconds=timeout_seconds),
    )


def silent_run_automation(timeout_seconds: int) -> AutomationCore:
    """The automation that ends a playbook run whose process is gone.

    A claimed `run-playbook` flow run that sends no heartbeat for `timeout_seconds`,
    and neither ends nor goes back to the queue, is set to `CRASHED`. Each heartbeat
    starts the wait again. A queued run has no process yet, so it is not watched.
    """
    return AutomationCore(
        name=SILENT_RUN_AUTOMATION,
        description=(
            f"Ends a {PLAYBOOK_FLOW_NAME} flow run as crashed once it has sent no heartbeat "
            f"for {timeout_seconds} seconds, so that a run whose process is gone stops "
            "counting as active."
        ),
        trigger=_silence_trigger(
            PLAYBOOK_FLOW_NAME,
            after={CLAIMED_EVENT, WATCH_EVENT, HEARTBEAT_EVENT},
            expect={HEARTBEAT_EVENT, *ENDED_EVENTS, *REQUEUED_EVENTS},
            timeout_seconds=timeout_seconds,
        ),
        actions=[
            ChangeFlowRunState(
                state=StateType.CRASHED,
                message=(
                    "The process running this playbook stopped reporting, "
                    f"so the run was ended after {timeout_seconds} seconds of silence."
                ),
            )
        ],
    )


def unawaited_step_automation(timeout_seconds: int) -> AutomationCore:
    """The automation that cancels a step no playbook run is waiting for.

    A `run-block` flow run that gets no `AWAITED_EVENT` for `timeout_seconds`, and
    has not ended, is set to `CANCELLING`, queued or running. Prefect then stops its
    container, as it does when a playbook run cancels a step itself.
    """
    return AutomationCore(
        name=UNAWAITED_STEP_AUTOMATION,
        description=(
            f"Cancels a {BLOCK_FLOW_NAME} flow run once no playbook run has waited for it "
            f"for {timeout_seconds} seconds, so that the step of a playbook run whose "
            "process is gone does not keep its container."
        ),
        trigger=_silence_trigger(
            BLOCK_FLOW_NAME,
            after={AWAITED_EVENT, WATCH_EVENT},
            expect={AWAITED_EVENT, *ENDED_EVENTS, CANCELLING_EVENT},
            timeout_seconds=timeout_seconds,
        ),
        actions=[
            ChangeFlowRunState(
                state=StateType.CANCELLING,
                message=(
                    "The playbook run that started this step stopped waiting for it, "
                    f"so the step was cancelled after {timeout_seconds} seconds."
                ),
            )
        ],
    )


def unfinished_cancellation_automation(timeout_seconds: int) -> AutomationCore:
    """The automation that ends a cancellation which the playbook worker did not act on.

    A `run-playbook` flow run that is `CANCELLING` for `timeout_seconds` without
    ending is set to `CANCELLED`. The worker normally does that itself after it has
    ended the process of the run. It misses a cancellation that arrives while it is
    starting that process: the process then refuses to run a flow that is being
    cancelled and exits, and nothing ends the flow run. The step of such a run, if
    it has one, is left to `unawaited_step_automation`.
    """
    return AutomationCore(
        name=UNFINISHED_CANCELLATION_AUTOMATION,
        description=(
            f"Ends a {PLAYBOOK_FLOW_NAME} flow run as cancelled once it has been cancelling "
            f"for {timeout_seconds} seconds, so that a cancellation the worker missed "
            "does not keep the run active."
        ),
        trigger=_silence_trigger(
            PLAYBOOK_FLOW_NAME,
            after={CANCELLING_EVENT},
            expect=set(ENDED_EVENTS),
            timeout_seconds=timeout_seconds,
        ),
        actions=[
            ChangeFlowRunState(
                state=StateType.CANCELLED,
                message=(
                    "The run was still being cancelled after "
                    f"{timeout_seconds} seconds, so it was ended."
                ),
            )
        ],
    )


def replace_automation(automation: AutomationCore) -> None:
    """Register an automation, in place of any earlier one of the same name.

    Prefect does not keep automation names unique, and an earlier copy would go on
    acting by its older timeout. Replacing an automation drops what it was watching,
    which is why `watch_unfinished_runs` follows.
    """
    with get_client(sync_client=True) as client:
        for earlier in client.read_automations_by_name(automation.name):
            client.delete_automation(earlier.id)
        client.create_automation(automation)
    logger.info("Registered automation %r", automation.name)


def unfinished_flow_runs(flow_name: str, *, queued: bool) -> list[FlowRun]:
    """Every flow run of `flow_name` that has not ended. With `queued` false, only
    those a worker has claimed, so none that still waits in the queue."""
    left_out = [*TERMINAL_STATES] if queued else [*TERMINAL_STATES, StateType.SCHEDULED]
    unfinished = FlowRunFilter(
        state=FlowRunFilterState(type=FlowRunFilterStateType(not_any_=left_out))
    )
    of_flow = FlowFilter(name=FlowFilterName(any_=[flow_name]))
    runs: list[FlowRun] = []
    with get_client(sync_client=True) as client:
        while True:
            page = client.read_flow_runs(
                flow_filter=of_flow,
                flow_run_filter=unfinished,
                limit=PAGE_SIZE,
                offset=len(runs),
            )
            runs.extend(page)
            if len(page) < PAGE_SIZE:
                return runs


def watch_unfinished_runs() -> None:
    """Have the automations watch every playbook run and step that exists already.

    An automation starts watching a flow run at an event of that run, and a run whose
    process was gone before the automation was replaced sends none. So the provisioner
    sends one event for each. A run that is alive answers with its next report, and
    the others are ended once the heartbeat timeout has passed.

    A queued playbook run is left out, as the automation never watches one. A queued
    step is not: it would start later, with nothing waiting for its result.
    """
    playbook_runs = unfinished_flow_runs(PLAYBOOK_FLOW_NAME, queued=False)
    for run in playbook_runs:
        emit_flow_run_event(WATCH_EVENT, run, PLAYBOOK_FLOW_NAME)
    steps = unfinished_flow_runs(BLOCK_FLOW_NAME, queued=True)
    for step in steps:
        emit_flow_run_event(WATCH_EVENT, step, BLOCK_FLOW_NAME)
    logger.info(
        "Watching %d playbook run(s) and %d step(s) that existed already",
        len(playbook_runs),
        len(steps),
    )


def main() -> None:
    # Before anything is touched: a deploy with settings that cannot work stops
    # here, and the workers, which wait for this to succeed, never start.
    config.check_timeouts()
    config.check_heartbeat()
    config.check_block_limits()
    exec_images = ",".join(f"{env}={image}" for env, image in pinned_exec_images().items())
    logger.info("Pinned block images: %s", exec_images)

    blocks_pool = config.blocks_pool()
    ensure_docker_pool(blocks_pool, docker_job_template())
    deploy(run_block, BLOCK_FLOW_NAME, blocks_pool)

    playbooks_pool = config.playbooks_pool()
    ensure_process_pool(playbooks_pool, config.max_concurrent_playbook_runs())
    deploy(
        run_playbook,
        PLAYBOOK_FLOW_NAME,
        playbooks_pool,
        job_variables={"env": {"MANTA_ENV_IMAGES": exec_images}},
    )

    heartbeat_timeout = config.playbook_heartbeat_timeout_seconds()
    replace_automation(silent_run_automation(heartbeat_timeout))
    replace_automation(unawaited_step_automation(heartbeat_timeout))
    replace_automation(unfinished_cancellation_automation(CANCELLATION_TIMEOUT_SECONDS))
    watch_unfinished_runs()


if __name__ == "__main__":
    main()
