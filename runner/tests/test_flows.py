# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The transport between the orchestrator and a block's own container.

`run-block` is what executes inside that container, and `PrefectBlockRunner` is
what dispatches at it. Both are exercised without Prefect infrastructure: the
flow through its undecorated function, the runner with `run_deployment` stubbed.
"""

import json
import logging
import os
import re
import subprocess
import sys
from collections import defaultdict
from pathlib import Path
from types import SimpleNamespace
from typing import Literal
from unittest.mock import MagicMock
from uuid import UUID, uuid4

import pytest
from datarecord import Revision
from playbook.blocks import Catalogue, RevisionRef
from playbook.blocks.core import Block, BlockDims, ConfigSchema
from playbook.blocks.registry import BlockDescription, BlockSpec, register
from playbook.blocks.tests.fakes import commit_root, commit_step, steps
from playbook.playbooks import BlockStepDoc, PlaybookDoc
from prefect.client.schemas.sorting import ArtifactSort
from prefect.settings import (
    PREFECT_LOGGING_EXTRA_LOGGERS,
    PREFECT_LOGGING_LEVEL,
    temporary_settings,
)
from pydantic import BaseModel, Field

from runner import flows
from runner.config import UnknownEnvironmentError
from runner.flows import (
    BLOCK_DEPLOYMENT,
    BlockRunFailedError,
    BlockTimedOutError,
    PrefectBlockRunner,
    StaleCatalogueError,
    block_cache_key,
    catalogue_parameter,
    parse_catalogue_parameter,
    run_playbook,
    settings_schema_digest,
)

STORE = "s3://bucket/store"
REVISION_ID = "00000000-0000-0000-0000-000000000000"
OUTPUT_ID = "00000000-0000-0000-0000-000000000002"


class _FakeConfig(ConfigSchema):
    label: str = ""


@register("runtime_fake")
class _RuntimeFake(Block[_FakeConfig]):
    """Records what it was given, so the transport can be checked end to end."""

    ENV = "default"
    CONFIG = _FakeConfig
    DIMS = BlockDims()

    def run(self, base: Revision) -> Revision:
        return commit_step(base, f"{self.config.label}|")


_LOCATOR = f"{_RuntimeFake.__module__}:{_RuntimeFake.__qualname__}"
FAKE_SCHEMA = settings_schema_digest(_FakeConfig.model_json_schema())
"""The digest of `_RuntimeFake`'s settings, as the catalogue it is resolved against
describes them."""
EMPTY_SCHEMA = settings_schema_digest({})
"""The digest of the empty settings schema `_spec` describes a block with by default."""


def _spec(
    name: str = "runtime_fake", env: str = "default", config_schema: dict | None = None
) -> BlockSpec:
    return BlockSpec(
        BlockDescription(
            name=name, env=env, module="tests:_RuntimeFake", config_schema=config_schema or {}
        )
    )


@pytest.fixture(autouse=True)
def _env_images(monkeypatch: pytest.MonkeyPatch) -> None:
    """One image per block environment, as an installation configures them."""
    monkeypatch.setenv(
        "MANTA_ENV_IMAGES",
        "default=block-prefect-runtime:default,pypsa=block-prefect-runtime:pypsa",
    )


@pytest.fixture
def root(tmp_path: Path) -> dict:
    """The revision a block flow runs on, as it arrives across a process boundary."""
    return commit_root(str(tmp_path / "store")).to_dict()


@pytest.fixture(autouse=True)
def published(monkeypatch: pytest.MonkeyPatch) -> MagicMock:
    """The Prefect artifact API, which `run-block` publishes its output revision to."""
    create = MagicMock()
    monkeypatch.setattr(flows, "create_table_artifact", create)
    return create


_PUBLISHED_OUTPUTS: dict = {}
"""The output revision each completed fake step published, by its flow run id."""

_POLLS: dict = {}
"""What a fake step's flow run looks like each time it is asked for, in order, by its
flow run id. An exception stands for the wait being cut short at that point."""

_STATE_CHANGES: list = []
"""Each state the runner asked Prefect to move a flow run to, with the flow run's id."""

_EVENTS: list[dict] = []
"""Each event the runner sent to Prefect."""

_CACHED_OUTPUTS: defaultdict[str, list[tuple[UUID, dict]]] = defaultdict(list)
"""The output revisions cached under each cache artifact key, oldest first, each with
the id of the flow run that computed it."""

_CREATED_ARTIFACTS: list = []
"""Each artifact the runner created, as its key, flow run id and one row."""

_CREATED_RUNS: list[dict] = []
"""Each task run and flow run the runner created itself, rather than by dispatch."""

_BLOCK_DEPLOYMENT_ID = uuid4()
_PLAYBOOK_RUN_ID = uuid4()
_PARENT_TASK_RUN_ID = uuid4()


class _FakePrefectClient:
    """Serves the flow runs and output artifacts of the steps the tests made up."""

    def __enter__(self):
        return self

    def __exit__(self, *exc_info) -> None:
        return None

    def read_flow_run(self, flow_run_id):
        polled = _POLLS[flow_run_id].pop(0)
        if isinstance(polled, BaseException):
            raise polled
        return polled

    def set_flow_run_state(self, flow_run_id, state) -> None:
        _STATE_CHANGES.append((flow_run_id, state))

    def read_artifacts(self, artifact_filter, sort=None, limit=None):
        [key] = artifact_filter.key.any_
        if key.startswith(flows.CACHE_ARTIFACT_PREFIX):
            outputs = _CACHED_OUTPUTS[key]
            if sort == ArtifactSort.CREATED_DESC:
                outputs = outputs[::-1]
        else:
            assert key == flows.OUTPUT_ARTIFACT_KEY
            [flow_run_id] = artifact_filter.flow_run_id.any_
            published = _PUBLISHED_OUTPUTS.get(flow_run_id)
            outputs = [] if published is None else [(flow_run_id, published)]
        return [
            SimpleNamespace(id=uuid4(), flow_run_id=run_id, data=json.dumps([output]))
            for run_id, output in outputs[:limit]
        ]

    def create_artifact(self, artifact) -> None:
        [row] = json.loads(artifact.data)
        _CREATED_ARTIFACTS.append((artifact.key, artifact.flow_run_id, row))
        if artifact.key.startswith(flows.CACHE_ARTIFACT_PREFIX):
            _CACHED_OUTPUTS[artifact.key].append((artifact.flow_run_id, row))

    def read_deployment_by_name(self, name: str):
        assert name == BLOCK_DEPLOYMENT
        return SimpleNamespace(id=_BLOCK_DEPLOYMENT_ID)

    def create_task_run(self, **task_run):
        _CREATED_RUNS.append({"task_run": task_run})
        return SimpleNamespace(id=_PARENT_TASK_RUN_ID)

    def create_flow_run_from_deployment(self, deployment_id, **flow_run):
        _CREATED_RUNS.append({"flow_run": {"deployment_id": deployment_id, **flow_run}})
        return SimpleNamespace(id=uuid4())


@pytest.fixture(autouse=True)
def _prefect_client(monkeypatch: pytest.MonkeyPatch) -> None:
    _PUBLISHED_OUTPUTS.clear()
    _POLLS.clear()
    _STATE_CHANGES.clear()
    _EVENTS.clear()
    _CACHED_OUTPUTS.clear()
    _CREATED_ARTIFACTS.clear()
    _CREATED_RUNS.clear()
    monkeypatch.setattr(flows, "get_client", lambda sync_client: _FakePrefectClient())
    monkeypatch.setattr(flows, "emit_event", lambda **event: _EVENTS.append(event))
    # A step that is not final yet is asked for again without the real pause.
    monkeypatch.setattr(flows, "BLOCK_POLL_SECONDS", 0)


_BLOCK_FLOW_ID = uuid4()


def _flow_run(state_type: str, name: str | None = None, flow_run_id=None):
    """A step's flow run in the given Prefect state, as far as the runner looks at it."""
    state = SimpleNamespace(
        type=SimpleNamespace(value=state_type),
        name=name or state_type.title(),
        is_final=lambda: state_type in {"COMPLETED", "FAILED", "CRASHED", "CANCELLED"},
        is_completed=lambda: state_type == "COMPLETED",
    )
    return SimpleNamespace(
        id=flow_run_id or uuid4(), state=state, name="acrid-auk", flow_id=_BLOCK_FLOW_ID
    )


def _completed(output: dict | None):
    """A step's flow run that completed, having published `output` (None: nothing)."""
    flow_run = _flow_run("COMPLETED")
    if output is not None:
        _PUBLISHED_OUTPUTS[flow_run.id] = output
    return flow_run


@pytest.mark.parametrize(
    ("config", "selection", "label"),
    [
        ({"label": "tidy"}, {}, "tidy|"),
        ({}, {}, "|"),
        ({}, {"period": 2050}, "|[no period]"),
    ],
    ids=["set", "default", "selected"],
)
def test_the_block_flow_runs_the_named_block_with_its_config(
    root: dict, config: dict, selection: dict, label: str
) -> None:
    # When: the flow's own body, as it runs inside the block's container
    result = flows.run_block.fn(
        block="runtime_fake",
        locator=_LOCATOR,
        step_name="cluster",
        config=config,
        revision={**root, "selection": selection},
        settings_schema=FAKE_SCHEMA,
    )

    # Then: the revision, its selection and the settings all arrived, and the
    # result comes back as plain data, a new revision in the input's own store.
    output = RevisionRef.from_dict(result)
    assert output.store == root["store"]
    assert steps(output) == [label]


def test_the_block_flow_publishes_its_output_revision_as_an_artifact(
    published: MagicMock, root: dict
) -> None:
    # When
    result = flows.run_block.fn(
        block="runtime_fake",
        locator=_LOCATOR,
        step_name="cluster",
        config={},
        revision=root,
        settings_schema=FAKE_SCHEMA,
    )

    # Then
    published.assert_called_once_with(table=[result], key=flows.OUTPUT_ARTIFACT_KEY)


def test_the_block_flow_runs_the_block_at_its_locator_without_a_block_library_loaded(
    root: dict,
) -> None:
    # A freshly started job container has imported no block library, so nothing has
    # registered the block's name there; the locator from the dispatching process's
    # catalogue is all it imports.
    result = flows.run_block.fn(
        block="registered_nowhere",
        locator=_LOCATOR,
        step_name="cluster",
        config={"label": "tidy"},
        revision=root,
        settings_schema=FAKE_SCHEMA,
    )

    assert steps(RevisionRef.from_dict(result)) == ["tidy|"]


def test_the_block_flow_refuses_a_block_whose_settings_differ_from_its_catalogue(
    published: MagicMock, root: dict
) -> None:
    # When: the step was resolved against a catalogue older than this image
    with pytest.raises(StaleCatalogueError, match="'runtime_fake' differ from this image's"):
        flows.run_block.fn(
            block="runtime_fake",
            locator=_LOCATOR,
            step_name="cluster",
            config={},
            revision=root,
            settings_schema=EMPTY_SCHEMA,
        )

    # Then
    published.assert_not_called()


def test_the_block_flow_gives_block_loggers_the_level_prefect_logs_at_unless_set(
    root: dict,
) -> None:
    unset, own = logging.getLogger(f"block-{uuid4()}"), logging.getLogger(f"block-{uuid4()}")
    own.setLevel(logging.ERROR)
    extra = f"{unset.name},{own.name}"

    with temporary_settings({PREFECT_LOGGING_LEVEL: "DEBUG", PREFECT_LOGGING_EXTRA_LOGGERS: extra}):
        flows.run_block.fn(
            block="runtime_fake",
            locator=_LOCATOR,
            step_name="cluster",
            config={},
            revision=root,
            settings_schema=FAKE_SCHEMA,
        )

    assert (unset.level, own.level) == (logging.DEBUG, logging.ERROR)


def test_a_step_is_dispatched_at_the_block_deployment_fully_spelled_out(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    dispatch = MagicMock(return_value=_completed({"store": STORE, "id": OUTPUT_ID}))
    monkeypatch.setattr(flows, "run_deployment", dispatch)

    # When
    result = PrefectBlockRunner().run_block(
        _spec(),
        step_path=("plan", "cluster"),
        config={"label": "tidy"},
        revision=RevisionRef(store=STORE, id=REVISION_ID),
    )

    # Then: one deployment for every block, with the block named as a parameter,
    # and everything crossing as plain data.
    assert dispatch.call_args.kwargs["name"] == BLOCK_DEPLOYMENT
    assert dispatch.call_args.kwargs["job_variables"] == {"image": "block-prefect-runtime:default"}
    assert dispatch.call_args.kwargs["parameters"] == {
        "block": "runtime_fake",
        "locator": "tests:_RuntimeFake",
        "step_name": "plan/cluster",
        "config": {"label": "tidy"},
        "revision": {"store": STORE, "id": REVISION_ID},
        "settings_schema": EMPTY_SCHEMA,
    }
    assert result == RevisionRef(store=STORE, id=OUTPUT_ID)


def test_a_step_that_did_not_complete_fails_the_playbook(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given a step whose flow run ended badly
    crashed = _flow_run("CRASHED", flow_run_id="flow-run-id")
    monkeypatch.setattr(flows, "run_deployment", MagicMock(return_value=crashed))

    # When/Then: the error says which step, which block, and where to look
    with pytest.raises(BlockRunFailedError) as exc_info:
        PrefectBlockRunner().run_block(
            _spec(),
            step_path=("cluster",),
            config={},
            revision=RevisionRef(store=STORE, id=REVISION_ID),
        )
    message = str(exc_info.value)
    assert "cluster" in message
    assert "runtime_fake" in message
    assert "CRASHED" in message
    assert "flow-run-id" in message
    assert _CREATED_ARTIFACTS == [], "a step that failed records no cached output"


def test_a_step_is_dispatched_without_waiting_and_then_waited_for(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given a step that is queued when dispatched, and takes two more looks to finish
    scheduled = _flow_run("SCHEDULED")
    finished = _flow_run("COMPLETED", flow_run_id=scheduled.id)
    _PUBLISHED_OUTPUTS[scheduled.id] = {"store": STORE, "id": OUTPUT_ID}
    _POLLS[scheduled.id] = [_flow_run("RUNNING", flow_run_id=scheduled.id), finished]
    dispatch = MagicMock(return_value=scheduled)
    monkeypatch.setattr(flows, "run_deployment", dispatch)

    # When
    result = PrefectBlockRunner().run_block(
        _spec(),
        step_path=("cluster",),
        config={},
        revision=RevisionRef(store=STORE, id=REVISION_ID),
    )

    # Then: the dispatch only created the flow run, so the waiting is the runner's
    # own, and nothing was cancelled on the way.
    assert dispatch.call_args.kwargs["timeout"] == 0
    assert result == RevisionRef(store=STORE, id=OUTPUT_ID)
    assert _POLLS[scheduled.id] == []
    assert _STATE_CHANGES == []


def _run_a_step_that_takes(monkeypatch: pytest.MonkeyPatch, looks: int, seconds_per_look: int):
    """Dispatch a step that is still running at each of `looks` looks and finished at
    the next, with the clock moving on by `seconds_per_look` at each. Returns the step."""
    running = _flow_run("RUNNING")
    _PUBLISHED_OUTPUTS[running.id] = {"store": STORE, "id": OUTPUT_ID}
    _POLLS[running.id] = [
        *(_flow_run("RUNNING", flow_run_id=running.id) for _ in range(looks)),
        _flow_run("COMPLETED", flow_run_id=running.id),
    ]
    clock = iter(range(0, 10_000, seconds_per_look))
    fake_time = SimpleNamespace(monotonic=lambda: next(clock), sleep=lambda seconds: None)
    monkeypatch.setattr(flows, "time", fake_time)
    monkeypatch.setattr(flows, "run_deployment", MagicMock(return_value=running))
    PrefectBlockRunner().run_block(
        _spec(),
        step_path=("cluster",),
        config={},
        revision=RevisionRef(store=STORE, id=REVISION_ID),
    )
    return running


def test_a_playbook_run_reports_the_step_it_waits_for_as_soon_as_it_has_dispatched_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # When
    step = _run_a_step_that_takes(monkeypatch, looks=0, seconds_per_look=5)

    # Then: shaped like Prefect's own events of that flow run, so one automation takes both
    assert [
        {
            "event": "manta.playbook-step.awaited",
            "resource": {
                "prefect.resource.id": f"prefect.flow-run.{step.id}",
                "prefect.resource.name": "acrid-auk",
            },
            "related": [
                {
                    "prefect.resource.id": f"prefect.flow.{_BLOCK_FLOW_ID}",
                    "prefect.resource.role": "flow",
                    "prefect.resource.name": "run-block",
                }
            ],
        }
    ] == _EVENTS


def test_a_playbook_run_reports_the_step_it_waits_for_at_the_heartbeat_interval(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    monkeypatch.setenv("MANTA_PLAYBOOK_HEARTBEAT_SECONDS", "30")

    # When the step takes a hundred seconds, looked at every ten
    _run_a_step_that_takes(monkeypatch, looks=10, seconds_per_look=10)

    # Then: once at the start and then every thirty seconds, not at every look
    assert len(_EVENTS) == 4, "once at the start, then once every thirty seconds"


def test_a_step_that_has_ended_is_not_reported_as_awaited(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given a step that was already final when the dispatch returned
    monkeypatch.setattr(
        flows,
        "run_deployment",
        MagicMock(return_value=_completed({"store": STORE, "id": OUTPUT_ID})),
    )

    # When
    PrefectBlockRunner().run_block(
        _spec(),
        step_path=("cluster",),
        config={},
        revision=RevisionRef(store=STORE, id=REVISION_ID),
    )

    # Then
    assert _EVENTS == [], "a report for an ended step would have Prefect wait for it again"


def test_a_step_that_timed_out_fails_the_playbook_as_a_timeout(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given a step whose flow run Prefect ended for exceeding its timeout
    timed_out = _flow_run("FAILED", name=flows.TIMED_OUT_STATE_NAME, flow_run_id="flow-run-id")
    monkeypatch.setattr(flows, "run_deployment", MagicMock(return_value=timed_out))

    # When/Then: a TimeoutError, which is what makes Prefect end the playbook run as
    # timed out too, and still the failure of a step that callers already expect
    with pytest.raises(BlockTimedOutError) as exc_info:
        PrefectBlockRunner().run_block(
            _spec(),
            step_path=("cluster",),
            config={},
            revision=RevisionRef(store=STORE, id=REVISION_ID),
        )
    assert isinstance(exc_info.value, TimeoutError)
    assert isinstance(exc_info.value, BlockRunFailedError)
    message = str(exc_info.value)
    assert "cluster" in message
    assert "runtime_fake" in message
    assert "block timeout" in message
    assert "flow-run-id" in message
    assert _CREATED_ARTIFACTS == [], "a step that failed records no cached output"


class _PlaybookRunEnding(BaseException):
    """Stands for what Prefect raises inside a flow whose own timeout has passed."""


def test_a_step_still_running_when_the_playbook_run_ends_is_cancelled(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given a running step, and a playbook run whose timeout passes while it waits
    running = _flow_run("RUNNING")
    _POLLS[running.id] = [_PlaybookRunEnding()]
    monkeypatch.setattr(flows, "run_deployment", MagicMock(return_value=running))

    # When/Then: the playbook run ends for its own reason...
    with pytest.raises(_PlaybookRunEnding):
        PrefectBlockRunner().run_block(
            _spec(),
            step_path=("cluster",),
            config={},
            revision=RevisionRef(store=STORE, id=REVISION_ID),
        )

    # ...and the step is not left running with nothing waiting for it.
    [(flow_run_id, state)] = _STATE_CHANGES
    assert flow_run_id == running.id
    assert state.is_cancelling()


def test_a_step_that_cannot_be_cancelled_does_not_hide_why_the_playbook_run_ended(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given a running step, a playbook run that ends, and a Prefect API that is gone
    running = _flow_run("RUNNING")
    _POLLS[running.id] = [_PlaybookRunEnding()]
    monkeypatch.setattr(flows, "run_deployment", MagicMock(return_value=running))
    monkeypatch.setattr(
        _FakePrefectClient,
        "set_flow_run_state",
        MagicMock(side_effect=RuntimeError("Prefect is unreachable")),
    )

    # When/Then
    with pytest.raises(_PlaybookRunEnding):
        PrefectBlockRunner().run_block(
            _spec(),
            step_path=("cluster",),
            config={},
            revision=RevisionRef(store=STORE, id=REVISION_ID),
        )


def test_each_flow_takes_its_timeout_from_the_environment_it_is_imported_in() -> None:
    # Given: Prefect reads a flow's timeout off the flow where it executes, so it
    # is whatever the environment said when that process imported the flows.
    env = {
        **os.environ,
        "MANTA_BLOCK_TIMEOUT_SECONDS": "7",
        "MANTA_PLAYBOOK_TIMEOUT_SECONDS": "11",
    }
    script = (
        "from runner import flows; "
        "print(flows.run_block.timeout_seconds, flows.run_playbook.timeout_seconds)"
    )

    # When
    printed = subprocess.run(  # noqa: S603
        [sys.executable, "-c", script], env=env, capture_output=True, text=True, check=True
    ).stdout

    # Then
    assert [float(value) for value in printed.split()] == [7.0, 11.0]


def test_a_step_that_completed_without_publishing_its_output_fails_the_playbook(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    monkeypatch.setattr(flows, "run_deployment", MagicMock(return_value=_completed(None)))

    # When/Then
    with pytest.raises(BlockRunFailedError, match="without publishing its output revision"):
        PrefectBlockRunner().run_block(
            _spec(),
            step_path=("cluster",),
            config={},
            revision=RevisionRef(store=STORE, id=REVISION_ID),
        )
    assert _CREATED_ARTIFACTS == [], "a step that failed records no cached output"


def test_a_step_with_no_state_at_all_fails_rather_than_returning_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    stateless = SimpleNamespace(id="flow-run-id", state=None)
    monkeypatch.setattr(flows, "run_deployment", MagicMock(return_value=stateless))

    # When/Then
    with pytest.raises(BlockRunFailedError, match="UNKNOWN"):
        PrefectBlockRunner().run_block(
            _spec(),
            step_path=("cluster",),
            config={},
            revision=RevisionRef(store=STORE, id=REVISION_ID),
        )


def test_a_step_runs_in_its_own_environments_image(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given two steps whose blocks declare different environments
    dispatch = MagicMock(return_value=_completed({"store": STORE, "id": OUTPUT_ID}))
    monkeypatch.setattr(flows, "run_deployment", dispatch)
    runner = PrefectBlockRunner()

    # When each is dispatched
    for env in ("default", "pypsa"):
        runner.run_block(
            _spec(env=env),
            step_path=("step",),
            config={},
            revision=RevisionRef(store=STORE, id=REVISION_ID),
        )

    # Then each went to the image its own environment names — which is what lets
    # two frameworks that cannot share a virtualenv appear in one playbook.
    assert [call.kwargs["job_variables"]["image"] for call in dispatch.call_args_list] == [
        "block-prefect-runtime:default",
        "block-prefect-runtime:pypsa",
    ]


def test_a_step_needing_an_unconfigured_environment_says_so(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given a block declaring an environment this installation has no image for
    monkeypatch.setattr(flows, "run_deployment", MagicMock())

    # When/Then: it fails naming the environment and what to set, rather than
    # silently running the block in some other environment's image.
    with pytest.raises(UnknownEnvironmentError) as exc_info:
        PrefectBlockRunner().run_block(
            _spec(env="julia"),
            step_path=("step",),
            config={},
            revision=RevisionRef(store=STORE, id=REVISION_ID),
        )
    assert "julia" in str(exc_info.value)
    assert "MANTA_ENV_IMAGES" in str(exc_info.value)


# --- The step cache ---


@pytest.fixture
def run_log(monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture):
    """Inside a playbook run: its flow run id, and its run logger, captured."""
    monkeypatch.setenv("PREFECT__FLOW_RUN_ID", str(_PLAYBOOK_RUN_ID))
    monkeypatch.setattr(flows, "get_run_logger", lambda: logging.getLogger("playbook-run"))
    caplog.set_level(logging.INFO, logger="playbook-run")
    return caplog


def _run_step(
    config: dict | None = None,
    step_path: tuple[str, ...] = ("plan", "cluster"),
    config_schema: dict | None = None,
) -> RevisionRef:
    return PrefectBlockRunner().run_block(
        _spec(config_schema=config_schema),
        step_path=step_path,
        config=config or {"label": "tidy"},
        revision=RevisionRef(store=STORE, id=REVISION_ID),
    )


def _step_cache_key() -> str:
    """The cache key of the step `_run_step` runs."""
    return block_cache_key(
        "runtime_fake",
        "tests:_RuntimeFake",
        {"label": "tidy"},
        RevisionRef(store=STORE, id=REVISION_ID),
        "block-prefect-runtime:default",
        EMPTY_SCHEMA,
    )


def test_a_step_that_ran_records_its_output_as_the_cached_output_of_the_same_step(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    ran = _completed({"store": STORE, "id": OUTPUT_ID})
    monkeypatch.setattr(flows, "run_deployment", MagicMock(return_value=ran))

    # When
    _run_step()

    # Then
    key = _step_cache_key()
    assert [(key, ran.id, {"store": STORE, "id": OUTPUT_ID})] == _CREATED_ARTIFACTS


@pytest.mark.parametrize(
    "again_at", [("plan", "cluster"), ("other", "partition")], ids=["same_step", "another_step"]
)
def test_a_block_run_again_on_the_same_input_reuses_its_output_without_a_container(
    monkeypatch: pytest.MonkeyPatch, run_log: pytest.LogCaptureFixture, again_at: tuple[str, ...]
) -> None:
    # Given a step that ran once
    ran = _completed({"store": STORE, "id": OUTPUT_ID})
    dispatch = MagicMock(return_value=ran)
    monkeypatch.setattr(flows, "run_deployment", dispatch)
    first = _run_step()

    # When its block is run again with the same settings, input and image, at any step
    second = _run_step(step_path=again_at)

    # Then: the earlier output, with no second dispatch, and a line saying so
    assert second == first == RevisionRef(store=STORE, id=OUTPUT_ID)
    assert dispatch.call_count == 1
    [_, reused] = _CREATED_RUNS
    assert reused["flow_run"]["tags"] == [f"cached-from:{ran.id}"], (
        "names the block run that computed it"
    )
    assert [record.getMessage() for record in run_log.records] == [
        f"step '{'/'.join(again_at)}' (runtime_fake) reuses revision {OUTPUT_ID} of {STORE}, "
        "which an earlier run wrote from the same input, settings and image"
    ]


class _Losses(BaseModel):
    segments: int = 3


class _Optimize(BaseModel):
    solver_name: Literal["highs"] = "highs"
    threads: int = 1
    losses: _Losses | None = None


class _DefaultedConfig(BaseModel):
    label: str
    mode: str = "fast"
    optimize: _Optimize = Field(default_factory=_Optimize)
    weights: _Losses | dict[str, int] | None = None


@pytest.mark.parametrize(
    ("first_config", "second_config", "dispatches"),
    [
        ({"label": "tidy", "mode": "fast"}, {"label": "tidy"}, 1),
        ({"label": "tidy", "optimize": {"solver_name": "highs"}}, {"label": "tidy"}, 1),
        ({"label": "tidy", "optimize": {"threads": 1}}, {"label": "tidy", "optimize": {}}, 1),
        (
            {"label": "tidy", "optimize": {"losses": {"segments": 3}}},
            {"label": "tidy", "optimize": {"losses": {}}},
            1,
        ),
        ({"label": "tidy", "optimize": {"threads": 2}}, {"label": "tidy"}, 2),
        (
            {"label": "tidy", "weights": {"wind": 1}},
            {"label": "tidy", "weights": {"wind": 1, "segments": 3}},
            2,
        ),
    ],
    ids=[
        "top-level",
        "nested-model-left-out",
        "nested-model-given-in-part",
        "optional-model",
        "non-default-runs-again",
        "union-with-another-object-runs-again",
    ],
)
def test_a_step_reuses_an_output_only_if_its_settings_match_once_defaults_are_filled_in(
    monkeypatch: pytest.MonkeyPatch,
    run_log: pytest.LogCaptureFixture,
    first_config: dict,
    second_config: dict,
    dispatches: int,
) -> None:
    # Given a step that ran with some settings written out
    schema = _DefaultedConfig.model_json_schema()
    dispatch = MagicMock(return_value=_completed({"store": STORE, "id": OUTPUT_ID}))
    monkeypatch.setattr(flows, "run_deployment", dispatch)
    _run_step(first_config, config_schema=schema)

    # When its block is run again with those left out
    _run_step(second_config, config_schema=schema)

    # Then
    assert dispatch.call_count == dispatches, "runs again only if the filled-in settings differ"


def test_a_reused_step_is_recorded_as_a_cached_block_run_of_the_playbook_run(
    monkeypatch: pytest.MonkeyPatch, run_log: pytest.LogCaptureFixture
) -> None:
    # Given an output cached for this step
    dispatch = MagicMock()
    monkeypatch.setattr(flows, "run_deployment", dispatch)
    key = _step_cache_key()
    source = uuid4()
    _CACHED_OUTPUTS[key].append((source, {"store": STORE, "id": OUTPUT_ID}))

    # When
    _run_step()

    # Then: a completed run-block flow run under the playbook run, as a dispatch
    # makes one, with its output published as a block run publishes it
    dispatch.assert_not_called()
    [task_run, flow_run] = _CREATED_RUNS
    assert task_run["task_run"]["flow_run_id"] == _PLAYBOOK_RUN_ID
    created = flow_run["flow_run"]
    state = created.pop("state")
    assert (state.is_completed(), state.name) == (True, "Cached")
    assert created == {
        "deployment_id": _BLOCK_DEPLOYMENT_ID,
        "parameters": {
            "block": "runtime_fake",
            "locator": "tests:_RuntimeFake",
            "step_name": "plan/cluster",
            "config": {"label": "tidy"},
            "revision": {"store": STORE, "id": REVISION_ID},
            "settings_schema": EMPTY_SCHEMA,
        },
        "name": "plan/cluster[runtime_fake]",
        "parent_task_run_id": _PARENT_TASK_RUN_ID,
        "job_variables": {"image": "block-prefect-runtime:default"},
        "tags": [f"cached-from:{source}"],
    }
    [(artifact_key, _, row)] = _CREATED_ARTIFACTS
    assert (artifact_key, row) == (flows.OUTPUT_ARTIFACT_KEY, {"store": STORE, "id": OUTPUT_ID})


def test_a_step_cached_more_than_once_reuses_the_latest_output(
    monkeypatch: pytest.MonkeyPatch, run_log: pytest.LogCaptureFixture
) -> None:
    # Given two outputs cached for this step, the newer one last
    monkeypatch.setattr(flows, "run_deployment", MagicMock())
    older, newer = uuid4(), uuid4()
    _CACHED_OUTPUTS[_step_cache_key()] += [
        (older, {"store": STORE, "id": REVISION_ID}),
        (newer, {"store": STORE, "id": OUTPUT_ID}),
    ]

    # When / Then
    assert _run_step() == RevisionRef(store=STORE, id=OUTPUT_ID)
    [_, created] = _CREATED_RUNS
    assert created["flow_run"]["tags"] == [f"cached-from:{newer}"], (
        "the newer output's run is the source"
    )


def test_a_step_reused_outside_a_playbook_run_fails(monkeypatch: pytest.MonkeyPatch) -> None:
    # Given an output cached for this step, and no playbook run to record it under
    monkeypatch.delenv("PREFECT__FLOW_RUN_ID", raising=False)
    monkeypatch.setattr(flows, "run_deployment", MagicMock())
    _CACHED_OUTPUTS[_step_cache_key()].append((uuid4(), {"store": STORE, "id": OUTPUT_ID}))

    # When / Then
    with pytest.raises(RuntimeError, match="can only reuse a cached output inside a run-playbook"):
        _run_step()
    assert _CREATED_RUNS == [], "no flow run is recorded without a parent"


_KEY_ARGS = {
    "block": "runtime_fake",
    "locator": "tests:_RuntimeFake",
    "config": {"label": "tidy", "weights": {"a": 1, "b": 2}},
    "revision": RevisionRef(store=STORE, id=REVISION_ID),
    "image": "repo@sha256:aaaa",
    "settings_schema": "aaaa",
}


@pytest.mark.parametrize(
    ("changed", "same"),
    [
        ({"config": {"weights": {"b": 2, "a": 1}, "label": "tidy"}}, True),
        ({"block": "other"}, False),
        ({"locator": "tests:_OtherFake"}, False),
        ({"config": {"label": "neat", "weights": {"a": 1, "b": 2}}}, False),
        ({"revision": RevisionRef(store=STORE, id=OUTPUT_ID)}, False),
        ({"revision": RevisionRef(store="s3://bucket/other", id=REVISION_ID)}, False),
        ({"revision": RevisionRef(STORE, REVISION_ID, {"period": "2050"})}, False),
        ({"image": "repo@sha256:bbbb"}, False),
        ({"settings_schema": "bbbb"}, False),
    ],
    ids=[
        "reordered-config",
        "block",
        "locator",
        "config",
        "revision-id",
        "store",
        "selection",
        "image",
        "settings-schema",
    ],
)
def test_the_cache_key_changes_with_anything_that_could_change_the_output(
    changed: dict, same: bool
) -> None:
    key = block_cache_key(**_KEY_ARGS)

    assert (block_cache_key(**{**_KEY_ARGS, **changed}) == key) is same
    assert re.fullmatch(r"block-cache-[0-9a-f]{64}", key), "a valid Prefect artifact key"


# --- The catalogue crossing Prefect as a JSON string ---


def test_the_catalogue_parameter_round_trips():
    catalogue = Catalogue(
        blocks={
            "runtime_fake": BlockDescription(
                name="runtime_fake", env="default", module="tests.fakes:RuntimeFake"
            )
        }
    )

    encoded = catalogue_parameter(catalogue)

    # It must be a plain string: Prefect resolves any "$ref" inside a dict
    # parameter as its own block-document reference, and a catalogue of JSON
    # schemas is full of them.
    assert isinstance(encoded, str)
    assert parse_catalogue_parameter(encoded) == catalogue


# --- run-playbook: the orchestrator never imports a block library itself ---


def test_the_playbook_flow_resolves_every_block_purely_from_the_catalogue_parameter(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given a playbook naming a block that nothing in this process has registered
    # at all — the real situation for an orchestrator container, which never
    # installs a block library and knows blocks only through the catalogue it was
    # handed. Dispatch is stubbed so the block "runs" without a docker work pool.
    dispatch = MagicMock(return_value=_completed({"store": STORE, "id": OUTPUT_ID}))
    monkeypatch.setattr(flows, "run_deployment", dispatch)

    catalogue = Catalogue(
        blocks={
            "catalogue_only_fake": BlockDescription(
                name="catalogue_only_fake", env="default", module="nowhere:NeverImported"
            )
        }
    )
    doc = PlaybookDoc(
        name="single-step",
        inputs={"label": {"type": "string", "required": True}},
        steps=[
            BlockStepDoc(
                id="cluster", block="catalogue_only_fake", with_={"label": "${{ inputs.label }}"}
            )
        ],
    )

    # When
    result = run_playbook.fn(
        playbook=doc.model_dump(mode="json", by_alias=True, exclude_unset=True),
        inputs={"label": "given"},
        revision={"store": STORE, "id": REVISION_ID},
        catalogue=catalogue_parameter(catalogue),
    )

    # Then: the block ran through the docker-pool transport, not in this process.
    assert result == {"store": STORE, "id": OUTPUT_ID}
    assert dispatch.call_args.kwargs["parameters"]["block"] == "catalogue_only_fake"
    assert dispatch.call_args.kwargs["parameters"]["config"] == {"label": "given"}
