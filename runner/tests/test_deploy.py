# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""What the provisioner tells Prefect: what a block run is, how many playbook runs
go at once, and what happens to a playbook run that has gone silent and to its step."""

from datetime import timedelta
from types import SimpleNamespace
from uuid import uuid4

import docker
import pytest
from docker.errors import ImageNotFound
from prefect.client.schemas.objects import StateType
from prefect.exceptions import ObjectAlreadyExists

from runner import config, deploy, flows


@pytest.fixture(autouse=True)
def _stack_env(monkeypatch: pytest.MonkeyPatch) -> None:
    for name, value in {
        "MANTA_DOCKER_NETWORK": "manta-test_default",
        "MANTA_JOB_S3_ENDPOINT": "http://seaweedfs:8333",
        "PREFECT_API_URL": "http://prefect-server:4200/api",
        "PREFECT_API_AUTH_STRING": "user:secret",
        "S3_ACCESS_KEY": "key",
        "S3_SECRET_KEY": "secret",
        "MANTA_BLOCK_LOGGERS": "playbook_library",
        "MANTA_BLOCK_TIMEOUT_SECONDS": "600",
        "MANTA_PLAYBOOK_TIMEOUT_SECONDS": "1800",
        "MANTA_BLOCK_MEMORY_LIMIT_MB": "0",
        "MANTA_BLOCK_CPU_LIMIT": "0",
        "MANTA_ENV_IMAGES": "pypsa=block-prefect-runtime:pypsa",
    }.items():
        monkeypatch.setenv(name, value)


_LOCAL_IMAGES = {
    "block-prefect-runtime:pypsa": SimpleNamespace(id="sha256:built", attrs={"RepoDigests": []}),
    "ghcr.io/manta/block:abc": SimpleNamespace(
        id="sha256:pulled",
        attrs={"RepoDigests": ["ghcr.io/other@sha256:other", "ghcr.io/manta/block@sha256:pinned"]},
    ),
    "ghcr.io/manta/retagged:abc": SimpleNamespace(
        id="sha256:retagged", attrs={"RepoDigests": ["ghcr.io/other@sha256:other"]}
    ),
}
"""The images the Docker daemon has, by tag: one built here, one pulled from a registry,
and one pulled under another repository and tagged here."""


class _FakeImages:
    def get(self, tag: str) -> SimpleNamespace:
        if tag not in _LOCAL_IMAGES:
            raise ImageNotFound(f"No such image: {tag}")
        return _LOCAL_IMAGES[tag]


@pytest.fixture(autouse=True)
def _docker_daemon(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(docker, "from_env", lambda: SimpleNamespace(images=_FakeImages()))


class _FakePrefectClient:
    """Keeps the work pools and automations the provisioner creates, the updates it
    sends, and the flow runs it is given to read."""

    def __init__(self, existing: set[str] | None = None) -> None:
        self.existing = existing or set()
        self.created: dict = {}
        self.updated: dict = {}
        self.automations: list = []
        self.deleted_automations: list = []
        self.flow_runs: dict[str, list] = {}
        self.flow_run_queries: list[dict] = []

    def __enter__(self):
        return self

    def __exit__(self, *exc_info) -> None:
        return None

    def create_work_pool(self, work_pool) -> None:
        if work_pool.name in self.existing:
            raise ObjectAlreadyExists(http_exc=Exception("409 Conflict"))
        self.created[work_pool.name] = work_pool

    def update_work_pool(self, work_pool_name: str, work_pool) -> None:
        # Only the fields that were set, which is what the real client sends.
        self.updated[work_pool_name] = work_pool.model_dump(exclude_unset=True)

    def read_automations_by_name(self, name: str) -> list:
        return [automation for automation in self.automations if automation.name == name]

    def delete_automation(self, automation_id) -> None:
        self.deleted_automations.append(automation_id)
        self.automations = [a for a in self.automations if a.id != automation_id]

    def create_automation(self, automation) -> None:
        self.automations.append(automation)

    def read_flow_runs(self, *, flow_filter, flow_run_filter, limit: int, offset: int) -> list:
        [flow_name] = flow_filter.name.any_
        self.flow_run_queries.append(
            {
                "flow": flow_name,
                "left_out": {state.value for state in flow_run_filter.state.type.not_any_},
            }
        )
        return self.flow_runs.get(flow_name, [])[offset : offset + limit]


def _prefect_client(
    monkeypatch: pytest.MonkeyPatch, existing: set[str] | None = None
) -> _FakePrefectClient:
    client = _FakePrefectClient(existing)
    monkeypatch.setattr(deploy, "get_client", lambda sync_client: client)
    return client


def _emitted_events(monkeypatch: pytest.MonkeyPatch) -> list[dict]:
    events: list[dict] = []
    monkeypatch.setattr(flows, "emit_event", lambda **event: events.append(event))
    return events


def _unfinished_run() -> SimpleNamespace:
    return SimpleNamespace(id=uuid4(), name="acrid-auk", flow_id=uuid4())


def _watch_event(run: SimpleNamespace, flow_name: str) -> dict:
    return {
        "event": "manta.flow-run.watched",
        "resource": {
            "prefect.resource.id": f"prefect.flow-run.{run.id}",
            "prefect.resource.name": run.name,
        },
        "related": [
            {
                "prefect.resource.id": f"prefect.flow.{run.flow_id}",
                "prefect.resource.role": "flow",
                "prefect.resource.name": flow_name,
            }
        ],
    }


def _defaults(template: dict) -> dict:
    return {
        name: spec["default"]
        for name, spec in template["variables"]["properties"].items()
        if "default" in spec
    }


def test_the_job_template_says_what_a_block_container_is() -> None:
    # When
    defaults = _defaults(deploy.docker_job_template())

    # Then: on the stack's network, removed when done...
    assert defaults["networks"] == ["manta-test_default"]
    assert defaults["auto_remove"] is True
    # ...images are built locally and never pushed, so a `latest` tag must not
    # send the worker to a registry...
    assert defaults["image_pull_policy"] == "Never"
    # ...and the pool names no image at all: which one a step runs in is a
    # property of the block's environment, supplied per run.
    assert "image" not in defaults


def test_a_block_container_is_told_how_to_report_back_and_where_records_live() -> None:
    # When
    env = _defaults(deploy.docker_job_template())["env"]

    # Then: the flow run reports its own state (no worker can do it for it)...
    assert env["PREFECT_API_URL"] == "http://prefect-server:4200/api"
    assert env["PREFECT_API_AUTH_STRING"] == "user:secret", "the API requires a login"
    # ...ships the modelling framework's own logging, which Prefect would
    # otherwise ignore (it captures only its own loggers and what is printed)...
    assert env["PREFECT_LOGGING_EXTRA_LOGGERS"] == "playbook_library"
    # ...knows how long the block may run, as its own flow reads the timeout there...
    assert env["MANTA_BLOCK_TIMEOUT_SECONDS"] == "600"
    # ...and reaches the object store by service name, not the published host port.
    assert env["AWS_ENDPOINT_URL"] == "http://seaweedfs:8333"
    assert env["AWS_ACCESS_KEY_ID"] == "key"
    assert env["AWS_SECRET_ACCESS_KEY"] == "secret"


def test_a_block_container_is_told_nothing_else() -> None:
    # A container that runs third-party modelling code gets no route to the app
    # database, the identity provider, or anything else this stack holds.
    assert set(_defaults(deploy.docker_job_template())["env"]) == {
        "PREFECT_API_URL",
        "PREFECT_API_AUTH_STRING",
        "PREFECT_LOGGING_EXTRA_LOGGERS",
        "MANTA_BLOCK_TIMEOUT_SECONDS",
        "AWS_ACCESS_KEY_ID",
        "AWS_SECRET_ACCESS_KEY",
        "AWS_ENDPOINT_URL",
    }


def test_a_block_container_has_no_limits_when_both_are_zero() -> None:
    # When
    template = deploy.docker_job_template()
    defaults = _defaults(template)

    # Then: Docker is given no memory, swap or CPU limit, and the block no thread count
    assert defaults.get("mem_limit") is None, "zero must not reach Docker as a memory limit"
    assert defaults.get("memswap_limit") is None, "zero must not reach Docker as a swap limit"
    assert defaults.get("container_create_kwargs") is None, "zero must not become a CPU limit"
    assert "OMP_NUM_THREADS" not in defaults["env"], "no CPU limit, so no thread count"


def test_a_block_container_is_held_to_the_memory_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given
    monkeypatch.setenv("MANTA_BLOCK_MEMORY_LIMIT_MB", "12288")

    # When
    defaults = _defaults(deploy.docker_job_template())

    # Then: in MiB, as Docker spells them, and with no swap on top
    assert defaults["mem_limit"] == "12288m"
    assert defaults["memswap_limit"] == "12288m", "swap limit above the memory limit allows swap"
    assert defaults.get("container_create_kwargs") is None, "a memory limit sets no CPU limit"


@pytest.mark.parametrize(
    ("cpu_limit", "nano_cpus", "threads"),
    [("4", 4_000_000_000, "4"), ("2.5", 2_500_000_000, "2"), ("0.5", 500_000_000, "1")],
    ids=["whole", "fraction", "below-one"],
)
def test_a_block_container_is_held_to_the_cpu_limit_and_told_how_many_threads_fit(
    monkeypatch: pytest.MonkeyPatch, cpu_limit: str, nano_cpus: int, threads: str
) -> None:
    # Given
    monkeypatch.setenv("MANTA_BLOCK_CPU_LIMIT", cpu_limit)

    # When
    defaults = _defaults(deploy.docker_job_template())

    # Then: Docker gets the limit as it is, the block the whole CPUs of it, at least one
    assert defaults["container_create_kwargs"] == {"nano_cpus": nano_cpus}
    assert defaults["env"]["OMP_NUM_THREADS"] == threads
    assert defaults.get("mem_limit") is None, "a CPU limit sets no memory limit"


def test_the_block_limits_default_to_none(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given
    monkeypatch.delenv("MANTA_BLOCK_MEMORY_LIMIT_MB", raising=False)
    monkeypatch.delenv("MANTA_BLOCK_CPU_LIMIT", raising=False)

    # When / Then
    assert config.block_memory_limit_mb() == 0
    assert config.block_cpu_limit() == 0
    assert config.job_limits() == {}


@pytest.mark.parametrize(
    "setting", ["MANTA_BLOCK_MEMORY_LIMIT_MB", "MANTA_BLOCK_CPU_LIMIT"], ids=["memory", "cpu"]
)
def test_a_block_limit_below_zero_stops_the_deploy(
    monkeypatch: pytest.MonkeyPatch, setting: str
) -> None:
    # Given: a limit Docker would refuse for every block, once a run had started
    monkeypatch.setenv(setting, "-1")
    client = _prefect_client(monkeypatch)
    monkeypatch.setattr(deploy, "deploy", lambda flow, name, pool: "deployment-id")

    # When / Then: the provisioner fails, naming the setting, before touching a pool
    with pytest.raises(config.InvalidBlockLimitError) as exc_info:
        deploy.main()
    assert setting in str(exc_info.value)
    assert client.created == {}
    assert client.updated == {}


def test_the_playbooks_pool_name_has_dropped_orchestrator_language(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # The pool running run-playbook is named for what it runs, not for an
    # "orchestrator" concept that exists nowhere else in this codebase.
    monkeypatch.delenv("MANTA_PLAYBOOKS_POOL", raising=False)
    assert config.playbooks_pool() == "manta-playbooks"


def test_the_limit_on_playbook_runs_comes_from_the_environment(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    monkeypatch.setenv("MANTA_MAX_CONCURRENT_PLAYBOOK_RUNS", "3")

    # When / Then
    assert config.max_concurrent_playbook_runs() == 3


def test_the_limit_on_playbook_runs_has_a_default(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given
    monkeypatch.delenv("MANTA_MAX_CONCURRENT_PLAYBOOK_RUNS", raising=False)

    # When / Then
    assert config.max_concurrent_playbook_runs() == 20


def test_a_new_playbooks_pool_is_created_with_the_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given
    client = _prefect_client(monkeypatch)

    # When
    deploy.ensure_process_pool("manta-playbooks", concurrency_limit=3)

    # Then
    pool = client.created["manta-playbooks"]
    assert pool.type == "process"
    assert pool.concurrency_limit == 3
    assert client.updated == {}


def test_an_existing_playbooks_pool_gets_the_limit_on_every_deploy(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given: the pool is there from an earlier deploy, whatever limit it had then.
    client = _prefect_client(monkeypatch, existing={"manta-playbooks"})

    # When
    deploy.ensure_process_pool("manta-playbooks", concurrency_limit=3)

    # Then: the limit is brought up to date, and nothing else about the pool is touched.
    assert client.created == {}
    assert client.updated == {"manta-playbooks": {"concurrency_limit": 3}}


def test_only_the_playbooks_pool_is_limited(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given
    monkeypatch.setenv("MANTA_BLOCKS_POOL", "manta-blocks")
    monkeypatch.setenv("MANTA_PLAYBOOKS_POOL", "manta-playbooks")
    monkeypatch.setenv("MANTA_MAX_CONCURRENT_PLAYBOOK_RUNS", "3")
    client = _prefect_client(monkeypatch)
    monkeypatch.setattr(deploy, "deploy", lambda flow, name, pool, **_: "deployment-id")

    # When
    deploy.main()

    # Then: a block only ever runs as a step of a playbook run, which holds the slot.
    assert client.created["manta-playbooks"].concurrency_limit == 3
    assert client.created["manta-blocks"].concurrency_limit is None


def test_an_existing_blocks_pool_stays_unlimited(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given
    client = _prefect_client(monkeypatch, existing={"manta-blocks"})

    # When
    deploy.ensure_docker_pool("manta-blocks", deploy.docker_job_template())

    # Then
    assert "concurrency_limit" not in client.updated["manta-blocks"]


def test_the_timeouts_come_from_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given
    monkeypatch.setenv("MANTA_BLOCK_TIMEOUT_SECONDS", "7")
    monkeypatch.setenv("MANTA_PLAYBOOK_TIMEOUT_SECONDS", "11")

    # When / Then
    assert config.block_timeout_seconds() == 7
    assert config.playbook_timeout_seconds() == 11


def test_the_timeouts_have_defaults(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given
    monkeypatch.delenv("MANTA_BLOCK_TIMEOUT_SECONDS", raising=False)
    monkeypatch.delenv("MANTA_PLAYBOOK_TIMEOUT_SECONDS", raising=False)

    # When / Then: an hour for a block, three for the playbook around it
    assert config.block_timeout_seconds() == 3600
    assert config.playbook_timeout_seconds() == 10800


@pytest.mark.parametrize("playbook_timeout", ["600", "599"], ids=["equal", "smaller"])
def test_a_playbook_timeout_that_is_not_larger_than_the_block_timeout_stops_the_deploy(
    monkeypatch: pytest.MonkeyPatch, playbook_timeout: str
) -> None:
    # Given: a block could never reach its own timeout, as the playbook's passes first
    monkeypatch.setenv("MANTA_BLOCK_TIMEOUT_SECONDS", "600")
    monkeypatch.setenv("MANTA_PLAYBOOK_TIMEOUT_SECONDS", playbook_timeout)
    client = _prefect_client(monkeypatch)
    monkeypatch.setattr(deploy, "deploy", lambda flow, name, pool, **_: "deployment-id")

    # When / Then: the provisioner fails, naming both settings, before touching a pool
    with pytest.raises(config.InvalidTimeoutsError) as exc_info:
        deploy.main()
    assert "MANTA_PLAYBOOK_TIMEOUT_SECONDS" in str(exc_info.value)
    assert "MANTA_BLOCK_TIMEOUT_SECONDS" in str(exc_info.value)
    assert client.created == {}
    assert client.updated == {}


def test_the_heartbeat_settings_come_from_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given
    monkeypatch.setenv("MANTA_PLAYBOOK_HEARTBEAT_SECONDS", "40")
    monkeypatch.setenv("MANTA_PLAYBOOK_HEARTBEAT_TIMEOUT_SECONDS", "400")

    # When / Then
    assert config.playbook_heartbeat_seconds() == 40
    assert config.playbook_heartbeat_timeout_seconds() == 400


def test_the_heartbeat_settings_have_defaults(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given
    monkeypatch.delenv("MANTA_PLAYBOOK_HEARTBEAT_SECONDS", raising=False)
    monkeypatch.delenv("MANTA_PLAYBOOK_HEARTBEAT_TIMEOUT_SECONDS", raising=False)

    # When / Then: a heartbeat every half minute, and five minutes of silence end a run
    assert config.playbook_heartbeat_seconds() == 30
    assert config.playbook_heartbeat_timeout_seconds() == 300


def test_a_heartbeat_interval_prefect_does_not_accept_stops_the_deploy(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    monkeypatch.setenv("MANTA_PLAYBOOK_HEARTBEAT_SECONDS", "29")
    client = _prefect_client(monkeypatch)
    monkeypatch.setattr(deploy, "deploy", lambda flow, name, pool, **_: "deployment-id")

    # When / Then: the provisioner fails, naming the setting, before touching anything
    with pytest.raises(config.InvalidHeartbeatError) as exc_info:
        deploy.main()
    assert "MANTA_PLAYBOOK_HEARTBEAT_SECONDS (29)" in str(exc_info.value)
    assert client.created == {}
    assert client.automations == []


@pytest.mark.parametrize(
    ("timeout", "accepted"), [("90", True), ("89", False)], ids=["three-intervals", "fewer"]
)
def test_a_heartbeat_timeout_has_to_span_three_heartbeat_intervals(
    monkeypatch: pytest.MonkeyPatch, timeout: str, accepted: bool
) -> None:
    # Given
    monkeypatch.setenv("MANTA_PLAYBOOK_HEARTBEAT_SECONDS", "30")
    monkeypatch.setenv("MANTA_PLAYBOOK_HEARTBEAT_TIMEOUT_SECONDS", timeout)

    # When / Then: a single late heartbeat must not end a run that is alive
    if accepted:
        config.check_heartbeat()
        return
    with pytest.raises(config.InvalidHeartbeatError) as exc_info:
        config.check_heartbeat()
    assert "MANTA_PLAYBOOK_HEARTBEAT_TIMEOUT_SECONDS (89)" in str(exc_info.value)
    assert "MANTA_PLAYBOOK_HEARTBEAT_SECONDS (30)" in str(exc_info.value)


@pytest.mark.parametrize(
    ("poll", "accepted"),
    [("1", True), ("30", True), ("30.5", False), ("0", False)],
    ids=["shorter", "the-interval", "longer", "zero"],
)
def test_a_block_poll_interval_has_to_fit_in_one_heartbeat_interval(
    monkeypatch: pytest.MonkeyPatch, poll: str, accepted: bool
) -> None:
    # Given
    monkeypatch.setenv("MANTA_PLAYBOOK_HEARTBEAT_SECONDS", "30")
    monkeypatch.setenv("MANTA_PLAYBOOK_HEARTBEAT_TIMEOUT_SECONDS", "300")
    monkeypatch.setenv("MANTA_BLOCK_POLL_SECONDS", poll)

    # When / Then: a run that polls less often than that cannot report its step in time
    if accepted:
        config.check_heartbeat()
        return
    with pytest.raises(config.InvalidHeartbeatError) as exc_info:
        config.check_heartbeat()
    assert f"MANTA_BLOCK_POLL_SECONDS ({poll})" in str(exc_info.value)
    assert "MANTA_PLAYBOOK_HEARTBEAT_SECONDS (30)" in str(exc_info.value)


def test_a_playbook_run_that_stays_silent_for_the_heartbeat_timeout_is_ended_as_crashed() -> None:
    # When
    automation = deploy.silent_run_automation(timeout_seconds=300)

    # Then: the automation acts on events that do not arrive, once the timeout has passed
    assert automation.name == "crash-silent-playbook-runs"
    assert automation.trigger.posture.value == "Proactive"
    assert automation.trigger.within == timedelta(seconds=300)
    assert automation.trigger.threshold == 1
    [action] = automation.actions
    assert action.state == StateType.CRASHED
    assert "300 seconds of silence" in action.message
    assert action.force is False, "Prefect has to refuse the change for a run that already ended"


def test_a_step_that_no_playbook_run_has_waited_for_in_the_heartbeat_timeout_is_cancelled() -> None:
    # When
    automation = deploy.unawaited_step_automation(timeout_seconds=300)

    # Then
    assert automation.name == "cancel-unawaited-playbook-steps"
    assert automation.trigger.posture.value == "Proactive"
    assert automation.trigger.within == timedelta(seconds=300)
    assert automation.trigger.threshold == 1
    [action] = automation.actions
    assert action.state == StateType.CANCELLING, (
        "cancelling is what makes Prefect stop the step's container"
    )
    assert "after 300 seconds" in action.message
    assert action.force is False, "Prefect has to refuse the change for a step that already ended"


def test_a_playbook_run_that_stays_cancelling_for_the_timeout_is_ended_as_cancelled() -> None:
    # When
    automation = deploy.unfinished_cancellation_automation(timeout_seconds=60)

    # Then: the wait starts at the cancellation, and any ending stops it
    assert automation.name == "finish-playbook-run-cancellations"
    assert automation.trigger.posture.value == "Proactive"
    assert automation.trigger.after == {"prefect.flow-run.Cancelling"}
    assert automation.trigger.expect == deploy.ENDED_EVENTS
    assert automation.trigger.within == timedelta(seconds=60)
    [action] = automation.actions
    assert action.state == StateType.CANCELLED
    assert "after 60 seconds" in action.message
    assert action.force is False, "Prefect has to refuse the change for a run that already ended"


@pytest.mark.parametrize(
    ("automation", "flow_name"),
    [
        (deploy.silent_run_automation, "run-playbook"),
        (deploy.unawaited_step_automation, "run-block"),
        (deploy.unfinished_cancellation_automation, "run-playbook"),
    ],
    ids=["playbook-runs", "steps", "cancellations"],
)
def test_each_automation_waits_for_every_flow_run_of_its_own_flow_and_for_no_other(
    automation, flow_name: str
) -> None:
    # When
    trigger = automation(timeout_seconds=300).trigger

    # Then
    assert trigger.for_each == {"prefect.resource.id"}
    assert trigger.match.model_dump() == {"prefect.resource.id": "prefect.flow-run.*"}
    assert trigger.match_related.model_dump() == {
        "prefect.resource.role": "flow",
        "prefect.resource.name": flow_name,
    }, "the two automations share events, and neither may act on the other's flow runs"


def test_a_playbook_run_is_watched_from_the_moment_a_worker_claims_it() -> None:
    # When
    trigger = deploy.silent_run_automation(timeout_seconds=300).trigger

    # Then: a claim, a heartbeat, or the provisioner asking for it starts the wait...
    assert trigger.after == {
        "prefect.flow-run.Pending",
        "prefect.flow-run.heartbeat",
        "manta.flow-run.watched",
    }
    # ...and neither the claim nor the run starting ends it: only a heartbeat does.
    assert "prefect.flow-run.heartbeat" in trigger.expect
    assert "prefect.flow-run.Pending" not in trigger.expect
    assert "prefect.flow-run.Running" not in trigger.expect, (
        "a run whose process dies before its first heartbeat must still be ended"
    )


def test_a_queued_playbook_run_is_never_watched() -> None:
    # When
    trigger = deploy.silent_run_automation(timeout_seconds=300).trigger

    # Then: queueing a run starts no wait, and a run that goes back to the queue ends one
    assert "prefect.flow-run.Scheduled" not in trigger.after, (
        "a queued run has no process that could be gone, however long it waits"
    )
    assert "prefect.flow-run.Scheduled" in trigger.expect


def test_a_step_is_watched_from_the_moment_a_playbook_run_waits_for_it() -> None:
    # When
    trigger = deploy.unawaited_step_automation(timeout_seconds=300).trigger

    # Then: the playbook run reporting the step, or the provisioner, starts the wait...
    assert trigger.after == {"manta.playbook-step.awaited", "manta.flow-run.watched"}
    # ...and only the playbook run reporting it again keeps the step from being cancelled.
    assert "manta.playbook-step.awaited" in trigger.expect
    for state_name in ("Scheduled", "Pending", "Running"):
        assert f"prefect.flow-run.{state_name}" not in trigger.expect, (
            "a step that is queued or running for a playbook run that is gone must be cancelled"
        )
    assert "prefect.flow-run.heartbeat" not in trigger.expect, (
        "a step is alive long after its playbook run is gone, so its own heartbeat says nothing"
    )


@pytest.mark.parametrize(
    "automation",
    [deploy.silent_run_automation, deploy.unawaited_step_automation],
    ids=["playbook-runs", "steps"],
)
@pytest.mark.parametrize("state_name", ["Completed", "Failed", "TimedOut", "Crashed", "Cancelled"])
def test_a_flow_run_that_has_ended_is_no_longer_waited_for(automation, state_name: str) -> None:
    # When
    trigger = automation(timeout_seconds=300).trigger

    # Then
    assert f"prefect.flow-run.{state_name}" in trigger.expect


def test_a_step_that_is_already_being_cancelled_is_not_cancelled_again() -> None:
    # When
    trigger = deploy.unawaited_step_automation(timeout_seconds=300).trigger

    # Then
    assert "prefect.flow-run.Cancelling" in trigger.expect


def test_an_automation_is_created_when_there_is_none(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given
    client = _prefect_client(monkeypatch)

    # When
    deploy.replace_automation(deploy.silent_run_automation(timeout_seconds=300))

    # Then
    [automation] = client.automations
    assert automation.name == "crash-silent-playbook-runs"
    assert automation.trigger.within == timedelta(seconds=300)
    assert client.deleted_automations == []


def test_every_earlier_copy_of_an_automation_is_removed_on_a_deploy(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given: two copies from earlier deploys, and an automation of another name
    client = _prefect_client(monkeypatch)
    earlier = [
        SimpleNamespace(id=uuid4(), name="crash-silent-playbook-runs"),
        SimpleNamespace(id=uuid4(), name="crash-silent-playbook-runs"),
    ]
    other = SimpleNamespace(id=uuid4(), name="cancel-unawaited-playbook-steps")
    client.automations = [*earlier, other]

    # When
    deploy.replace_automation(deploy.silent_run_automation(timeout_seconds=120))

    # Then: only the new one ends runs, by the new timeout
    assert client.deleted_automations == [copy.id for copy in earlier]
    remaining, new = client.automations
    assert remaining is other
    assert new.trigger.within == timedelta(seconds=120)


def test_the_provisioner_has_every_claimed_playbook_run_and_every_unfinished_step_watched(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    client = _prefect_client(monkeypatch)
    playbook_run, step = _unfinished_run(), _unfinished_run()
    client.flow_runs = {"run-playbook": [playbook_run], "run-block": [step]}
    events = _emitted_events(monkeypatch)

    # When
    deploy.watch_unfinished_runs()

    # Then: one event for each, shaped so that its own automation takes it as that run's
    assert events == [_watch_event(playbook_run, "run-playbook"), _watch_event(step, "run-block")]


def test_a_queued_playbook_run_is_not_announced_and_a_queued_step_is(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    client = _prefect_client(monkeypatch)
    _emitted_events(monkeypatch)

    # When
    deploy.watch_unfinished_runs()

    # Then: a queued step would start later, with nothing waiting for its result
    ended = {"COMPLETED", "FAILED", "CRASHED", "CANCELLED"}
    assert client.flow_run_queries == [
        {"flow": "run-playbook", "left_out": ended | {"SCHEDULED"}},
        {"flow": "run-block", "left_out": ended},
    ]


def test_unfinished_flow_runs_are_read_page_by_page(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given: more unfinished runs than Prefect returns at a time
    monkeypatch.setattr(deploy, "PAGE_SIZE", 2)
    client = _prefect_client(monkeypatch)
    client.flow_runs = {"run-block": [_unfinished_run() for _ in range(5)]}

    # When
    runs = deploy.unfinished_flow_runs("run-block", queued=True)

    # Then
    assert runs == client.flow_runs["run-block"]
    assert len(client.flow_run_queries) == 3


def test_a_deploy_registers_every_automation_before_it_has_any_flow_run_watched(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given: a playbook run that was claimed before this deploy
    monkeypatch.setenv("MANTA_PLAYBOOK_HEARTBEAT_TIMEOUT_SECONDS", "120")
    client = _prefect_client(monkeypatch)
    client.flow_runs = {"run-playbook": [_unfinished_run()]}
    monkeypatch.setattr(deploy, "deploy", lambda flow, name, pool, **_: "deployment-id")
    automations_at_each_event: list[int] = []
    monkeypatch.setattr(
        flows,
        "emit_event",
        lambda **event: automations_at_each_event.append(len(client.automations)),
    )

    # When
    deploy.main()

    # Then: two act by the heartbeat timeout and one by the cancellation timeout...
    assert {automation.name: automation.trigger.within for automation in client.automations} == {
        "crash-silent-playbook-runs": timedelta(seconds=120),
        "cancel-unawaited-playbook-steps": timedelta(seconds=120),
        "finish-playbook-run-cancellations": timedelta(seconds=60),
    }
    # ...and all exist by the time a run is announced to them, or they never see it.
    assert automations_at_each_event == [3]


@pytest.mark.parametrize(
    ("tag", "pinned"),
    [
        ("block-prefect-runtime:pypsa", "sha256:built"),
        ("ghcr.io/manta/block:abc", "ghcr.io/manta/block@sha256:pinned"),
        ("ghcr.io/manta/retagged:abc", "sha256:retagged"),
    ],
    ids=["built-here", "pulled", "retagged"],
)
def test_an_image_is_pinned_to_its_registry_digest_else_its_local_id(tag: str, pinned: str) -> None:
    assert deploy.pinned_image(tag) == pinned


def test_the_playbook_worker_gets_every_environment_image_pinned(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    monkeypatch.setenv(
        "MANTA_ENV_IMAGES", "pypsa=block-prefect-runtime:pypsa,other=ghcr.io/manta/block:abc"
    )
    _prefect_client(monkeypatch)
    deployed: dict[str, dict | None] = {}
    monkeypatch.setattr(
        deploy,
        "deploy",
        lambda flow, name, pool, job_variables=None: deployed.update({name: job_variables}),
    )

    # When
    deploy.main()

    # Then: in the format MANTA_ENV_IMAGES takes, which `exec_image` reads in that worker
    assert deployed == {
        "run-block": None,
        "run-playbook": {
            "env": {
                "MANTA_ENV_IMAGES": ("pypsa=sha256:built,other=ghcr.io/manta/block@sha256:pinned")
            }
        },
    }


def test_an_image_the_docker_daemon_does_not_have_stops_the_deploy(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    monkeypatch.setenv("MANTA_ENV_IMAGES", "pypsa=block-prefect-runtime:missing")
    client = _prefect_client(monkeypatch)

    # When / Then: before a pool is touched
    with pytest.raises(ImageNotFound, match="block-prefect-runtime:missing"):
        deploy.main()
    assert client.created == {}
    assert client.updated == {}


def test_a_deployment_is_given_its_job_variables() -> None:
    # Given
    created: dict = {}

    def to_deployment(**options):
        created.update(options)
        return SimpleNamespace(apply=lambda: "deployment-id")

    variables = {"env": {"MANTA_ENV_IMAGES": "pypsa=sha256:built"}}

    # When
    deploy.deploy(SimpleNamespace(to_deployment=to_deployment), "run-playbook", "pool", variables)

    # Then
    assert created["job_variables"] == variables
