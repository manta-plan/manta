# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import io
import json
import logging
from collections.abc import Callable
from fnmatch import fnmatch
from unittest.mock import MagicMock
from uuid import uuid4

import httpx2
import pytest
from botocore.exceptions import BotoCoreError

from manta.config.example_data_config import (
    ADMIN_EXAMPLE_PROJECT_UUID,
    ADMIN_IDP_SUBJECT,
    ADMIN_USERNAME,
    EXAMPLE_RUNS,
    example_run_snapshot,
)
from manta.entities import Project, Run, User
from manta.services import example_data_service
from manta.services.example_data_service import (
    PUBLIC_DATA_VERSION,
    PUBLIC_OBJECTS_URL,
    ExampleDataService,
)

ISSUER = "http://localhost:8080/realms/manta"
BASE = "00000000-0000-0000-0000-000000000000"
STORE = EXAMPLE_RUNS[0]["store"]
START = EXAMPLE_RUNS[0]["revision"]
STEP_OUTPUT = next(
    step["output"] for step in EXAMPLE_RUNS[0]["steps"] if step["output"] is not None
)

FILES = {
    "small/store.json": json.dumps({"references": {"base": {"revision": BASE}}}).encode(),
    f"small/layers/{BASE}/manifest.json": b"{}",
    f"small/layers/{BASE}/dimensions/a.parquet": b"data",
}


PUBLIC = {**FILES, "plain/manifest.json": b"{}"}


def _public_bucket(request: httpx2.Request) -> httpx2.Response:
    if str(request.url).startswith(PUBLIC_OBJECTS_URL):
        params = request.url.params
        items = [
            {"name": f"{PUBLIC_DATA_VERSION}/{name}", "mediaLink": f"https://media/{name}"}
            for name in PUBLIC
            if f"{PUBLIC_DATA_VERSION}/{name}".startswith(params["prefix"])
            and fnmatch(f"{PUBLIC_DATA_VERSION}/{name}", params.get("matchGlob", "*"))
        ]
        return httpx2.Response(200, json={"items": items})
    return httpx2.Response(200, content=PUBLIC[request.url.path.removeprefix("/")])


@pytest.fixture
def s3_client() -> MagicMock:
    """An S3 client whose bucket holds the downloaded example store, and nothing else."""
    client = MagicMock()
    client.list_objects_v2.return_value = {"KeyCount": 0}
    client.get_paginator.return_value.paginate.return_value = [
        {"Contents": [{"Key": f"example-data/{name}"} for name in FILES]}
    ]
    return client


def _service(mock_db, s3_client) -> ExampleDataService:
    return ExampleDataService(mock_db, s3_client, "manta")


def test_seed_downloads_every_store_into_the_example_data(mock_db, s3_client, monkeypatch) -> None:
    # Given
    monkeypatch.setattr(
        example_data_service,
        "_http_client",
        lambda: httpx2.Client(transport=httpx2.MockTransport(_public_bucket)),
    )

    # When
    _service(mock_db, s3_client).seed()

    # Then
    uploads = [call.kwargs for call in s3_client.put_object.call_args_list]
    assert sorted(upload["Key"] for upload in uploads) == sorted(
        f"example-data/{name}" for name in FILES
    )
    assert uploads[-1]["Key"] == "example-data/small/store.json"


def test_seed_does_not_raise_when_the_public_bucket_is_unreachable(
    mock_db, s3_client, monkeypatch
) -> None:
    # Given
    def unreachable(request: httpx2.Request) -> httpx2.Response:
        raise httpx2.ConnectError("offline", request=request)

    monkeypatch.setattr(
        example_data_service,
        "_http_client",
        lambda: httpx2.Client(transport=httpx2.MockTransport(unreachable)),
    )

    # When
    _service(mock_db, s3_client).seed()

    # Then
    s3_client.put_object.assert_not_called()


def test_ensure_admin_project_creates_the_admin_and_its_project_with_the_example_data(
    mock_db, s3_client
) -> None:
    # When
    _service(mock_db, s3_client).ensure_admin_project(idp_source=ISSUER)

    # Then
    user, project = [call.args[0] for call in mock_db.add.call_args_list]
    assert (user.username, user.idp_subject, user.idp_source) == (
        ADMIN_USERNAME,
        ADMIN_IDP_SUBJECT,
        ISSUER,
    )
    assert project.owner_id == user.id
    assert project.name == "Croatia & Slovenia future energy plan"
    copies = [call.kwargs for call in s3_client.copy_object.call_args_list]
    assert sorted(copy["Key"] for copy in copies) == sorted(
        f"{project.uuid}/{name}" for name in FILES
    )
    assert copies[-1]["CopySource"] == {
        "Bucket": "manta",
        "Key": "example-data/small/store.json",
    }


def test_ensure_admin_project_keeps_an_existing_name(mock_db_class, s3_client) -> None:
    project = Project(uuid=ADMIN_EXAMPLE_PROJECT_UUID, name="My plan", owner_id=1)
    db = mock_db_class({User: User(id=1), Project: project})

    _service(db, s3_client).ensure_admin_project(idp_source=ISSUER)

    assert project.name == "My plan"
    db.add.assert_not_called()


def test_copy_to_project_skips_stores_whose_download_was_cut_short(mock_db, s3_client) -> None:
    # Given
    s3_client.get_paginator.return_value.paginate.return_value = [
        {"Contents": [{"Key": f"example-data/small/layers/{BASE}/dimensions/a.parquet"}]}
    ]

    # When
    _service(mock_db, s3_client).copy_to_project(uuid4())

    # Then
    s3_client.copy_object.assert_not_called()


def test_create_project_keeps_the_project_when_copying_the_example_data_fails(
    mock_db, s3_client, caplog: pytest.LogCaptureFixture
) -> None:
    # Given
    s3_client.copy_object.side_effect = BotoCoreError()

    # When
    with caplog.at_level(logging.WARNING):
        _service(mock_db, s3_client).create_project(owner_id=1)

    # Then
    mock_db.commit.assert_called_once()
    assert f"Example store {STORE!r} was not copied" in caplog.text


def _project_copy(missing: str | None) -> Callable[..., dict]:
    """list_objects_v2 of a bucket with no store in the project yet, but a manifest for
    every revision but `missing` once copied."""

    def list_objects_v2(**kwargs: str) -> dict:
        prefix = kwargs["Prefix"]
        has_manifest = prefix.endswith("/manifest.json") and (
            missing is None or missing not in prefix
        )
        return {"KeyCount": 1 if has_manifest else 0}

    return list_objects_v2


def _unlistable_manifests(**kwargs: str) -> dict:
    """list_objects_v2 of a bucket with no store in the project yet, failing on manifests."""
    if kwargs["Prefix"].endswith("/manifest.json"):
        raise BotoCoreError()
    return {"KeyCount": 0}


@pytest.mark.parametrize(
    ("downloaded", "failing", "missing", "kept", "warning"),
    [
        ([STORE, "small"], None, None, EXAMPLE_RUNS, None),
        ([STORE, "small"], "small", None, EXAMPLE_RUNS, None),
        (["small"], None, None, [], f"Example store {STORE!r} was not copied"),
        ([STORE], STORE, None, [], f"Example store {STORE!r} was not copied"),
        ([STORE], None, START, EXAMPLE_RUNS[1:], f"lacks revisions {START}"),
        ([STORE], None, STEP_OUTPUT, EXAMPLE_RUNS[1:], f"lacks revisions {STEP_OUTPUT}"),
    ],
    ids=[
        "store_copied",
        "another_store_failed",
        "store_not_downloaded",
        "store_copy_failed",
        "start_revision_missing",
        "step_output_missing",
    ],
)
def test_create_project_adds_the_example_run_only_with_its_store_and_revisions(
    mock_db,
    s3_client,
    caplog: pytest.LogCaptureFixture,
    downloaded: list[str],
    failing: str | None,
    missing: str | None,
    kept: list[dict],
    warning: str | None,
) -> None:
    # Given
    s3_client.get_paginator.return_value.paginate.return_value = [
        {"Contents": [{"Key": f"example-data/{store}/store.json"} for store in downloaded]}
    ]
    s3_client.list_objects_v2.side_effect = _project_copy(missing)

    def copy_object(**kwargs: str) -> None:
        if f"/{failing}/" in kwargs["Key"]:
            raise BotoCoreError()

    s3_client.copy_object.side_effect = copy_object

    # When
    with caplog.at_level(logging.WARNING):
        _service(mock_db, s3_client).create_project(owner_id=1)

    # Then
    added = [call.args[0] for call in mock_db.add.call_args_list]
    assert isinstance(added[0], Project)
    assert added[0].name == "Croatia & Slovenia future energy plan"
    runs = [entity for entity in added if isinstance(entity, Run)]
    assert [
        (run.project_id, run.playbook, run.inputs, run.settings, run.snapshot) for run in runs
    ] == [
        (added[0].id, run["playbook"], run["inputs"], run["settings"], example_run_snapshot(run))
        for run in kept
    ], "each run whose store and revisions the project holds, its snapshot without its columns"
    assert ("gets no example run" in caplog.text) == (warning is not None)
    assert warning is None or warning in caplog.text


def test_create_project_adds_no_example_run_when_checking_its_revisions_fails(
    mock_db, s3_client, caplog: pytest.LogCaptureFixture
) -> None:
    # Given
    s3_client.get_paginator.return_value.paginate.return_value = [
        {"Contents": [{"Key": f"example-data/{STORE}/store.json"}]}
    ]
    s3_client.list_objects_v2.side_effect = _unlistable_manifests

    # When
    with caplog.at_level(logging.WARNING):
        _service(mock_db, s3_client).create_project(owner_id=1)

    # Then
    assert not [call for call in mock_db.add.call_args_list if isinstance(call.args[0], Run)]
    assert "Failed to check the example run's revisions" in caplog.text


def test_data_record_is_the_stores_base_revision(mock_db, s3_client) -> None:
    # Given
    s3_client.get_object.return_value = {"Body": io.BytesIO(FILES["small/store.json"])}
    project_uuid = uuid4()

    # When
    record = _service(mock_db, s3_client).data_record(project_uuid, "small")

    # Then
    assert record.store_url == f"s3://manta/{project_uuid}/small"
    assert str(record.revision_uuid) == BASE
