# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import base64
import gzip
import json
import time
import zipfile
from datetime import UTC, datetime, timedelta
from io import BytesIO
from types import SimpleNamespace
from typing import NoReturn
from unittest.mock import MagicMock
from uuid import UUID, uuid4

import pytest
from botocore.exceptions import ClientError
from botocore.response import StreamingBody
from fastapi import FastAPI, HTTPException
from playbook.blocks import DEBUG_FILES_META
from playbook_library import library_catalogue
from playbook_library.playbooks import library_playbooks
from prefect.states import (
    Cancelled,
    Cancelling,
    Completed,
    Failed,
    Pending,
    Running,
    Scheduled,
    State,
)
from runner.flows import (
    DEBUG_ARTIFACT_KEY,
    OUTPUT_ARTIFACT_KEY,
    TIMED_OUT_STATE_NAME,
    catalogue_parameter,
)
from starlette.testclient import TestClient

from manta.config.debug_download_config import DEBUG_DOWNLOAD_LINK_SECONDS
from manta.config.example_data_config import EXAMPLE_RUN, EXAMPLE_RUN_SNAPSHOT
from manta.entities import Project, Run, User
from manta.routes.v1.run_route import debug_download_router
from manta.routes.v1.run_route import router as run_router
from manta.services import debug_download_token
from manta.services import run_service as run_service_module
from manta.services.auth_service import authenticated_user
from manta.services.datarecord_store_file_service import StoreFile, StoreReference
from manta.services.errors import AuthorizationError
from manta.services.playbook_service import PlaybookService
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.run_result import DataRecordResult, GetRunResult
from manta.services.run_service import RUN_LOG_PAGE_SIZE, RunService
from manta.services.s3_file_storage_service import S3FileStorageService
from manta.services.user_service import UserService

_BUCKET = "manta"
_STORE_URL = f"s3://{_BUCKET}/{uuid4()}/store"
_REVISION_UUID = UUID("3de02051-8918-45ab-a61b-980b3da170c4")


class _FakeClientContext:
    """Sync context manager standing in for the client from `get_client(sync_client=True)`."""

    def __init__(self, client) -> None:
        self._client = client

    def __enter__(self):
        return self._client

    def __exit__(self, *_args) -> bool:
        return False


def _patch_get_client(monkeypatch: pytest.MonkeyPatch, client) -> None:
    monkeypatch.setattr(
        run_service_module, "get_client", lambda sync_client=False: _FakeClientContext(client)
    )


def _forbid_get_client(monkeypatch: pytest.MonkeyPatch) -> None:
    def _get_client(sync_client: bool = False) -> NoReturn:
        raise AssertionError("a snapshot run never opens a Prefect client")

    monkeypatch.setattr(run_service_module, "get_client", _get_client)


def _timed_out(flow_run):
    """The fake flow run, in the state Prefect ends one in that exceeded its timeout:
    `FAILED`, like any other failure, with only the state's name saying why."""
    flow_run.state = Failed(
        name=TIMED_OUT_STATE_NAME, message="Flow run exceeded timeout of 3600 second(s)"
    )
    return flow_run


_LIBRARY_PLAYBOOK = "capacity-expansion"


def _library_playbook_service() -> PlaybookService:
    return PlaybookService(playbooks=library_playbooks(), catalogue=library_catalogue())


_MYOPIC_INPUTS = {"expansion_mode": "myopic"}


def _dispatched(inputs: dict | None = None) -> dict:
    """The playbook and inputs a run of the library playbook with `inputs` is dispatched
    with (see RunService.create_run)."""
    playbook = _library_playbook_service().run_playbook(_LIBRARY_PLAYBOOK, {})
    return {
        "playbook": playbook.to_doc().model_dump(mode="json", by_alias=True, exclude_unset=True),
        "inputs": inputs or {},
    }


def _fake_flow_run(state_type: str):
    # `_flow_run_status` reads `flow_run.state.type.value`, and `_flow_run_data_record`
    # reads the record back from the parameters Prefect stored on the flow run.
    return _fake_playbook_flow_run(state_type, _dispatched())


def _existing_user(user_id: int = 1, username: str = "alice") -> AuthenticatedUserResult:
    return AuthenticatedUserResult(id=user_id, uuid=uuid4(), username=username)


def _existing_project(owner_id: int = 1) -> Project:
    project = Project(name="North Sea Wind")
    project.id = 1
    project.uuid = uuid4()
    project.owner_id = owner_id
    project.created_at = datetime.now(UTC)
    return project


def _store_url(project: Project) -> str:
    return f"s3://{_BUCKET}/{project.uuid}/store"


def _dispatching_service(db, mock_s3_client) -> RunService:
    """A RunService that gets as far as dispatching a run: the record's revision exists."""
    return RunService(
        db=db,
        storage=S3FileStorageService(client=mock_s3_client, bucket=_BUCKET),
        playbook_service=_library_playbook_service(),
        user_service=UserService(db),
    )


def _existing_run(project: Project) -> Run:
    run = Run(
        project_id=project.id,
        prefect_flow_run_id=uuid4(),
        playbook=_LIBRARY_PLAYBOOK,
        inputs={},
        settings={},
    )
    run.id = 1
    run.uuid = uuid4()
    run.created_at = datetime.now(UTC)
    return run


def test_create_run_persists_a_run_and_returns_its_dto(
    monkeypatch: pytest.MonkeyPatch, mock_db_class, mock_s3_client
) -> None:
    # Given
    project = _existing_project()
    user = _existing_user()
    db = mock_db_class(query_results={Project: project})
    flow_run_id = uuid4()
    # `run_deployment` runs synchronously when called from a sync context (see
    # the comment in `RunService.create_run`) — a plain `MagicMock`, not
    # `AsyncMock`, mirrors that real call shape.
    dispatch = MagicMock(return_value=SimpleNamespace(id=flow_run_id))
    monkeypatch.setattr(run_service_module, "run_deployment", dispatch)
    service = _dispatching_service(db, mock_s3_client)

    # When
    result = service.create_run(
        project_uuid=project.uuid,
        playbook=_LIBRARY_PLAYBOOK,
        inputs={},
        settings={},
        store_url=_store_url(project),
        revision_uuid=_REVISION_UUID,
        user=user,
    )

    # Then: the run is persisted against the deployment's flow run...
    db.add.assert_called_once()
    db.commit.assert_called_once()
    persisted_run = db.add.call_args.args[0]
    assert isinstance(persisted_run, Run)
    assert persisted_run.project_id == project.id
    assert persisted_run.prefect_flow_run_id == flow_run_id
    assert persisted_run.playbook == _LIBRARY_PLAYBOOK
    assert persisted_run.inputs == {}
    assert persisted_run.settings == {}
    assert result.uuid == db.uuid
    assert result.project_uuid == project.uuid
    assert result.playbook == _LIBRARY_PLAYBOOK
    assert result.created_at == db.created_at

    # ...and what actually reaches Prefect is the playbook resolved by name, the
    # inputs as given (none, so the runner takes each default), the record as plain
    # data, and the catalogue encoded
    # as a JSON string (never a dict — see runner.flows.catalogue_parameter).
    assert dispatch.call_args.args[0] == run_service_module.PLAYBOOK_DEPLOYMENT
    parameters = dispatch.call_args.kwargs["parameters"]
    assert parameters["playbook"]["name"] == _LIBRARY_PLAYBOOK
    assert parameters["inputs"] == {}
    assert parameters["revision"] == {"store": _store_url(project), "id": str(_REVISION_UUID)}
    assert isinstance(parameters["catalogue"], str)
    assert "blocks" in json.loads(parameters["catalogue"])


def test_create_run_dispatches_and_persists_the_given_inputs_and_settings(
    monkeypatch: pytest.MonkeyPatch, mock_db_class, mock_s3_client
) -> None:
    # Given
    project = _existing_project()
    db = mock_db_class(query_results={Project: project})
    dispatch = MagicMock(return_value=SimpleNamespace(id=uuid4()))
    monkeypatch.setattr(run_service_module, "run_deployment", dispatch)
    service = _dispatching_service(db, mock_s3_client)
    inputs = {"expansion_mode": "overnight"}
    settings = {"expansion_overnight": {"period": 2050}}

    # When
    service.create_run(
        project_uuid=project.uuid,
        playbook=_LIBRARY_PLAYBOOK,
        inputs=inputs,
        settings=settings,
        store_url=_store_url(project),
        revision_uuid=_REVISION_UUID,
        user=_existing_user(),
    )

    # Then the settings reach Prefect merged into the `with` of their step, the
    # inputs reach it as given...
    parameters = dispatch.call_args.kwargs["parameters"]
    assert parameters["inputs"] == inputs
    written = {step["id"]: step["with"] for step in parameters["playbook"]["steps"]}
    assert written["expansion_overnight"]["period"] == 2050
    # ...and the run keeps both as they were sent
    persisted_run = db.add.call_args.args[0]
    assert persisted_run.inputs == inputs
    assert persisted_run.settings == settings


def test_create_run_merges_the_settings_over_the_default_settings_and_into_with(
    monkeypatch: pytest.MonkeyPatch, mock_db_class, mock_s3_client
) -> None:
    # Given settings that replace part of the default settings of two steps
    project = _existing_project()
    db = mock_db_class(query_results={Project: project})
    dispatch = MagicMock(return_value=SimpleNamespace(id=uuid4()))
    monkeypatch.setattr(run_service_module, "run_deployment", dispatch)
    service = _dispatching_service(db, mock_s3_client)
    settings = {
        "cluster": {"name": "seg_10", "segments": 10},
        "expansion_overnight": {"aggregation": {"snapshot": "seg_10"}},
        "dispatch": {"optimize_config": {"horizon": 48}},
    }

    # When
    service.create_run(
        project_uuid=project.uuid,
        playbook="capacity-expansion-plus-dispatch",
        inputs={},
        settings=settings,
        store_url=_store_url(project),
        revision_uuid=_REVISION_UUID,
        user=_existing_user(),
    )

    # Then each step gets its `with` as written, the default settings that the run
    # leaves alone, and the settings of the run, which replace what `with` writes out
    parameters = dispatch.call_args.kwargs["parameters"]
    written = {step["id"]: step["with"] for step in parameters["playbook"]["steps"]}
    countries_and_groups = {"bus": "country", "entity": "technology_group"}
    seg_730 = {"snapshot": "seg_730", **countries_and_groups}
    solver = {"solver_name": "${{ inputs.solver_name }}"}
    hipo = {"solver_options": {"solver": "hipo"}}
    ipx = {"solver_options": {"solver": "ipx", "run_crossover": "on"}}
    assert written == {
        "cluster": {"name": "seg_10", "segments": 10},
        "expansion_overnight": {
            "period": "${{ inputs.dispatch_period }}",
            "optimize_config": {**solver, **hipo},
            "aggregation": {"snapshot": "seg_10", **countries_and_groups},
        },
        "expansion_myopic": {"optimize_config": {**solver, **ipx}, "aggregation": seg_730},
        "expansion_perfect": {"optimize_config": {**solver, **hipo}, "aggregation": seg_730},
        "dispatch": {
            "periods": ["${{ inputs.dispatch_period }}"],
            "aggregation": countries_and_groups,
            "optimize_config": {
                **solver,
                "horizon": 48,
                "overlap": 24,
                "solver_options": {"solver": "simplex"},
            },
            "preparation": {"load_shedding": {}},
        },
    }


@pytest.mark.parametrize("debug", [False, True], ids=["not_debug", "debug"])
def test_create_run_dispatches_whether_every_step_runs_in_debug(
    monkeypatch: pytest.MonkeyPatch, mock_db_class, mock_s3_client, debug: bool
) -> None:
    # Given
    project = _existing_project()
    dispatch = MagicMock(return_value=SimpleNamespace(id=uuid4()))
    monkeypatch.setattr(run_service_module, "run_deployment", dispatch)
    service = _dispatching_service(mock_db_class(query_results={Project: project}), mock_s3_client)

    # When
    service.create_run(
        project_uuid=project.uuid,
        playbook=_LIBRARY_PLAYBOOK,
        inputs={},
        settings={},
        store_url=_store_url(project),
        revision_uuid=_REVISION_UUID,
        user=_existing_user(),
        debug=debug,
    )

    # Then
    assert dispatch.call_args.kwargs["parameters"]["debug"] is debug, "debug reaches Prefect"


def test_create_run_logs_orphaned_flow_run_when_commit_fails(
    monkeypatch: pytest.MonkeyPatch,
    mock_db_class,
    mock_s3_client,
    caplog: pytest.LogCaptureFixture,
) -> None:
    # Given
    project = _existing_project()
    user = _existing_user()
    db = mock_db_class(query_results={Project: project})
    flow_run_id = uuid4()
    db.commit.side_effect = RuntimeError("connection lost")
    monkeypatch.setattr(
        run_service_module,
        "run_deployment",
        MagicMock(return_value=SimpleNamespace(id=flow_run_id)),
    )
    service = _dispatching_service(db, mock_s3_client)

    # When/Then
    with caplog.at_level("ERROR"), pytest.raises(RuntimeError):
        service.create_run(
            project_uuid=project.uuid,
            playbook=_LIBRARY_PLAYBOOK,
            inputs={},
            settings={},
            store_url=_store_url(project),
            revision_uuid=_REVISION_UUID,
            user=user,
        )
    assert str(flow_run_id) in caplog.text
    assert str(project.uuid) in caplog.text


def test_create_run_with_unknown_project_raises_404(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given
    db = mock_db_class(query_results={Project: None})
    monkeypatch.setattr(run_service_module, "run_deployment", MagicMock())
    service = RunService(db=db, user_service=UserService(db))

    # When/Then
    with pytest.raises(HTTPException) as exc_info:
        service.create_run(
            project_uuid=uuid4(),
            playbook=_LIBRARY_PLAYBOOK,
            inputs={},
            settings={},
            store_url=_STORE_URL,
            revision_uuid=_REVISION_UUID,
            user=_existing_user(),
        )
    assert exc_info.value.status_code == 404


def test_create_run_with_unknown_playbook_raises_404(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given
    project = _existing_project()
    db = mock_db_class(query_results={Project: project})
    dispatch = MagicMock()
    monkeypatch.setattr(run_service_module, "run_deployment", dispatch)
    service = RunService(
        db=db, playbook_service=_library_playbook_service(), user_service=UserService(db)
    )

    # When/Then
    with pytest.raises(HTTPException) as exc_info:
        service.create_run(
            project_uuid=project.uuid,
            playbook="does-not-exist",
            inputs={},
            settings={},
            store_url=_STORE_URL,
            revision_uuid=_REVISION_UUID,
            user=_existing_user(),
        )
    assert exc_info.value.status_code == 404
    # And no run was ever dispatched for a playbook that doesn't exist.
    dispatch.assert_not_called()


def test_create_run_refuses_inputs_with_issues_before_minting_or_dispatching_a_run(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given an expansion mode the library playbook does not offer
    project = _existing_project()
    db = mock_db_class(query_results={Project: project})
    dispatch = MagicMock()
    mint_run_uuid = MagicMock(side_effect=uuid4)
    monkeypatch.setattr(run_service_module, "run_deployment", dispatch)
    monkeypatch.setattr(run_service_module, "uuid4", mint_run_uuid)
    service = RunService(
        db=db, playbook_service=_library_playbook_service(), user_service=UserService(db)
    )

    # When
    with pytest.raises(HTTPException) as exc_info:
        service.create_run(
            project_uuid=project.uuid,
            playbook=_LIBRARY_PLAYBOOK,
            inputs={"expansion_mode": "greenfield"},
            settings={},
            store_url=_STORE_URL,
            revision_uuid=_REVISION_UUID,
            user=_existing_user(),
        )

    # Then it is refused with every issue, each pointing at the step it is about...
    assert exc_info.value.status_code == 422
    detail = exc_info.value.detail
    assert detail["message"] == (
        f"Playbook {_LIBRARY_PLAYBOOK!r} cannot run with these inputs and settings"
    )
    [issue] = detail["issues"]
    assert issue["kind"] == "inputs"
    assert issue["step_path"] == []
    assert issue["input_path"] == ["expansion_mode"]
    assert issue["setting_path"] is None
    # ...and no run was minted, dispatched or persisted.
    mint_run_uuid.assert_not_called()
    dispatch.assert_not_called()
    db.add.assert_not_called()
    db.commit.assert_not_called()


@pytest.mark.parametrize(
    "store_url",
    [
        f"s3://{_BUCKET}/{uuid4()}/store",
        "s3://other-bucket/{project_uuid}/store",
        "file:///{project_uuid}/store",
    ],
    ids=["other_project", "other_bucket", "not_s3"],
)
def test_create_run_rejects_a_store_outside_the_projects_storage(
    monkeypatch: pytest.MonkeyPatch, mock_db_class, mock_s3_client, store_url: str
) -> None:
    # Given
    project = _existing_project()
    dispatch = MagicMock()
    monkeypatch.setattr(run_service_module, "run_deployment", dispatch)
    service = _dispatching_service(mock_db_class(query_results={Project: project}), mock_s3_client)

    # When/Then
    with pytest.raises(AuthorizationError):
        service.create_run(
            project_uuid=project.uuid,
            playbook=_LIBRARY_PLAYBOOK,
            inputs={},
            settings={},
            store_url=store_url.format(project_uuid=project.uuid),
            revision_uuid=_REVISION_UUID,
            user=_existing_user(),
        )
    mock_s3_client.head_object.assert_not_called()
    dispatch.assert_not_called()


def test_create_run_with_unknown_revision_raises_404(
    monkeypatch: pytest.MonkeyPatch, mock_db_class, mock_s3_client
) -> None:
    # Given a store in the project's storage that has no such revision
    project = _existing_project()
    dispatch = MagicMock()
    monkeypatch.setattr(run_service_module, "run_deployment", dispatch)
    mock_s3_client.head_object.side_effect = ClientError(
        {"Error": {"Code": "404"}, "ResponseMetadata": {"HTTPStatusCode": 404}}, "HeadObject"
    )
    service = _dispatching_service(mock_db_class(query_results={Project: project}), mock_s3_client)

    # When/Then
    with pytest.raises(HTTPException) as exc_info:
        service.create_run(
            project_uuid=project.uuid,
            playbook=_LIBRARY_PLAYBOOK,
            inputs={},
            settings={},
            store_url=_store_url(project),
            revision_uuid=_REVISION_UUID,
            user=_existing_user(),
        )
    assert exc_info.value.status_code == 404
    mock_s3_client.head_object.assert_called_once_with(
        Bucket=_BUCKET, Key=f"{project.uuid}/store/layers/{_REVISION_UUID}/manifest.json"
    )
    dispatch.assert_not_called()


def test_get_run_returns_dto_for_a_known_run(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given
    project = _existing_project()
    user = _existing_user()
    run = _existing_run(project)
    run.inputs = {"expansion_mode": "overnight"}
    run.settings = {"expansion_overnight": {"period": 2050}}
    db = mock_db_class(query_results={Run: run, Project: project})
    fake_client = MagicMock(read_flow_run=MagicMock(return_value=_fake_flow_run("COMPLETED")))
    _patch_get_client(monkeypatch, fake_client)
    service = RunService(db=db, user_service=UserService(db))

    # When
    result = service.get_run(run_uuid=run.uuid, user=user)

    # Then
    assert result.uuid == run.uuid
    assert result.project_uuid == project.uuid
    assert result.playbook == _LIBRARY_PLAYBOOK
    # The inputs and settings are what the run was created with, as they were sent.
    assert result.inputs == {"expansion_mode": "overnight"}
    assert result.settings == {"expansion_overnight": {"period": 2050}}
    assert result.data_record == DataRecordResult(
        store_url=_STORE_URL, revision_uuid=_REVISION_UUID
    )
    assert result.status == "COMPLETED"
    assert result.created_at == run.created_at


def test_get_run_returns_dto_with_non_completed_status(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given a run whose flow is in a non-COMPLETED terminal state
    project = _existing_project()
    user = _existing_user()
    run = _existing_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    fake_client = MagicMock(read_flow_run=MagicMock(return_value=_fake_flow_run("CRASHED")))
    _patch_get_client(monkeypatch, fake_client)
    service = RunService(db=db, user_service=UserService(db))

    # When
    result = service.get_run(run_uuid=run.uuid, user=user)

    # Then the status is surfaced as-is, not silently coerced to COMPLETED
    assert result.status == "CRASHED"


def test_get_run_tells_a_timed_out_run_from_one_that_failed_otherwise(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given two runs Prefect holds as FAILED, only one of them for exceeding its timeout
    project = _existing_project()
    user = _existing_user()
    run = _existing_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    timed_out = _timed_out(_fake_flow_run("FAILED"))
    failed = _fake_flow_run("FAILED")
    failed.state = Failed(message="Flow run encountered an exception: SolveError")
    fake_client = MagicMock(read_flow_run=MagicMock(side_effect=[timed_out, failed]))
    _patch_get_client(monkeypatch, fake_client)
    service = RunService(db=db, user_service=UserService(db))

    # When
    statuses = [service.get_run(run_uuid=run.uuid, user=user).status for _ in range(2)]

    # Then
    assert statuses == ["TIMED_OUT", "FAILED"]


@pytest.mark.parametrize(
    ("dispatched", "expected"),
    [({"debug": True}, True), ({"debug": False}, False), ({}, False)],
    ids=["debug", "not_debug", "dispatched_before_debug"],
)
def test_get_run_reports_whether_it_was_created_in_debug(
    monkeypatch: pytest.MonkeyPatch,
    mock_db_class,
    dispatched: dict,
    expected: bool,
) -> None:
    # Given
    project = _existing_project()
    run = _existing_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    flow_run = _fake_flow_run("COMPLETED")
    flow_run.parameters.update(dispatched)
    flow_run.parameters["playbook"]["debug"] = not expected
    _patch_get_client(monkeypatch, MagicMock(read_flow_run=MagicMock(return_value=flow_run)))
    service = RunService(db=db, user_service=UserService(db))

    # When
    result = service.get_run(run_uuid=run.uuid, user=_existing_user())

    # Then
    assert result.debug is expected, "debug is the request's, whatever the playbook sets"


def test_get_run_with_unknown_run_raises_404(mock_db_class) -> None:
    # Given
    db = mock_db_class(query_results={Run: None})
    service = RunService(db=db, user_service=UserService(db))

    # When/Then
    with pytest.raises(HTTPException) as exc_info:
        service.get_run(run_uuid=uuid4(), user=_existing_user())
    assert exc_info.value.status_code == 404


def test_list_runs_returns_project_runs_with_prefect_statuses(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given
    project = _existing_project()
    first_run = _existing_run(project)
    second_run = _existing_run(project)
    second_run.id = 2
    second_run.uuid = uuid4()
    second_run.prefect_flow_run_id = uuid4()
    second_run.inputs = _MYOPIC_INPUTS
    db = mock_db_class(query_results={Project: project, Run: [first_run, second_run]})
    monkeypatch.setattr(
        run_service_module,
        "_read_flow_runs",
        MagicMock(
            return_value={
                first_run.prefect_flow_run_id: _fake_flow_run("COMPLETED"),
                second_run.prefect_flow_run_id: _fake_flow_run("RUNNING"),
            }
        ),
    )
    service = RunService(db=db, user_service=UserService(db))

    # When
    result = service.list_runs(
        project_uuid=project.uuid,
        limit=10,
        offset=0,
        status_filters=None,
        user=_existing_user(),
    )

    # Then
    assert result.total == 2
    assert result.limit == 10
    assert result.offset == 0
    assert result.summary.total == 2
    assert result.summary.statuses == {"COMPLETED": 1, "RUNNING": 1}
    assert [run.uuid for run in result.items] == [first_run.uuid, second_run.uuid]
    assert [run.project_uuid for run in result.items] == [project.uuid, project.uuid]
    assert [run.playbook for run in result.items] == [_LIBRARY_PLAYBOOK, _LIBRARY_PLAYBOOK]
    assert [run.status for run in result.items] == ["COMPLETED", "RUNNING"]
    assert [run.inputs for run in result.items] == [{}, _MYOPIC_INPUTS]
    assert [run.settings for run in result.items] == [{}, {}]
    assert [run.created_at for run in result.items] == [first_run.created_at, second_run.created_at]


def test_list_runs_filters_project_runs_by_status(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given
    project = _existing_project()
    completed_run = _existing_run(project)
    running_run = _existing_run(project)
    running_run.id = 2
    running_run.uuid = uuid4()
    running_run.prefect_flow_run_id = uuid4()
    db = mock_db_class(query_results={Project: project, Run: [completed_run, running_run]})
    monkeypatch.setattr(
        run_service_module,
        "_read_flow_runs",
        MagicMock(
            return_value={
                completed_run.prefect_flow_run_id: _fake_flow_run("COMPLETED"),
                running_run.prefect_flow_run_id: _fake_flow_run("RUNNING"),
            }
        ),
    )
    service = RunService(db=db, user_service=UserService(db))

    # When
    result = service.list_runs(
        project_uuid=project.uuid,
        limit=10,
        offset=0,
        status_filters=["running"],
        user=_existing_user(),
    )

    # Then
    assert result.total == 1
    assert result.summary.total == 2
    assert result.summary.statuses == {"COMPLETED": 1, "RUNNING": 1}
    assert [run.uuid for run in result.items] == [running_run.uuid]
    assert [run.status for run in result.items] == ["RUNNING"]


def test_list_runs_counts_and_filters_timed_out_runs_apart_from_failed_ones(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given
    project = _existing_project()
    failed_run = _existing_run(project)
    timed_out_run = _existing_run(project)
    timed_out_run.id = 2
    timed_out_run.uuid = uuid4()
    timed_out_run.prefect_flow_run_id = uuid4()
    db = mock_db_class(query_results={Project: project, Run: [failed_run, timed_out_run]})
    monkeypatch.setattr(
        run_service_module,
        "_read_flow_runs",
        MagicMock(
            return_value={
                failed_run.prefect_flow_run_id: _fake_flow_run("FAILED"),
                timed_out_run.prefect_flow_run_id: _timed_out(_fake_flow_run("FAILED")),
            }
        ),
    )
    service = RunService(db=db, user_service=UserService(db))

    # When
    result = service.list_runs(
        project_uuid=project.uuid,
        limit=10,
        offset=0,
        status_filters=["timed_out"],
        user=_existing_user(),
    )

    # Then
    assert result.summary.statuses == {"FAILED": 1, "TIMED_OUT": 1}
    assert [run.uuid for run in result.items] == [timed_out_run.uuid]
    assert [run.status for run in result.items] == ["TIMED_OUT"]


def test_get_run_summary_returns_project_status_counts(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given
    project = _existing_project()
    running_run = _existing_run(project)
    completed_run = _existing_run(project)
    completed_run.id = 2
    completed_run.uuid = uuid4()
    completed_run.prefect_flow_run_id = uuid4()
    failed_run = _existing_run(project)
    failed_run.id = 3
    failed_run.uuid = uuid4()
    failed_run.prefect_flow_run_id = uuid4()
    queued_run = _existing_run(project)
    queued_run.id = 4
    queued_run.uuid = uuid4()
    queued_run.prefect_flow_run_id = uuid4()
    unknown_run = _existing_run(project)
    unknown_run.id = 5
    unknown_run.uuid = uuid4()
    unknown_run.prefect_flow_run_id = uuid4()
    db = mock_db_class(
        query_results={
            Project: project,
            Run: [running_run, completed_run, failed_run, queued_run, unknown_run],
        }
    )
    monkeypatch.setattr(
        run_service_module,
        "_read_flow_runs",
        MagicMock(
            return_value={
                running_run.prefect_flow_run_id: _fake_flow_run("RUNNING"),
                completed_run.prefect_flow_run_id: _fake_flow_run("COMPLETED"),
                failed_run.prefect_flow_run_id: _fake_flow_run("CRASHED"),
                queued_run.prefect_flow_run_id: _fake_flow_run("SCHEDULED"),
                unknown_run.prefect_flow_run_id: _fake_flow_run("LATE"),
            }
        ),
    )
    service = RunService(db=db, user_service=UserService(db))

    # When
    result = service.get_run_summary(project_uuid=project.uuid, user=_existing_user())

    # Then
    assert result.total == 5
    assert result.statuses == {
        "RUNNING": 1,
        "COMPLETED": 1,
        "CRASHED": 1,
        "SCHEDULED": 1,
        "LATE": 1,
    }


def test_get_run_summary_with_unknown_project_raises_404(mock_db_class) -> None:
    # Given
    db = mock_db_class(query_results={Project: None})
    service = RunService(db=db, user_service=UserService(db))

    # When/Then
    with pytest.raises(HTTPException) as exc_info:
        service.get_run_summary(project_uuid=uuid4(), user=_existing_user())
    assert exc_info.value.status_code == 404


def test_list_runs_with_unknown_project_raises_404(mock_db_class) -> None:
    # Given
    db = mock_db_class(query_results={Project: None})
    service = RunService(db=db, user_service=UserService(db))

    # When/Then
    with pytest.raises(HTTPException) as exc_info:
        service.list_runs(
            project_uuid=uuid4(), limit=10, offset=0, status_filters=None, user=_existing_user()
        )
    assert exc_info.value.status_code == 404


def _fake_playbook_flow_run(state_type: str, dispatched: dict):
    """The playbook's own flow run, carrying the parameters it was dispatched with."""
    return SimpleNamespace(
        id=uuid4(),
        state=SimpleNamespace(type=SimpleNamespace(value=state_type)),
        parameters={
            **dispatched,
            "revision": {"store": _STORE_URL, "id": str(_REVISION_UUID)},
            "catalogue": catalogue_parameter(library_catalogue()),
        },
    )


def _fake_block_run(
    step_name: str, block: str, state_type: str, created: datetime, message: str | None = None
):
    return SimpleNamespace(
        id=uuid4(),
        state=SimpleNamespace(type=SimpleNamespace(value=state_type), message=message),
        parameters={"step_name": step_name, "block": block},
        created=created,
        start_time=created,
        end_time=created if state_type == "COMPLETED" else None,
    )


def _fake_output_artifact(block_run, record: dict, key: str = OUTPUT_ARTIFACT_KEY):
    """The table artifact a block run publishes its output record as, or with
    DEBUG_ARTIFACT_KEY the record of the files it kept of a failed solve (see
    runner.flows.run_block)."""
    return SimpleNamespace(flow_run_id=block_run.id, key=key, data=json.dumps([record]))


def _patch_flow_runs(
    monkeypatch: pytest.MonkeyPatch, playbook_flow_run, block_runs, artifacts=()
) -> MagicMock:
    fake_client = MagicMock(
        read_flow_run=MagicMock(return_value=playbook_flow_run),
        read_flow_runs=MagicMock(return_value=block_runs),
        read_artifacts=MagicMock(return_value=list(artifacts)),
    )
    _patch_get_client(monkeypatch, fake_client)
    return fake_client


def test_get_run_steps_reports_every_step_with_its_own_status(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given a run of the library playbook with its default inputs (overnight
    # expansion), part-way through: clustering done, overnight expansion running
    project = _existing_project()
    run = _existing_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    started = datetime(2026, 10, 2, 12, 0, tzinfo=UTC)
    fake_client = _patch_flow_runs(
        monkeypatch,
        _fake_playbook_flow_run("RUNNING", _dispatched()),
        [
            _fake_block_run("cluster", "time_partition", "COMPLETED", started),
            _fake_block_run(
                "expansion_overnight", "overnight_capacity_expansion", "RUNNING", started
            ),
        ],
    )
    service = RunService(db=db, user_service=UserService(db))

    # When
    result = service.get_run_steps(run_uuid=run.uuid, user=_existing_user())

    # Then every step of the playbook is reported, in playbook order
    assert result.uuid == run.uuid
    assert result.run_status == "RUNNING"
    assert [(step.name, step.block, step.status) for step in result.steps] == [
        ("cluster", "time_partition", "COMPLETED"),
        ("expansion_overnight", "overnight_capacity_expansion", "RUNNING"),
        # Their `if` is false for this run's inputs, so they never run.
        ("expansion_myopic", "myopic_capacity_expansion", "SKIPPED"),
        ("expansion_perfect", "perfect_capacity_expansion", "SKIPPED"),
    ]
    assert result.steps[1].start_time == started
    assert result.steps[1].end_time is None
    assert result.steps[2].start_time is None
    assert result.steps[2].end_time is None

    # And the block runs were looked up as children of the playbook's flow run
    flow_run_filter = fake_client.read_flow_runs.call_args.kwargs["flow_run_filter"]
    assert flow_run_filter.parent_flow_run_id.any_ == [run.prefect_flow_run_id]


@pytest.mark.parametrize(
    ("block_run", "expected"),
    [({"debug": True}, True), ({"debug": False}, False), ({}, False)],
    ids=["dispatched_in_debug", "dispatched_without", "dispatched_before_debug"],
)
def test_get_run_steps_reports_whether_each_block_run_was_dispatched_in_debug(
    monkeypatch: pytest.MonkeyPatch, mock_db_class, block_run: dict, expected: bool
) -> None:
    # Given a run created in debug or not, which is not what decides for a step
    project = _existing_project()
    run = _existing_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    cluster = _fake_block_run("cluster", "time_partition", "COMPLETED", datetime.now(UTC))
    cluster.parameters.update(block_run)
    playbook_run = _fake_playbook_flow_run("RUNNING", _dispatched())
    playbook_run.parameters["debug"] = not expected
    _patch_flow_runs(monkeypatch, playbook_run, [cluster])
    service = RunService(db=db, user_service=UserService(db))

    # When
    result = service.get_run_steps(run_uuid=run.uuid, user=_existing_user())

    # Then
    debug = {step.name: step.debug for step in result.steps}
    assert debug["cluster"] is expected, "a step's debug is its block run's"
    assert debug["expansion_overnight"] is False, "a step without a block run ran no debug"


def test_get_run_steps_decides_skipped_steps_from_the_runs_own_inputs(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given a run started in myopic mode, with nothing dispatched yet
    project = _existing_project()
    run = _existing_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    _patch_flow_runs(
        monkeypatch,
        _fake_playbook_flow_run("PENDING", _dispatched(_MYOPIC_INPUTS)),
        [],
    )
    service = RunService(db=db, user_service=UserService(db))

    # When
    result = service.get_run_steps(run_uuid=run.uuid, user=_existing_user())

    # Then the overnight branch is the one skipped this time
    assert {step.name: step.status for step in result.steps} == {
        "cluster": "NOT_STARTED",
        "expansion_overnight": "SKIPPED",
        "expansion_myopic": "NOT_STARTED",
        "expansion_perfect": "SKIPPED",
    }


def test_get_run_steps_reports_the_latest_block_run_of_a_step_run_twice(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given a step with two block runs, e.g. after the playbook run was retried
    project = _existing_project()
    run = _existing_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    first = datetime(2026, 10, 2, 12, 0, tzinfo=UTC)
    second = datetime(2026, 10, 2, 13, 0, tzinfo=UTC)
    _patch_flow_runs(
        monkeypatch,
        _fake_playbook_flow_run("RUNNING", _dispatched()),
        # Deliberately newest first, so list order can't be what decides it.
        [
            _fake_block_run(
                "expansion_overnight", "overnight_capacity_expansion", "COMPLETED", second
            ),
            _fake_block_run("expansion_overnight", "overnight_capacity_expansion", "FAILED", first),
        ],
    )
    service = RunService(db=db, user_service=UserService(db))

    # When
    result = service.get_run_steps(run_uuid=run.uuid, user=_existing_user())

    # Then
    [step] = [step for step in result.steps if step.name == "expansion_overnight"]
    assert step.status == "COMPLETED"
    assert step.start_time == second


def test_get_run_steps_reports_the_output_record_each_block_run_published(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given a run whose overnight expansion has completed, writing a new revision
    project = _existing_project()
    run = _existing_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    block_run = _fake_block_run(
        "expansion_overnight",
        "overnight_capacity_expansion",
        "COMPLETED",
        datetime(2026, 10, 2, 12, 0, tzinfo=UTC),
    )
    output_uuid = uuid4()
    fake_client = _patch_flow_runs(
        monkeypatch,
        _fake_playbook_flow_run("COMPLETED", _dispatched()),
        [block_run],
        [_fake_output_artifact(block_run, {"store": _store_url(project), "id": str(output_uuid)})],
    )
    service = RunService(db=db, user_service=UserService(db))

    # When
    result = service.get_run_steps(run_uuid=run.uuid, user=_existing_user())

    # Then the completed step reports its record, and the steps that never ran none
    outputs = {step.name: step.output for step in result.steps}
    assert outputs.pop("expansion_overnight") == DataRecordResult(
        store_url=_store_url(project), revision_uuid=output_uuid
    )
    assert set(outputs.values()) == {None}
    # ...read in one call, for the run's own block runs' output artifacts only
    artifact_filter = fake_client.read_artifacts.call_args.kwargs["artifact_filter"]
    assert artifact_filter.flow_run_id.any_ == [block_run.id]
    assert artifact_filter.key.any_ == [OUTPUT_ARTIFACT_KEY]


def test_get_run_steps_reads_no_artifacts_before_any_block_has_run(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given a run with nothing dispatched yet
    project = _existing_project()
    run = _existing_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    fake_client = _patch_flow_runs(
        monkeypatch,
        _fake_playbook_flow_run("PENDING", _dispatched()),
        [],
    )
    service = RunService(db=db, user_service=UserService(db))

    # When
    result = service.get_run_steps(run_uuid=run.uuid, user=_existing_user())

    # Then
    assert {step.output for step in result.steps} == {None}
    fake_client.read_artifacts.assert_not_called()


def test_get_run_steps_reports_why_a_step_failed(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given a run whose overnight expansion failed to solve
    project = _existing_project()
    run = _existing_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    message = "Flow run encountered an exception: SolveError: solver status infeasible"
    _patch_flow_runs(
        monkeypatch,
        _fake_playbook_flow_run("FAILED", _dispatched()),
        [
            _fake_block_run(
                "expansion_overnight",
                "overnight_capacity_expansion",
                "FAILED",
                datetime(2026, 10, 2, 12, 0, tzinfo=UTC),
                message=message,
            ),
        ],
    )
    service = RunService(db=db, user_service=UserService(db))

    # When
    result = service.get_run_steps(run_uuid=run.uuid, user=_existing_user())

    # Then the failed step carries the block's own error, the others nothing
    assert [step.message for step in result.steps] == [None, message, None, None]


def test_get_run_steps_reports_a_step_that_timed_out(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given a run whose overnight expansion exceeded the block timeout
    project = _existing_project()
    run = _existing_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    _patch_flow_runs(
        monkeypatch,
        _timed_out(_fake_playbook_flow_run("FAILED", _dispatched())),
        [
            _timed_out(
                _fake_block_run(
                    "expansion_overnight",
                    "overnight_capacity_expansion",
                    "FAILED",
                    datetime(2026, 10, 2, 12, 0, tzinfo=UTC),
                )
            ),
        ],
    )
    service = RunService(db=db, user_service=UserService(db))

    # When
    result = service.get_run_steps(run_uuid=run.uuid, user=_existing_user())

    # Then the step says so itself, with Prefect's own account of it
    [timed_out_step] = [step for step in result.steps if step.name == "expansion_overnight"]
    assert timed_out_step.status == "TIMED_OUT"
    assert timed_out_step.message == "Flow run exceeded timeout of 3600 second(s)"


def test_get_run_steps_reports_a_nested_playbook_step_as_unknown(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given a run of a playbook with a step that runs another playbook
    project = _existing_project()
    run = _existing_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    playbook_doc = {
        "name": "outer",
        "steps": [
            {"id": "cluster", "block": "time_partition"},
            {
                "id": "inner",
                "playbook": {
                    "name": "inner",
                    "steps": [{"id": "dispatch", "block": "rolling_horizon_dispatch"}],
                },
            },
        ],
    }
    dispatched = {"playbook": playbook_doc, "inputs": {}}
    _patch_flow_runs(monkeypatch, _fake_playbook_flow_run("RUNNING", dispatched), [])
    service = RunService(db=db, user_service=UserService(db))

    # When
    result = service.get_run_steps(run_uuid=run.uuid, user=_existing_user())

    # Then the nested step is listed without a block, and without a status it
    # can't actually know
    assert [(step.name, step.block, step.status) for step in result.steps] == [
        ("cluster", "time_partition", "NOT_STARTED"),
        ("inner", None, "UNKNOWN"),
    ]


def test_get_run_steps_with_unknown_run_raises_404(mock_db_class) -> None:
    # Given
    db = mock_db_class(query_results={Run: None})
    service = RunService(db=db, user_service=UserService(db))

    # When/Then
    with pytest.raises(HTTPException) as exc_info:
        service.get_run_steps(run_uuid=uuid4(), user=_existing_user())
    assert exc_info.value.status_code == 404


def test_get_run_steps_rejects_non_owner(mock_db_class) -> None:
    # Given a run whose project is owned by someone other than the requesting user
    project = _existing_project(owner_id=1)
    run = _existing_run(project)
    other_user = _existing_user(user_id=2, username="mallory")
    db = mock_db_class(query_results={Run: run, Project: project})
    service = RunService(db=db, user_service=UserService(db))

    # When/Then
    with pytest.raises(AuthorizationError):
        service.get_run_steps(run_uuid=run.uuid, user=other_user)


def test_get_run_logs_returns_logs_and_status_for_a_known_run(
    monkeypatch: pytest.MonkeyPatch,
    mock_db_class,
) -> None:
    # Given
    project = _existing_project()
    user = _existing_user()
    run = _existing_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    fake_client = MagicMock(
        read_flow_run=MagicMock(return_value=_fake_flow_run("RUNNING")),
        read_logs=MagicMock(
            return_value=[SimpleNamespace(message="line 1"), SimpleNamespace(message="line 2")]
        ),
    )
    _patch_get_client(monkeypatch, fake_client)
    service = RunService(db=db, user_service=UserService(db))

    # When
    result = service.get_run_logs(run_uuid=run.uuid, user=user)

    # Then
    assert result.uuid == run.uuid
    assert result.logs == ["line 1", "line 2"]
    assert result.run_status == "RUNNING"

    # And they are the first page of the playbook's own flow run's log
    read = fake_client.read_logs.call_args.kwargs
    assert read["log_filter"].flow_run_id.any_ == [run.prefect_flow_run_id]
    assert read["limit"] == RUN_LOG_PAGE_SIZE
    assert read["offset"] == 0
    fake_client.read_flow_runs.assert_not_called()


def _patch_step_logs(monkeypatch: pytest.MonkeyPatch, block_runs: list) -> MagicMock:
    """A fake Prefect client for a running run of the library playbook with its default
    inputs, with `block_runs` dispatched and a two-line log on whichever flow run is read."""
    fake_client = _patch_flow_runs(
        monkeypatch, _fake_playbook_flow_run("RUNNING", _dispatched()), block_runs
    )
    fake_client.read_logs = MagicMock(
        return_value=[SimpleNamespace(message="line 1"), SimpleNamespace(message="line 2")]
    )
    return fake_client


def test_get_run_logs_of_a_step_returns_the_log_of_its_block_run(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given a run whose overnight expansion is running
    project = _existing_project()
    run = _existing_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    block_run = _fake_block_run(
        "expansion_overnight",
        "overnight_capacity_expansion",
        "RUNNING",
        datetime(2026, 10, 2, 12, 0, tzinfo=UTC),
    )
    fake_client = _patch_step_logs(monkeypatch, [block_run])
    service = RunService(db=db, user_service=UserService(db))

    # When
    result = service.get_run_logs(
        run_uuid=run.uuid, user=_existing_user(), step="expansion_overnight"
    )

    # Then
    assert result.uuid == run.uuid
    assert result.logs == ["line 1", "line 2"]
    assert result.run_status == "RUNNING", "the status is the run's, not the step's"
    log_filter = fake_client.read_logs.call_args.kwargs["log_filter"]
    assert log_filter.flow_run_id.any_ == [block_run.id]


def test_get_run_logs_of_a_step_run_twice_returns_the_log_of_its_latest_block_run(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given a step with two block runs, e.g. after the playbook run was retried
    project = _existing_project()
    run = _existing_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    latest = _fake_block_run(
        "expansion_overnight",
        "overnight_capacity_expansion",
        "RUNNING",
        datetime(2026, 10, 2, 13, 0, tzinfo=UTC),
    )
    earlier = _fake_block_run(
        "expansion_overnight",
        "overnight_capacity_expansion",
        "FAILED",
        datetime(2026, 10, 2, 12, 0, tzinfo=UTC),
    )
    fake_client = _patch_step_logs(monkeypatch, [latest, earlier])
    service = RunService(db=db, user_service=UserService(db))

    # When
    service.get_run_logs(run_uuid=run.uuid, user=_existing_user(), step="expansion_overnight")

    # Then
    log_filter = fake_client.read_logs.call_args.kwargs["log_filter"]
    assert log_filter.flow_run_id.any_ == [latest.id]


@pytest.mark.parametrize("step", [None, "expansion_overnight"], ids=["playbook", "step"])
def test_get_run_logs_reads_the_lines_after_the_offset(
    monkeypatch: pytest.MonkeyPatch, mock_db_class, step: str | None
) -> None:
    # Given
    project = _existing_project()
    run = _existing_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    block_run = _fake_block_run(
        "expansion_overnight",
        "overnight_capacity_expansion",
        "RUNNING",
        datetime(2026, 10, 2, 12, 0, tzinfo=UTC),
    )
    fake_client = _patch_step_logs(monkeypatch, [block_run])
    service = RunService(db=db, user_service=UserService(db))

    # When
    service.get_run_logs(run_uuid=run.uuid, user=_existing_user(), step=step, offset=200)

    # Then
    read = fake_client.read_logs.call_args.kwargs
    assert read["offset"] == 200
    assert read["limit"] == RUN_LOG_PAGE_SIZE


@pytest.mark.parametrize(
    "step",
    ["expansion_overnight", "expansion_myopic"],
    ids=["not_started", "skipped"],
)
def test_get_run_logs_of_a_step_with_no_block_run_returns_no_lines(
    monkeypatch: pytest.MonkeyPatch, mock_db_class, step: str
) -> None:
    # Given a run with nothing dispatched yet
    project = _existing_project()
    run = _existing_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    fake_client = _patch_step_logs(monkeypatch, [])
    service = RunService(db=db, user_service=UserService(db))

    # When
    result = service.get_run_logs(run_uuid=run.uuid, user=_existing_user(), step=step)

    # Then
    assert result.logs == []
    assert result.run_status == "RUNNING"
    fake_client.read_logs.assert_not_called()


def test_get_run_logs_of_a_step_the_playbook_does_not_have_raises_404(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given
    project = _existing_project()
    run = _existing_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    fake_client = _patch_step_logs(monkeypatch, [])
    service = RunService(db=db, user_service=UserService(db))

    # When/Then
    with pytest.raises(HTTPException) as exc_info:
        service.get_run_logs(run_uuid=run.uuid, user=_existing_user(), step="no_such_step")
    assert exc_info.value.status_code == 404
    assert "no_such_step" in exc_info.value.detail
    fake_client.read_logs.assert_not_called()


def test_a_run_of_a_playbook_the_library_no_longer_ships_still_reads_back(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given a run stored under a playbook name the library no longer has
    project = _existing_project()
    user = _existing_user()
    run = _existing_run(project)
    run.playbook = "cluster-expand-dispatch"
    run.settings = {"expansion_overnight": {"period": 2050}}
    assert run.playbook not in library_playbooks()
    cluster = {"name": "seg_730", "segments": 730}
    doc = {
        "name": run.playbook,
        "steps": [
            {"id": "cluster", "block": "time_partition", "with": cluster},
            {"id": "expansion_overnight", "block": "overnight_capacity_expansion"},
        ],
    }
    flow_run = _fake_playbook_flow_run("COMPLETED", {"playbook": doc, "inputs": {}})
    fake_client = _patch_flow_runs(monkeypatch, flow_run, block_runs=[])
    fake_client.read_logs = MagicMock(return_value=[SimpleNamespace(message="done")])
    monkeypatch.setattr(
        run_service_module,
        "_read_flow_runs",
        MagicMock(return_value={run.prefect_flow_run_id: flow_run}),
    )
    listing_db = mock_db_class(query_results={Run: [run], Project: project})
    listing = RunService(db=listing_db, user_service=UserService(listing_db))
    db = mock_db_class(query_results={Run: run, Project: project})
    service = RunService(db=db, user_service=UserService(db))

    # When
    listed = listing.list_runs(project.uuid, limit=10, offset=0, status_filters=None, user=user)
    got = service.get_run(run_uuid=run.uuid, user=user)
    steps = service.get_run_steps(run_uuid=run.uuid, user=user)
    logs = service.get_run_logs(run_uuid=run.uuid, user=user)

    # Then each reads the run from what it was dispatched with, not from the library
    assert [item.playbook for item in listed.items] == [run.playbook]
    assert got.playbook == run.playbook
    assert (got.inputs, got.settings) == ({}, run.settings)
    assert [step.name for step in steps.steps] == ["cluster", "expansion_overnight"]
    assert logs.logs == ["done"]


def test_get_run_logs_with_unknown_run_raises_404(mock_db_class) -> None:
    # Given
    db = mock_db_class(query_results={Run: None})
    service = RunService(db=db, user_service=UserService(db))

    # When/Then
    with pytest.raises(HTTPException) as exc_info:
        service.get_run_logs(run_uuid=uuid4(), user=_existing_user())
    assert exc_info.value.status_code == 404


def test_create_run_rejects_non_owner(monkeypatch: pytest.MonkeyPatch, mock_db_class) -> None:
    # Given a project owned by someone other than the requesting user
    project = _existing_project(owner_id=1)
    other_user = _existing_user(user_id=2, username="mallory")
    db = mock_db_class(query_results={Project: project})
    monkeypatch.setattr(run_service_module, "run_deployment", MagicMock())
    service = RunService(db=db, user_service=UserService(db))

    # When/Then
    with pytest.raises(AuthorizationError):
        service.create_run(
            project_uuid=project.uuid,
            playbook=_LIBRARY_PLAYBOOK,
            inputs={},
            settings={},
            store_url=_STORE_URL,
            revision_uuid=_REVISION_UUID,
            user=other_user,
        )


def test_list_runs_rejects_non_owner(mock_db_class) -> None:
    # Given a project owned by someone other than the requesting user
    project = _existing_project(owner_id=1)
    other_user = _existing_user(user_id=2, username="mallory")
    db = mock_db_class(query_results={Project: project})
    service = RunService(db=db, user_service=UserService(db))

    # When/Then
    with pytest.raises(AuthorizationError):
        service.list_runs(
            project_uuid=project.uuid, limit=10, offset=0, status_filters=None, user=other_user
        )


def test_get_run_summary_rejects_non_owner(mock_db_class) -> None:
    # Given a project owned by someone other than the requesting user
    project = _existing_project(owner_id=1)
    other_user = _existing_user(user_id=2, username="mallory")
    db = mock_db_class(query_results={Project: project})
    service = RunService(db=db, user_service=UserService(db))

    # When/Then
    with pytest.raises(AuthorizationError):
        service.get_run_summary(project_uuid=project.uuid, user=other_user)


def test_get_run_rejects_non_owner(mock_db_class) -> None:
    # Given a run whose project is owned by someone other than the requesting user
    project = _existing_project(owner_id=1)
    run = _existing_run(project)
    other_user = _existing_user(user_id=2, username="mallory")
    db = mock_db_class(query_results={Run: run, Project: project})
    service = RunService(db=db, user_service=UserService(db))

    # When/Then
    with pytest.raises(AuthorizationError):
        service.get_run(run_uuid=run.uuid, user=other_user)


def test_get_run_logs_rejects_non_owner(mock_db_class) -> None:
    # Given a run whose project is owned by someone other than the requesting user
    project = _existing_project(owner_id=1)
    run = _existing_run(project)
    other_user = _existing_user(user_id=2, username="mallory")
    db = mock_db_class(query_results={Run: run, Project: project})
    service = RunService(db=db, user_service=UserService(db))

    # When/Then
    with pytest.raises(AuthorizationError):
        service.get_run_logs(run_uuid=run.uuid, user=other_user)


def test_delete_flow_runs_deletes_block_runs_then_the_playbook_run(
    monkeypatch, mock_db_class
) -> None:
    # Given
    project = _existing_project()
    run = _existing_run(project)
    block_a, block_b = uuid4(), uuid4()
    client = MagicMock()
    client.read_flow_runs.return_value = [SimpleNamespace(id=block_a), SimpleNamespace(id=block_b)]
    _patch_get_client(monkeypatch, client)
    db = mock_db_class(query_results={Run: [run]})
    service = RunService(db=db, user_service=UserService(db))

    # When
    service.delete_flow_runs(project, _existing_user())

    # Then
    deleted = [call.args[0] for call in client.delete_flow_run.call_args_list]
    assert deleted == [block_a, block_b, run.prefect_flow_run_id]


def test_delete_flow_runs_skips_flow_runs_that_are_already_gone(monkeypatch, mock_db_class) -> None:
    # Given
    project = _existing_project()
    first, second = _existing_run(project), _existing_run(project)
    client = MagicMock()
    client.read_flow_runs.return_value = []
    client.delete_flow_run.side_effect = [run_service_module.ObjectNotFound(Exception()), None]
    _patch_get_client(monkeypatch, client)
    db = mock_db_class(query_results={Run: [first, second]})
    service = RunService(db=db, user_service=UserService(db))

    # When
    service.delete_flow_runs(project, _existing_user())

    # Then
    assert [call.args[0] for call in client.delete_flow_run.call_args_list] == [
        first.prefect_flow_run_id,
        second.prefect_flow_run_id,
    ]


def test_delete_flow_runs_rejects_non_owner(monkeypatch) -> None:
    # Given a project owned by someone other than the requesting user
    client = MagicMock()
    _patch_get_client(monkeypatch, client)

    # When/Then nothing is touched in Prefect
    with pytest.raises(AuthorizationError):
        RunService(db=MagicMock(), user_service=UserService(MagicMock())).delete_flow_runs(
            _existing_project(owner_id=1), _existing_user(user_id=2)
        )
    client.delete_flow_run.assert_not_called()


def _flow_run_in_state(is_final: bool | None):
    state = None if is_final is None else SimpleNamespace(is_final=lambda: is_final)
    return SimpleNamespace(state=state)


@pytest.mark.parametrize("is_final", [None, False], ids=["unknown_state", "not_final"])
def test_ensure_no_active_runs_rejects_an_active_run(monkeypatch, mock_db_class, is_final) -> None:
    # Given
    project = _existing_project()
    done, active = _existing_run(project), _existing_run(project)
    flow_runs = {
        done.prefect_flow_run_id: _flow_run_in_state(True),
        active.prefect_flow_run_id: _flow_run_in_state(is_final),
    }
    monkeypatch.setattr(run_service_module, "_read_existing_flow_runs", lambda ids: flow_runs)
    db = mock_db_class(query_results={Run: [done, active]})
    service = RunService(db=db, user_service=UserService(db))

    # When/Then
    with pytest.raises(HTTPException) as exc_info:
        service.ensure_no_active_runs(project, _existing_user())
    assert exc_info.value.status_code == 409
    assert exc_info.value.detail == "Only projects without active runs can be deleted"


def test_ensure_no_active_runs_accepts_finished_runs(monkeypatch, mock_db_class) -> None:
    # Given
    project = _existing_project()
    run = _existing_run(project)
    flow_runs = {run.prefect_flow_run_id: _flow_run_in_state(True)}
    monkeypatch.setattr(run_service_module, "_read_existing_flow_runs", lambda ids: flow_runs)
    db = mock_db_class(query_results={Run: [run]})
    service = RunService(db=db, user_service=UserService(db))

    # When/Then
    service.ensure_no_active_runs(project, _existing_user())


def _ensure_no_active_runs_with(monkeypatch, mock_db_class, flow_run_reads: dict):
    """Runs the preflight for a project with one run per key of `flow_run_reads`; each value
    is what reading that run's flow run from Prefect gives (a flow run, or an exception)."""
    project = _existing_project()
    runs = [_existing_run(project) for _ in flow_run_reads]
    outcomes = {
        run.prefect_flow_run_id: outcome
        for run, outcome in zip(runs, flow_run_reads.values(), strict=True)
    }

    def read_flow_run(flow_run_id):
        outcome = outcomes[flow_run_id]
        if isinstance(outcome, Exception):
            raise outcome
        return outcome

    client = MagicMock()
    client.read_flow_run.side_effect = read_flow_run
    _patch_get_client(monkeypatch, client)
    db = mock_db_class(query_results={Run: runs})
    RunService(db=db, user_service=UserService(db)).ensure_no_active_runs(project, _existing_user())


def _not_found() -> Exception:
    return run_service_module.ObjectNotFound(Exception())


def test_ensure_no_active_runs_skips_flow_runs_prefect_no_longer_has(
    monkeypatch, mock_db_class
) -> None:
    # When/Then a retried delete is not blocked by flow runs its earlier attempt removed
    _ensure_no_active_runs_with(
        monkeypatch, mock_db_class, {"gone": _not_found(), "done": _flow_run_in_state(True)}
    )


def test_ensure_no_active_runs_still_rejects_an_active_run_next_to_a_missing_one(
    monkeypatch, mock_db_class
) -> None:
    # When/Then
    with pytest.raises(HTTPException) as exc_info:
        _ensure_no_active_runs_with(
            monkeypatch,
            mock_db_class,
            {"gone": _not_found(), "active": _flow_run_in_state(False)},
        )
    assert exc_info.value.status_code == 409


def test_ensure_no_active_runs_rejects_a_run_with_an_unknown_state(
    monkeypatch, mock_db_class
) -> None:
    # When/Then
    with pytest.raises(HTTPException) as exc_info:
        _ensure_no_active_runs_with(
            monkeypatch, mock_db_class, {"unknown": _flow_run_in_state(None)}
        )
    assert exc_info.value.status_code == 409


def test_ensure_no_active_runs_propagates_other_prefect_errors(monkeypatch, mock_db_class) -> None:
    # When/Then an outage is not mistaken for "nothing active"
    with pytest.raises(RuntimeError, match="prefect down"):
        _ensure_no_active_runs_with(
            monkeypatch, mock_db_class, {"broken": RuntimeError("prefect down")}
        )


def test_ensure_no_active_runs_rejects_non_owner() -> None:
    # When/Then
    with pytest.raises(AuthorizationError):
        RunService(db=MagicMock(), user_service=UserService(MagicMock())).ensure_no_active_runs(
            _existing_project(owner_id=1), _existing_user(user_id=2)
        )


def _two_runs_of_one_project(monkeypatch: pytest.MonkeyPatch, mock_db_class):
    """A project with a COMPLETED and a FAILED run, newest first, and the session
    that returns them."""
    project = _existing_project()
    completed_run = _existing_run(project)
    failed_run = _existing_run(project)
    failed_run.id = 2
    failed_run.uuid = uuid4()
    failed_run.prefect_flow_run_id = uuid4()
    db = mock_db_class(query_results={Project: [project], Run: [completed_run, failed_run]})
    monkeypatch.setattr(
        run_service_module,
        "_read_flow_runs",
        MagicMock(
            return_value={
                completed_run.prefect_flow_run_id: _fake_flow_run("COMPLETED"),
                failed_run.prefect_flow_run_id: _fake_flow_run("FAILED"),
            }
        ),
    )
    return project, completed_run, failed_run, db


def test_list_user_runs_returns_the_users_runs_with_their_project_and_status(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given
    project, completed_run, failed_run, db = _two_runs_of_one_project(monkeypatch, mock_db_class)
    service = RunService(db=db, user_service=UserService(db))

    # When
    result = service.list_user_runs(user=_existing_user(), limit=5)

    # Then
    assert [(run.uuid, run.status) for run in result.items] == [
        (completed_run.uuid, "COMPLETED"),
        (failed_run.uuid, "FAILED"),
    ]
    assert [(run.project_uuid, run.project_name) for run in result.items] == [
        (project.uuid, "North Sea Wind")
    ] * 2
    assert db.last_query.limit_value == 5
    # A run lists no config and no data record: those are for its owner's own pages.
    assert set(type(result.items[0]).model_fields) == {
        "uuid",
        "project_uuid",
        "project_name",
        "playbook",
        "status",
        "created_at",
    }


def test_list_user_runs_filters_by_status_within_the_newest_runs(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given
    _, _, failed_run, db = _two_runs_of_one_project(monkeypatch, mock_db_class)
    service = RunService(db=db, user_service=UserService(db))

    # When
    result = service.list_user_runs(user=_existing_user(), limit=1, status_filters=["failed"])

    # Then: more runs than asked for were read, since the status is not in the database
    assert [run.uuid for run in result.items] == [failed_run.uuid]
    assert db.last_query.limit_value == run_service_module._USER_RUNS_STATUS_SCAN


def test_list_user_runs_is_empty_for_a_user_without_projects(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given
    db = mock_db_class(query_results={Project: [], Run: []})
    monkeypatch.setattr(run_service_module, "_read_flow_runs", MagicMock(return_value={}))
    service = RunService(db=db, user_service=UserService(db))

    # When
    result = service.list_user_runs(user=_existing_user(), limit=10)

    # Then
    assert result.items == []


def test_list_user_runs_gives_a_snapshot_run_its_recorded_status_without_prefect(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given
    project = _existing_project()
    run = _snapshot_run(project)
    db = mock_db_class(query_results={Project: [project], Run: [run]})
    _forbid_get_client(monkeypatch)
    service = RunService(db=db, user_service=UserService(db))

    # When
    result = service.list_user_runs(user=_existing_user(), limit=5)

    # Then
    assert [(item.uuid, item.status) for item in result.items] == [
        (run.uuid, EXAMPLE_RUN_SNAPSHOT["status"])
    ], "a snapshot run has no flow run, so its status comes from the snapshot"


def test_owns_run_is_true_for_the_owners_run_without_asking_prefect(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given
    project = _existing_project(owner_id=1)
    run = _existing_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    get_client = MagicMock()
    monkeypatch.setattr(run_service_module, "get_client", get_client)
    service = RunService(db=db, user_service=UserService(db))

    # When/Then
    assert service.owns_run(run.uuid, _existing_user(user_id=1)) is True
    get_client.assert_not_called()


def test_owns_run_is_false_for_someone_elses_run_and_for_an_unknown_one(mock_db_class) -> None:
    # Given
    project = _existing_project(owner_id=1)
    run = _existing_run(project)
    someone_elses = mock_db_class(query_results={Run: run, Project: project})
    unknown = mock_db_class(query_results={Run: None})

    # When/Then
    assert (
        RunService(db=someone_elses, user_service=UserService(someone_elses)).owns_run(
            run.uuid, _existing_user(user_id=2, username="mallory")
        )
        is False
    )
    assert (
        RunService(db=unknown, user_service=UserService(unknown)).owns_run(
            uuid4(), _existing_user()
        )
        is False
    )


def _snapshot_run(project: Project) -> Run:
    run = _existing_run(project)
    run.prefect_flow_run_id = None
    run.playbook = EXAMPLE_RUN["playbook"]
    run.snapshot = EXAMPLE_RUN_SNAPSHOT
    return run


def _snapshot_service(db) -> RunService:
    return RunService(
        db=db,
        storage=S3FileStorageService(client=MagicMock(), bucket=_BUCKET),
        user_service=UserService(db),
    )


def _snapshot_record(project: Project, revision: str) -> DataRecordResult:
    return DataRecordResult(
        store_url=f"s3://{_BUCKET}/{project.uuid}/{EXAMPLE_RUN['store']}",
        revision_uuid=UUID(revision),
    )


def test_a_snapshot_run_reads_back_as_recorded_without_prefect(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given
    project = _existing_project()
    user = _existing_user()
    run = _snapshot_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    _forbid_get_client(monkeypatch)
    service = _snapshot_service(db)

    # When
    result = service.get_run(run_uuid=run.uuid, user=user)
    steps = service.get_run_steps(run_uuid=run.uuid, user=user)
    logs = service.get_run_logs(run_uuid=run.uuid, user=user)

    # Then
    assert result == GetRunResult(
        uuid=run.uuid,
        project_uuid=project.uuid,
        playbook=EXAMPLE_RUN["playbook"],
        inputs=run.inputs,
        settings=run.settings,
        data_record=_snapshot_record(project, EXAMPLE_RUN["revision"]),
        debug=False,
        status="COMPLETED",
        created_at=run.created_at,
    )
    assert steps.run_status == logs.run_status == "COMPLETED"
    assert [step.name for step in steps.steps] == [step["name"] for step in EXAMPLE_RUN["steps"]]
    assert [step.output for step in steps.steps] == [
        None if step["output"] is None else _snapshot_record(project, step["output"])
        for step in EXAMPLE_RUN["steps"]
    ], "each step's output is a revision of the project's copy of the store"
    assert logs.logs == EXAMPLE_RUN["logs"]


def _snapshot_step_logs(name: str) -> list[str]:
    return next(step["logs"] for step in EXAMPLE_RUN["steps"] if step["name"] == name)


@pytest.mark.parametrize(
    ("step", "offset", "expected"),
    [
        (None, 0, EXAMPLE_RUN["logs"]),
        ("dispatch", 0, _snapshot_step_logs("dispatch")[:RUN_LOG_PAGE_SIZE]),
        ("dispatch", 130, _snapshot_step_logs("dispatch")[130 : 130 + RUN_LOG_PAGE_SIZE]),
        ("expansion_myopic", 0, []),
    ],
    ids=["playbook", "step", "step-after-offset", "skipped-step"],
)
def test_a_snapshot_run_pages_the_recorded_log_of_the_run_or_a_step(
    monkeypatch: pytest.MonkeyPatch, mock_db_class, step, offset, expected
) -> None:
    # Given
    project = _existing_project()
    run = _snapshot_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    _forbid_get_client(monkeypatch)

    # When
    result = _snapshot_service(db).get_run_logs(
        run_uuid=run.uuid, user=_existing_user(), step=step, offset=offset
    )

    # Then
    assert result.logs == expected
    assert result.run_status == "COMPLETED"


def test_a_snapshot_run_log_of_a_step_it_does_not_have_raises_404(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given
    project = _existing_project()
    run = _snapshot_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    _forbid_get_client(monkeypatch)

    # When / Then
    with pytest.raises(HTTPException) as raised:
        _snapshot_service(db).get_run_logs(
            run_uuid=run.uuid, user=_existing_user(), step="no_such_step"
        )
    assert raised.value.status_code == 404


@pytest.mark.parametrize(
    "operation",
    [
        lambda service, project, user: service.list_runs(project.uuid, 10, 0, None, user),
        lambda service, project, user: service.get_run_summary(project.uuid, user),
        lambda service, project, user: service.ensure_no_active_runs(project, user),
        lambda service, project, user: service.delete_flow_runs(project, user),
    ],
    ids=["list_runs", "get_run_summary", "ensure_no_active_runs", "delete_flow_runs"],
)
def test_project_operations_leave_a_snapshot_run_out_of_prefect(
    monkeypatch: pytest.MonkeyPatch, mock_db_class, operation
) -> None:
    # Given a project whose only run is a snapshot
    project = _existing_project()
    db = mock_db_class(query_results={Project: project, Run: [_snapshot_run(project)]})
    _forbid_get_client(monkeypatch)

    # When / Then
    operation(_snapshot_service(db), project, _existing_user())


def test_list_runs_mixes_snapshot_runs_with_runs_read_from_prefect(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given
    project = _existing_project()
    snapshot_run = _snapshot_run(project)
    prefect_run = _existing_run(project)
    db = mock_db_class(query_results={Project: project, Run: [snapshot_run, prefect_run]})
    client = MagicMock(read_flow_run=MagicMock(return_value=_fake_flow_run("RUNNING")))
    _patch_get_client(monkeypatch, client)

    # When
    result = _snapshot_service(db).list_runs(project.uuid, 10, 0, None, _existing_user())

    # Then
    assert [run.uuid for run in result.items] == [snapshot_run.uuid, prefect_run.uuid]
    assert [run.status for run in result.items] == ["COMPLETED", "RUNNING"]
    assert [run.data_record for run in result.items] == [
        _snapshot_record(project, EXAMPLE_RUN["revision"]),
        DataRecordResult(store_url=_STORE_URL, revision_uuid=_REVISION_UUID),
    ]
    assert result.summary.statuses == {"COMPLETED": 1, "RUNNING": 1}
    client.read_flow_run.assert_called_once_with(prefect_run.prefect_flow_run_id)


def _flow_run_with(state: State):
    """A fake playbook flow run in a real Prefect state, as `cancel_run` reads its type."""
    flow_run = _fake_flow_run(state.type.value)
    flow_run.state = state
    return flow_run


def _cancelling_service(monkeypatch: pytest.MonkeyPatch, mock_db_class, *states: State):
    """A service, one of its user's runs and the fake Prefect client. Each read of the
    run's flow run finds it in the next of `states`."""
    project = _existing_project()
    run = _existing_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    client = MagicMock()
    client.read_flow_run.side_effect = [_flow_run_with(state) for state in states]
    _patch_get_client(monkeypatch, client)
    return RunService(db=db, user_service=UserService(db)), run, client


@pytest.mark.parametrize(
    ("before", "after", "expected"),
    [
        (Running(), Cancelling(), "CANCELLING"),
        (Pending(), Cancelling(), "CANCELLING"),
        (Scheduled(), Cancelled(), "CANCELLED"),
    ],
    ids=["running", "claimed", "queued"],
)
def test_cancel_run_asks_prefect_to_cancel_an_active_run(
    monkeypatch: pytest.MonkeyPatch, mock_db_class, before, after, expected
) -> None:
    # Given
    service, run, client = _cancelling_service(monkeypatch, mock_db_class, before, after)

    # When
    result = service.cancel_run(run.uuid, _existing_user())

    # Then
    [call] = client.set_flow_run_state.call_args_list
    flow_run_id, state = call.args
    assert flow_run_id == run.prefect_flow_run_id
    assert state.type.value == "CANCELLING", "the worker ends the run, not the backend"
    assert call.kwargs == {}, "the state is not forced past Prefect's own rules"
    assert result.uuid == run.uuid
    assert result.status == expected


def test_cancel_run_leaves_a_run_that_is_already_cancelling(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given
    service, run, client = _cancelling_service(monkeypatch, mock_db_class, Cancelling())

    # When
    result = service.cancel_run(run.uuid, _existing_user())

    # Then
    client.set_flow_run_state.assert_not_called()
    assert result.status == "CANCELLING"


@pytest.mark.parametrize(
    ("state", "status"),
    [
        (Completed(), "COMPLETED"),
        (Cancelled(), "CANCELLED"),
        (Failed(name=TIMED_OUT_STATE_NAME), "TIMED_OUT"),
    ],
    ids=["completed", "cancelled", "timed_out"],
)
def test_cancel_run_refuses_a_finished_run(
    monkeypatch: pytest.MonkeyPatch, mock_db_class, state, status
) -> None:
    # Given
    service, run, client = _cancelling_service(monkeypatch, mock_db_class, state)

    # When/Then
    with pytest.raises(HTTPException) as exc_info:
        service.cancel_run(run.uuid, _existing_user())
    assert exc_info.value.status_code == 409
    assert exc_info.value.detail == (
        f"The run has already finished ({status}), so it cannot be stopped"
    )
    client.set_flow_run_state.assert_not_called()


def test_cancel_run_refuses_a_run_that_finishes_before_prefect_cancels_it(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given a run that completes between the read of its state and the request
    service, run, _client = _cancelling_service(monkeypatch, mock_db_class, Running(), Completed())

    # When/Then
    with pytest.raises(HTTPException) as exc_info:
        service.cancel_run(run.uuid, _existing_user())
    assert exc_info.value.status_code == 409


def test_cancel_run_reports_a_run_prefect_did_not_cancel(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given
    service, run, _client = _cancelling_service(monkeypatch, mock_db_class, Running(), Running())

    # When/Then
    with pytest.raises(HTTPException) as exc_info:
        service.cancel_run(run.uuid, _existing_user())
    assert exc_info.value.status_code == 502
    assert exc_info.value.detail == "Prefect did not cancel the run, which is still RUNNING"


def test_cancel_run_refuses_a_snapshot_run_without_prefect(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given
    project = _existing_project()
    run = _snapshot_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    _forbid_get_client(monkeypatch)

    # When/Then
    with pytest.raises(HTTPException) as exc_info:
        _snapshot_service(db).cancel_run(run.uuid, _existing_user())
    assert exc_info.value.status_code == 409


def test_cancel_run_rejects_non_owner(monkeypatch: pytest.MonkeyPatch, mock_db_class) -> None:
    # Given a run in a project owned by someone other than the requesting user
    project = _existing_project(owner_id=1)
    run = _existing_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    _forbid_get_client(monkeypatch)

    # When/Then nothing is touched in Prefect
    with pytest.raises(AuthorizationError):
        RunService(db=db, user_service=UserService(db)).cancel_run(
            run.uuid, _existing_user(user_id=2)
        )


def test_cancel_run_with_unknown_run_raises_404(mock_db_class) -> None:
    # Given
    db = mock_db_class(query_results={Run: None})

    # When/Then
    with pytest.raises(HTTPException) as exc_info:
        RunService(db=db, user_service=UserService(db)).cancel_run(uuid4(), _existing_user())
    assert exc_info.value.status_code == 404


_DISPATCH_PLAYBOOK = "capacity-expansion-plus-dispatch"
_PUBLISH_STARTED = datetime(2026, 10, 2, 12, 0, tzinfo=UTC)
_NO_RESULT_RUN_STEPS = {"cluster": "time_partition"}


class _FakeStorage:
    """The storage of a project: every revision has a manifest but those in `missing`."""

    bucket = _BUCKET

    def __init__(self, missing: frozenset[str] = frozenset()) -> None:
        self.missing = missing

    def file_exists(self, project_uuid: UUID, filename: str) -> bool:
        return not any(revision in filename for revision in self.missing)


class _FakeStoreService:
    """The one store `store`, with `file` as its `store.json` and `meta_kinds` as the
    `manta.kind` of its revisions."""

    def __init__(self, file: dict | None, meta_kinds: dict[str, str]) -> None:
        self.file = None if file is None else StoreFile.model_validate(file)
        self.meta_kinds = meta_kinds

    def store_file(self, project_uuid: UUID, store: str) -> StoreFile | None:
        return self.file

    def list_revisions(self, project_uuid: UUID, store: str, user):
        return SimpleNamespace(
            references=[
                SimpleNamespace(
                    name=name,
                    kind=reference.kind or self.meta_kinds.get(str(reference.revision)),
                )
                for name, reference in self.file.references.items()
            ]
        )


class _FakeReferenceService:
    def __init__(self, extra: dict | None = None) -> None:
        self.calls: list[tuple[UUID, str, dict]] = []
        self.extra = extra or {}

    def add_references(self, project_uuid: UUID, store: str, references: dict) -> dict:
        self.calls.append((project_uuid, store, references))
        return {**references, **self.extra}


def _store_json(scenario_revision: UUID, **extra_references: dict) -> dict:
    return {
        "label": "Store",
        "references": {
            "base": {"revision": str(_REVISION_UUID), "label": "Base case"},
            "base/other": {"revision": str(scenario_revision), "label": "Other", "base": "base"},
            **extra_references,
        },
    }


class _PublishingService:
    """A RunService over a fake storage, publishing into fake reference and store services."""

    def __init__(
        self,
        db,
        store_file: dict | None,
        meta_kinds: dict[str, str] | None = None,
        missing: frozenset[str] = frozenset(),
        extra: dict | None = None,
    ) -> None:
        self.service = RunService(
            db=db, storage=_FakeStorage(missing), user_service=UserService(db)
        )
        self.references = _FakeReferenceService(extra)
        self.stores = _FakeStoreService(store_file, meta_kinds or {})

    def publish_results(self, project_uuid: UUID, run_uuid: UUID, user):
        return self.service.publish_results(
            project_uuid, run_uuid, user=user, store_files=self.references, stores=self.stores
        )


def _publishing_service(
    db, store_file: dict | None, **kwargs
) -> tuple[_PublishingService, _FakeReferenceService]:
    service = _PublishingService(db, store_file, **kwargs)
    return service, service.references


def _publish_setup(monkeypatch, mock_db_class, state_type: str, steps: dict, store_url=None):
    """A run of the dispatch playbook whose input revision is `_REVISION_UUID`, with a
    block run per `steps` entry (step name -> (block, state))."""
    project = _existing_project()
    run = _existing_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    flow_run = _fake_playbook_flow_run(state_type, _dispatched_playbook(_DISPATCH_PLAYBOOK))
    flow_run.parameters["revision"]["store"] = store_url or _store_url(project)
    block_runs = [
        _fake_block_run(step, block, state, _PUBLISH_STARTED)
        for step, (block, state) in steps.items()
    ]
    artifacts = [
        _fake_output_artifact(block_run, {"store": _store_url(project), "id": str(uuid4())})
        for block_run in block_runs
        if block_run.state.type.value == "COMPLETED"
    ]
    client = _patch_flow_runs(monkeypatch, flow_run, block_runs, artifacts)
    return project, run, db, client, block_runs, artifacts


def _dispatched_playbook(name: str) -> dict:
    playbook = _library_playbook_service().run_playbook(name, {})
    return {
        "playbook": playbook.to_doc().model_dump(mode="json", by_alias=True, exclude_unset=True),
        "inputs": {},
    }


_ALL_STEPS = {
    "cluster": ("time_partition", "COMPLETED"),
    "expansion_overnight": ("overnight_capacity_expansion", "COMPLETED"),
    "dispatch": ("rolling_horizon_dispatch", "COMPLETED"),
}


def test_publish_results_adds_a_reference_for_each_completed_result_step(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given a completed run with a clustering, an expansion and a dispatch step
    project, run, db, _client, block_runs, artifacts = _publish_setup(
        monkeypatch, mock_db_class, "COMPLETED", _ALL_STEPS
    )
    service, references = _publishing_service(db, _store_json(uuid4()))

    # When
    result = service.publish_results(project.uuid, run.uuid, user=_existing_user())

    # Then both result steps are added in one call, and the clustering step is not
    short = run.uuid.hex[:8]
    [(project_uuid, store, added)] = references.calls
    assert (project_uuid, store) == (project.uuid, "store")
    assert list(added) == [f"base/expansion_overnight-{short}", f"base/dispatch-{short}"]
    outputs = {a.flow_run_id: UUID(json.loads(a.data)[0]["id"]) for a in artifacts}
    overnight = added[f"base/expansion_overnight-{short}"]
    assert overnight.revision == outputs[block_runs[1].id]
    assert overnight.label == f"Base case: Overnight capacity expansion (run {short})"
    assert overnight.base == "base"
    assert (overnight.kind, overnight.run, overnight.step) == (
        "result",
        run.uuid,
        "expansion_overnight",
    )
    dispatch = added[f"base/dispatch-{short}"]
    assert dispatch.label == f"Base case: Rolling horizon dispatch (run {short})"
    assert dispatch.step == "dispatch"
    assert [(r.name, r.revision, r.step) for r in result.results] == [
        (name, ref.revision, ref.step) for name, ref in added.items()
    ]


def test_publish_results_skips_steps_that_did_not_complete(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given a completed run whose dispatch step failed
    steps = {**_ALL_STEPS, "dispatch": ("rolling_horizon_dispatch", "FAILED")}
    project, run, db, *_ = _publish_setup(monkeypatch, mock_db_class, "COMPLETED", steps)
    service, references = _publishing_service(db, _store_json(uuid4()))

    # When
    result = service.publish_results(project.uuid, run.uuid, user=_existing_user())

    # Then only the expansion is published
    assert [r.step for r in result.results] == ["expansion_overnight"]


def test_publish_results_is_a_no_op_when_the_store_has_the_run_results(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given a store that already holds a reference of this run
    project, run, db, client, *_ = _publish_setup(
        monkeypatch, mock_db_class, "COMPLETED", _ALL_STEPS
    )
    existing = {
        "revision": str(uuid4()),
        "label": "Base case: Overnight capacity expansion",
        "base": "base",
        "kind": "result",
        "run": str(run.uuid),
        "step": "expansion_overnight",
    }
    service, references = _publishing_service(
        db, _store_json(uuid4(), **{"base/expansion_overnight-x": existing})
    )

    # When
    result = service.publish_results(project.uuid, run.uuid, user=_existing_user())

    # Then it returns that reference, writes nothing and reads no block runs or outputs
    assert [(r.name, str(r.revision)) for r in result.results] == [
        ("base/expansion_overnight-x", existing["revision"])
    ]
    assert references.calls == [], "nothing is written for a run already published"
    client.read_flow_runs.assert_not_called()
    client.read_artifacts.assert_not_called()


def test_publish_results_refuses_a_run_that_is_not_completed(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given a run that is still running
    project, run, db, *_ = _publish_setup(monkeypatch, mock_db_class, "RUNNING", _ALL_STEPS)
    service, references = _publishing_service(db, _store_json(uuid4()))

    # When / Then
    with pytest.raises(HTTPException) as exc_info:
        service.publish_results(project.uuid, run.uuid, user=_existing_user())
    assert exc_info.value.status_code == 409
    assert references.calls == []


def test_publish_results_refuses_a_run_whose_input_is_not_a_scenario(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given a store in which no scenario reference points to the run's input revision
    project, run, db, *_ = _publish_setup(monkeypatch, mock_db_class, "COMPLETED", _ALL_STEPS)
    store = _store_json(uuid4())
    store["references"]["base"]["revision"] = str(uuid4())
    service, references = _publishing_service(db, store)

    # When / Then
    with pytest.raises(HTTPException) as exc_info:
        service.publish_results(project.uuid, run.uuid, user=_existing_user())
    assert exc_info.value.status_code == 409
    assert references.calls == []


def test_publish_results_names_the_scenario_the_run_started_from(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given a run that started from the revision of a scenario other than the root
    project, run, db, *_ = _publish_setup(monkeypatch, mock_db_class, "COMPLETED", _ALL_STEPS)
    store = _store_json(_REVISION_UUID)
    store["references"]["base"]["revision"] = str(uuid4())
    service, references = _publishing_service(db, store)

    # When
    result = service.publish_results(project.uuid, run.uuid, user=_existing_user())

    # Then the results are based on that scenario and labelled after it
    assert {r.base for r in result.results} == {"base/other"}
    assert result.results[0].name.startswith("base/other/expansion_overnight-")
    assert result.results[0].label.startswith("Other: ")


def test_publish_results_of_a_snapshot_run_is_empty_without_prefect(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given
    project = _existing_project()
    run = _snapshot_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    _forbid_get_client(monkeypatch)
    service, references = _publishing_service(db, None)

    # When
    result = service.publish_results(project.uuid, run.uuid, user=_existing_user())

    # Then
    assert result.results == []
    assert references.calls == []


def test_publish_results_rejects_non_owner(mock_db_class) -> None:
    # Given a run of another user's project
    project = _existing_project(owner_id=2)
    run = _existing_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    service, _references = _publishing_service(db, None)

    # When / Then
    with pytest.raises(HTTPException) as exc_info:
        service.publish_results(project.uuid, run.uuid, user=_existing_user(user_id=1))
    assert exc_info.value.status_code == 403


def test_publish_results_with_unknown_run_raises_404(mock_db_class) -> None:
    db = mock_db_class(query_results={})
    service, _references = _publishing_service(db, None)

    with pytest.raises(HTTPException) as exc_info:
        service.publish_results(uuid4(), uuid4(), user=_existing_user())
    assert exc_info.value.status_code == 404


def test_publish_results_skips_an_output_in_another_store(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given a dispatch step whose output was committed to a store other than the input's
    project, run, db, _client, block_runs, artifacts = _publish_setup(
        monkeypatch, mock_db_class, "COMPLETED", _ALL_STEPS
    )
    artifacts[-1].data = json.dumps([{"store": f"{_store_url(project)}-other", "id": str(uuid4())}])
    service, references = _publishing_service(db, _store_json(uuid4()))

    # When
    result = service.publish_results(project.uuid, run.uuid, user=_existing_user())

    # Then only the output in the input store is published
    assert [r.step for r in result.results] == ["expansion_overnight"]


def test_publish_results_skips_an_output_whose_revision_is_not_in_the_store(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given a dispatch step whose output revision has no manifest in the store
    project, run, db, _client, block_runs, artifacts = _publish_setup(
        monkeypatch, mock_db_class, "COMPLETED", _ALL_STEPS
    )
    missing = json.loads(artifacts[-1].data)[0]["id"]
    service, references = _publishing_service(
        db, _store_json(uuid4()), missing=frozenset({missing})
    )

    # When
    result = service.publish_results(project.uuid, run.uuid, user=_existing_user())

    # Then it is not published
    assert [r.step for r in result.results] == ["expansion_overnight"]


def test_publish_results_does_not_take_a_seeded_result_for_the_scenario(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given a seeded result reference, kind only in its revision's metadata, that shares the
    # run's input revision and sorts before the scenario
    project, run, db, *_ = _publish_setup(monkeypatch, mock_db_class, "COMPLETED", _ALL_STEPS)
    store = _store_json(_REVISION_UUID)
    store["references"]["base"]["revision"] = str(uuid4())
    store["references"]["base/overnight"] = {
        "revision": str(_REVISION_UUID),
        "label": "Overnight",
        "base": "base",
    }
    service, references = _publishing_service(db, store, meta_kinds={str(_REVISION_UUID): "result"})

    # When / Then no scenario shares the revision
    with pytest.raises(HTTPException) as exc_info:
        service.publish_results(project.uuid, run.uuid, user=_existing_user())
    assert exc_info.value.status_code == 409
    assert references.calls == []


def test_publish_results_chooses_the_root_scenario_then_the_first_name(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given scenarios sharing the run's input revision
    project, run, db, *_ = _publish_setup(monkeypatch, mock_db_class, "COMPLETED", _ALL_STEPS)
    store = _store_json(_REVISION_UUID)
    store["references"]["base/a"] = {"revision": str(_REVISION_UUID), "label": "A", "base": "base"}
    service, _references = _publishing_service(db, store)

    # When / Then the root wins
    result = service.publish_results(project.uuid, run.uuid, user=_existing_user())
    assert {r.base for r in result.results} == {"base"}

    # And without the root, the alphabetically first name
    del store["references"]["base"]
    service, _references = _publishing_service(db, store)
    result = service.publish_results(project.uuid, run.uuid, user=_existing_user())
    assert {r.base for r in result.results} == {"base/a"}


def test_publish_results_returns_only_the_references_of_the_run(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given a name collision: the store returns another run's reference under a requested name
    project, run, db, *_ = _publish_setup(monkeypatch, mock_db_class, "COMPLETED", _ALL_STEPS)
    short = run.uuid.hex[:8]
    foreign = StoreReference(revision=uuid4(), label="Other run", kind="result", run=uuid4())
    service, _references = _publishing_service(
        db, _store_json(uuid4()), extra={f"base/dispatch-{short}": foreign}
    )

    # When
    result = service.publish_results(project.uuid, run.uuid, user=_existing_user())

    # Then
    assert [r.step for r in result.results] == ["expansion_overnight"]


def test_publish_results_of_a_run_of_another_project_raises_404(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given a run that belongs to a different project than the one in the path
    project, run, db, *_ = _publish_setup(monkeypatch, mock_db_class, "COMPLETED", _ALL_STEPS)
    service, references = _publishing_service(db, _store_json(uuid4()))

    # When / Then
    with pytest.raises(HTTPException) as exc_info:
        service.publish_results(uuid4(), run.uuid, user=_existing_user())
    assert exc_info.value.status_code == 404
    assert references.calls == []


def test_publish_results_uses_the_latest_block_run_of_a_retried_step(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given a step with a failed block run, then a completed one after a retry
    project, run, db, *_ = _publish_setup(monkeypatch, mock_db_class, "COMPLETED", _ALL_STEPS)
    flow_run = _fake_playbook_flow_run("COMPLETED", _dispatched_playbook(_DISPATCH_PLAYBOOK))
    flow_run.parameters["revision"]["store"] = _store_url(project)
    failed = _fake_block_run(
        "dispatch", "rolling_horizon_dispatch", "FAILED", _PUBLISH_STARTED - timedelta(hours=1)
    )
    retried = _fake_block_run("dispatch", "rolling_horizon_dispatch", "COMPLETED", _PUBLISH_STARTED)
    output = {"store": _store_url(project), "id": str(uuid4())}
    _patch_flow_runs(
        monkeypatch, flow_run, [retried, failed], [_fake_output_artifact(retried, output)]
    )
    service, _references = _publishing_service(db, _store_json(uuid4()))

    # When
    result = service.publish_results(project.uuid, run.uuid, user=_existing_user())

    # Then the retried run's output is the result
    assert [(r.step, str(r.revision)) for r in result.results] == [("dispatch", output["id"])]


def test_publish_results_of_a_run_prefect_no_longer_has_raises_404(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given
    project, run, db, client, *_ = _publish_setup(
        monkeypatch, mock_db_class, "COMPLETED", _ALL_STEPS
    )
    client.read_flow_run.side_effect = _not_found()
    service, _references = _publishing_service(db, _store_json(uuid4()))

    # When / Then
    with pytest.raises(HTTPException) as exc_info:
        service.publish_results(project.uuid, run.uuid, user=_existing_user())
    assert exc_info.value.status_code == 404


_DEBUG_STEP = "expansion_overnight"
_DEBUG_FILES = {
    "model.log.gz": gzip.compress(b"Running HiGHS 1.11.0\nModel status: Infeasible\n"),
    "model.lp.gz": gzip.compress(b"\\ LP format\nminimize\n obj: x\nend\n"),
    "period_2050.lp.gz": gzip.compress(b"\\ LP format\nminimize\n obj: y\nend\n"),
}
"""The files the overnight expansion of `_debug_run` keeps in debug, by name."""
_DEBUG_OWNER = _existing_user()
"""The owner of the run of `_debug_run`, a registered user in its database."""


def _patch_s3_objects(mock_s3_client, objects: dict[str, bytes]) -> None:
    """S3 holding `objects`, by key, as `get_object` and `list_objects_v2` serve them."""

    def get_object(**request: str) -> dict:
        data = objects[request["Key"]]
        body = StreamingBody(BytesIO(data), len(data))
        return {"ContentLength": len(data), "LastModified": datetime.now(UTC), "Body": body}

    def paginate(**request: str) -> list[dict]:
        contents = [
            {"Key": key, "Size": len(data), "LastModified": datetime.now(UTC)}
            for key, data in objects.items()
            if key.startswith(request["Prefix"])
        ]
        return [{"Contents": contents}]

    mock_s3_client.get_object.side_effect = get_object
    mock_s3_client.get_paginator.return_value.paginate.side_effect = paginate


def _debug_run(
    monkeypatch: pytest.MonkeyPatch,
    mock_db_class,
    mock_s3_client,
    key: str = OUTPUT_ARTIFACT_KEY,
    kept: bool = True,
    store_url: str | None = None,
    named: str | None = None,
) -> tuple[RunService, Run, Project]:
    """A run whose overnight expansion published a revision under the artifact `key`.
    With `kept`, the revision's meta names the folder of `_DEBUG_FILES`, or `named`
    instead where given. The folder and the files are there either way, next to a file
    of the revision itself."""
    project = _existing_project()
    run = _existing_run(project)
    owner = User(id=_DEBUG_OWNER.id, uuid=_DEBUG_OWNER.uuid, username=_DEBUG_OWNER.username)
    db = mock_db_class(query_results={Run: run, Project: project, User: owner})
    state = "COMPLETED" if key == OUTPUT_ARTIFACT_KEY else "FAILED"
    block_run = _fake_block_run(
        _DEBUG_STEP, "overnight_capacity_expansion", state, datetime(2026, 12, 8, tzinfo=UTC)
    )
    revision = uuid4()
    record = {"store": store_url or _store_url(project), "id": str(revision)}
    _patch_flow_runs(
        monkeypatch,
        _fake_playbook_flow_run(state, _dispatched()),
        [block_run],
        [_fake_output_artifact(block_run, record, key)],
    )
    layer = f"{project.uuid}/store/layers/{revision}"
    folder = f"layers/{revision}/debug/{_DEBUG_STEP}/20261208T120000Z/"
    meta = {DEBUG_FILES_META: named or folder} if kept else {}
    manifest = {"id": str(revision), "meta": meta}
    _patch_s3_objects(
        mock_s3_client,
        {
            f"{layer}/manifest.json": json.dumps(manifest).encode(),
            f"{layer}/attributes/p_nom.parquet": b"PAR1",
            **{f"{project.uuid}/store/{folder}{name}": data for name, data in _DEBUG_FILES.items()},
        },
    )
    return _dispatching_service(db, mock_s3_client), run, project


@pytest.mark.parametrize(
    "key", [OUTPUT_ARTIFACT_KEY, DEBUG_ARTIFACT_KEY], ids=["completed", "solve_failed"]
)
def test_get_run_debug_files_lists_the_files_a_step_kept(
    monkeypatch: pytest.MonkeyPatch, mock_db_class, mock_s3_client, key: str
) -> None:
    # Given
    service, run, _ = _debug_run(monkeypatch, mock_db_class, mock_s3_client, key=key)

    # When
    result = service.get_run_debug_files(run.uuid, _DEBUG_STEP, user=_existing_user())

    # Then
    assert (result.uuid, result.step) == (run.uuid, _DEBUG_STEP)
    assert [(file.name, file.size) for file in result.files] == [
        (name, len(data)) for name, data in sorted(_DEBUG_FILES.items())
    ], "only the files of the folder the meta names, by name"


@pytest.mark.parametrize(
    ("step", "kept"),
    [(_DEBUG_STEP, False), ("cluster", True), ("expansion_myopic", True)],
    ids=["not_in_debug", "not_started", "skipped"],
)
def test_get_run_debug_files_of_a_step_that_kept_none_is_empty(
    monkeypatch: pytest.MonkeyPatch, mock_db_class, mock_s3_client, step: str, kept: bool
) -> None:
    # Given
    service, run, _ = _debug_run(monkeypatch, mock_db_class, mock_s3_client, kept=kept)

    # When
    result = service.get_run_debug_files(run.uuid, step, user=_existing_user())

    # Then
    assert result.files == []


def test_get_run_debug_files_refuses_a_revision_outside_the_projects_storage(
    monkeypatch: pytest.MonkeyPatch, mock_db_class, mock_s3_client
) -> None:
    # Given a step whose revision names another project's store
    service, run, _ = _debug_run(monkeypatch, mock_db_class, mock_s3_client, store_url=_STORE_URL)

    # When / Then
    with pytest.raises(AuthorizationError):
        service.get_run_debug_files(run.uuid, _DEBUG_STEP, user=_existing_user())
    mock_s3_client.get_object.assert_not_called()


@pytest.mark.parametrize(
    "folder",
    ["debug/expansion_overnight/", "layers/x/debug", "layers/x/../../../other/", "/layers/x/"],
    ids=["outside_layers", "not_a_folder", "climbs_out", "absolute"],
)
def test_get_run_debug_files_refuses_a_manifest_naming_a_folder_outside_the_layers(
    monkeypatch: pytest.MonkeyPatch, mock_db_class, mock_s3_client, folder: str
) -> None:
    # Given a manifest whose meta names `folder` instead of the folder of the kept files
    service, run, _ = _debug_run(monkeypatch, mock_db_class, mock_s3_client, named=folder)

    # When / Then
    with pytest.raises(HTTPException) as raised:
        service.get_run_debug_files(run.uuid, _DEBUG_STEP, user=_existing_user())
    assert raised.value.status_code == 409
    assert "not a folder within the store's layers" in raised.value.detail
    mock_s3_client.get_paginator.assert_not_called()


@pytest.mark.parametrize(
    ("name", "kept"),
    [
        ("model.mps.gz", True),
        ("../../attributes/p_nom.parquet", True),
        ("model.lp.gz", False),
        (None, False),
    ],
    ids=["unlisted", "path_out_of_the_folder", "step_not_in_debug", "all_of_a_step_not_in_debug"],
)
def test_create_debug_files_link_for_a_file_not_listed_raises_404(
    monkeypatch: pytest.MonkeyPatch, mock_db_class, mock_s3_client, name: str | None, kept: bool
) -> None:
    # Given
    service, run, _ = _debug_run(monkeypatch, mock_db_class, mock_s3_client, kept=kept)

    # When / Then
    with pytest.raises(HTTPException) as raised:
        service.create_debug_files_link(run.uuid, _DEBUG_STEP, name, user=_existing_user())
    assert raised.value.status_code == 404
    read_keys = [call.kwargs["Key"] for call in mock_s3_client.get_object.call_args_list]
    assert all(key.endswith("manifest.json") for key in read_keys), "only the manifest is read"


_DEBUG_FILE_OPERATIONS = [
    lambda service, run_uuid, step, user: service.get_run_debug_files(run_uuid, step, user=user),
    lambda service, run_uuid, step, user: service.create_debug_files_link(
        run_uuid, step, "model.lp.gz", user=user
    ),
    lambda service, run_uuid, step, user: service.create_debug_files_link(
        run_uuid, step, None, user=user
    ),
]
_DEBUG_FILE_OPERATION_IDS = ["list", "link_one", "link_all"]


@pytest.mark.parametrize("operation", _DEBUG_FILE_OPERATIONS, ids=_DEBUG_FILE_OPERATION_IDS)
def test_debug_files_of_a_step_the_playbook_does_not_have_raise_404(
    monkeypatch: pytest.MonkeyPatch, mock_db_class, mock_s3_client, operation
) -> None:
    # Given
    service, run, _ = _debug_run(monkeypatch, mock_db_class, mock_s3_client)

    # When / Then
    with pytest.raises(HTTPException) as raised:
        operation(service, run.uuid, "no_such_step", _existing_user())
    assert raised.value.status_code == 404
    assert "no_such_step" in raised.value.detail


@pytest.mark.parametrize("operation", _DEBUG_FILE_OPERATIONS, ids=_DEBUG_FILE_OPERATION_IDS)
def test_debug_files_reject_non_owner(
    monkeypatch: pytest.MonkeyPatch, mock_db_class, mock_s3_client, operation
) -> None:
    # Given
    service, run, _ = _debug_run(monkeypatch, mock_db_class, mock_s3_client)

    # When / Then
    with pytest.raises(AuthorizationError):
        operation(service, run.uuid, _DEBUG_STEP, _existing_user(user_id=2, username="mallory"))
    mock_s3_client.get_object.assert_not_called()


def test_a_snapshot_run_lists_no_debug_files_and_404s_a_step_it_does_not_have(
    monkeypatch: pytest.MonkeyPatch, mock_db_class
) -> None:
    # Given
    project = _existing_project()
    run = _snapshot_run(project)
    db = mock_db_class(query_results={Run: run, Project: project})
    _forbid_get_client(monkeypatch)
    service = _snapshot_service(db)

    # When
    result = service.get_run_debug_files(run.uuid, "dispatch", user=_existing_user())
    with pytest.raises(HTTPException) as raised:
        service.get_run_debug_files(run.uuid, "no_such_step", user=_existing_user())

    # Then
    assert result.files == [], "a snapshot run keeps no debug files"
    assert raised.value.status_code == 404, "a step the run lacks is a 404, as for its logs"


def _debug_download_client(
    monkeypatch: pytest.MonkeyPatch, mock_db_class, mock_s3_client
) -> tuple[TestClient, Run]:
    """A client of the run routes over `_debug_run`, signed in as its owner."""
    service, run, _ = _debug_run(monkeypatch, mock_db_class, mock_s3_client)
    app = FastAPI()
    app.include_router(run_router)
    app.include_router(debug_download_router)
    app.dependency_overrides[RunService] = lambda: service
    app.dependency_overrides[authenticated_user] = lambda: _DEBUG_OWNER
    return TestClient(app), run


def _debug_files_link(client: TestClient, run: Run, name: str | None) -> str:
    response = client.post(
        f"/runs/{run.uuid}/steps/{_DEBUG_STEP}/debug-files/link", json={"name": name}
    )
    assert response.status_code == 200, response.text
    return response.json()["url"]


@pytest.mark.parametrize("name", sorted(_DEBUG_FILES))
def test_a_debug_file_link_downloads_the_file_as_stored(
    monkeypatch: pytest.MonkeyPatch, mock_db_class, mock_s3_client, name: str
) -> None:
    # Given
    client, run = _debug_download_client(monkeypatch, mock_db_class, mock_s3_client)
    url = _debug_files_link(client, run, name)

    # When
    response = client.get(url)

    # Then
    assert url.startswith("/debug-downloads/"), "the link is on the backend's own origin"
    assert response.status_code == 200
    assert response.content == _DEBUG_FILES[name]
    assert response.headers["content-disposition"] == f'attachment; filename="{name}"'
    assert response.headers["content-type"] == "application/gzip"
    assert response.headers["content-length"] == str(len(_DEBUG_FILES[name]))
    assert "content-encoding" not in response.headers, "the browser keeps the file compressed"


def test_a_link_to_all_debug_files_downloads_a_zip_of_each_file_unchanged(
    monkeypatch: pytest.MonkeyPatch, mock_db_class, mock_s3_client
) -> None:
    # Given
    client, run = _debug_download_client(monkeypatch, mock_db_class, mock_s3_client)

    # When
    response = client.get(_debug_files_link(client, run, None))

    # Then
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/zip"
    assert response.headers["content-disposition"] == (
        f'attachment; filename="{_DEBUG_STEP}-debug-files.zip"'
    )
    with zipfile.ZipFile(BytesIO(response.content)) as archive:
        entries = {info.filename: info.compress_type for info in archive.infolist()}
        files = {name: archive.read(name) for name in entries}
    assert files == _DEBUG_FILES
    assert set(entries.values()) == {zipfile.ZIP_STORED}, "gzip files are stored as they are"


def _tampered(token: str, **claims: str) -> str:
    """`token` with `claims` changed in its payload, under its original signature."""
    payload, signature = token.split(".")
    data = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
    changed = base64.urlsafe_b64encode(json.dumps(data | claims).encode()).rstrip(b"=")
    return f"{changed.decode()}.{signature}"


@pytest.mark.parametrize(
    "forge",
    [
        lambda token: _tampered(token, name="../../attributes/p_nom.parquet"),
        lambda token: _tampered(token, user=str(uuid4())),
        lambda token: f"{token}A",
        lambda token: "not-a-token",
    ],
    ids=["other_file", "other_user", "bad_signature", "garbage"],
)
def test_a_tampered_debug_file_link_is_refused(
    monkeypatch: pytest.MonkeyPatch, mock_db_class, mock_s3_client, forge
) -> None:
    # Given
    client, run = _debug_download_client(monkeypatch, mock_db_class, mock_s3_client)
    token = _debug_files_link(client, run, "model.lp.gz").removeprefix("/debug-downloads/")

    # When
    response = client.get(f"/debug-downloads/{forge(token)}")

    # Then
    assert response.status_code == 403


def test_an_expired_debug_file_link_is_gone(
    monkeypatch: pytest.MonkeyPatch, mock_db_class, mock_s3_client
) -> None:
    # Given a link followed a second after it expired
    client, run = _debug_download_client(monkeypatch, mock_db_class, mock_s3_client)
    url = _debug_files_link(client, run, "model.lp.gz")
    later = time.time() + DEBUG_DOWNLOAD_LINK_SECONDS + 1
    monkeypatch.setattr(debug_download_token, "time", SimpleNamespace(time=lambda: later))

    # When
    response = client.get(url)

    # Then
    assert response.status_code == 410
