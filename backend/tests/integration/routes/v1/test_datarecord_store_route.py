# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import json
from collections.abc import Callable, Iterator
from contextlib import contextmanager, nullcontext
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import httpx2
import pytest
from datarecord import S3Credentials, Workspace
from dotenv import dotenv_values
from fastapi import HTTPException
from keycloak.openid_connection import KeycloakOpenID
from mypy_boto3_s3.client import S3Client
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from manta.entities import User
from manta.routes.v1.requests.datarecord_reference_request import UpdateDatarecordReferenceRequest
from manta.services.datarecord_reference_service import DatarecordReferenceService
from manta.services.datarecord_store_file_service import DatarecordStoreFileService
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.datarecord_store_result import ListDatarecordRevisionsResult
from manta.services.user_service import UserService

BACKEND_ENV_FILE = Path(__file__).resolve().parents[4] / ".env"
BUCKET = str(dotenv_values(BACKEND_ENV_FILE)["S3_BUCKET"])


def _auth_headers(app_server: str, kc_oidc_client: KeycloakOpenID) -> dict[str, str]:
    response = httpx2.post(
        f"{app_server}/v1/auth/login",
        json={"username": "manta-admin", "password": "manta-admin"},
    )
    assert response.status_code == 200
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def _create_project(app_server: str, headers: dict[str, str]) -> str:
    response = httpx2.post(
        f"{app_server}/v1/projects", json={"name": "Store listings"}, headers=headers
    )
    assert response.status_code == 201
    return response.json()["uuid"]


@pytest.fixture(scope="module")
def workspace(seaweedfs_service: dict[str, str]) -> Iterator[Workspace]:
    env = dotenv_values(BACKEND_ENV_FILE)
    workspace = Workspace(
        credentials=S3Credentials(
            key_id=env["S3_ACCESS_KEY"],
            secret=env["S3_SECRET_KEY"],
            endpoint=f"http://{seaweedfs_service['host']}:{seaweedfs_service['port']}",
            url_style="path",
        )
    )
    yield workspace
    workspace.close()


@pytest.fixture
def headers(app_server: str, kc_oidc_client: KeycloakOpenID) -> dict[str, str]:
    return _auth_headers(app_server, kc_oidc_client)


@pytest.fixture
def store_file_service(s3_client: S3Client) -> DatarecordStoreFileService:
    return DatarecordStoreFileService(s3_client, BUCKET)


@pytest.fixture
def reference_service(
    db_engine: Engine, store_file_service: DatarecordStoreFileService
) -> Iterator[DatarecordReferenceService]:
    with Session(db_engine) as db:
        yield DatarecordReferenceService(store_file_service, UserService(db))


@pytest.fixture
def admin(db_engine: Engine) -> AuthenticatedUserResult:
    with Session(db_engine) as db:
        user = db.scalars(select(User).filter_by(username="manta-admin")).one()
        return AuthenticatedUserResult(id=user.id, uuid=user.uuid, username=user.username)


@pytest.fixture
def project_with_store(
    app_server: str,
    headers: dict[str, str],
    workspace: Workspace,
    s3_client: S3Client,
    build_datarecord_store,
) -> tuple[str, ListDatarecordRevisionsResult]:
    project_uuid = _create_project(app_server, headers)
    expected = build_datarecord_store(workspace, f"s3://{BUCKET}/{project_uuid}/store")
    s3_client.put_object(Bucket=BUCKET, Key=f"{project_uuid}/incomplete/layers/x", Body=b"")
    s3_client.put_object(Bucket=BUCKET, Key=f"{project_uuid}/notes.txt", Body=b"")
    return project_uuid, expected


def test_list_datarecord_stores(
    app_server: str, headers: dict[str, str], project_with_store
) -> None:
    # Given
    project_uuid, _ = project_with_store

    # When
    response = httpx2.get(
        f"{app_server}/v1/projects/{project_uuid}/datarecord-stores", headers=headers
    )

    # Then
    assert response.status_code == 200
    assert response.json() == {
        "items": [
            {
                "name": "store",
                "label": "Test store",
                "description": "A base scenario and one result.",
            }
        ]
    }


def test_list_datarecord_revisions(
    app_server: str, headers: dict[str, str], project_with_store
) -> None:
    # Given
    project_uuid, expected = project_with_store

    # When
    response = httpx2.get(
        f"{app_server}/v1/projects/{project_uuid}/datarecord-stores/store/datarecord-revisions",
        headers=headers,
    )

    # Then
    assert response.status_code == 200
    assert ListDatarecordRevisionsResult.model_validate(response.json()) == expected


@pytest.mark.parametrize(
    ("store", "status_code"),
    [("incomplete", 404), ("missing", 404), (".hidden", 422), ("a%20b", 422), ("a%2Fb", 404)],
    ids=["without_store_file", "missing", "invalid_name", "encoded_space", "slash"],
)
def test_list_datarecord_revisions_of_no_store(
    store: str, status_code: int, app_server: str, headers: dict[str, str], project_with_store
) -> None:
    # Given
    project_uuid, _ = project_with_store

    # When
    response = httpx2.get(
        f"{app_server}/v1/projects/{project_uuid}/datarecord-stores/{store}/datarecord-revisions",
        headers=headers,
    )

    # Then
    assert response.status_code == status_code


LISTING_PATHS = ["datarecord-stores", "datarecord-stores/store/datarecord-revisions"]


@pytest.mark.parametrize("path", LISTING_PATHS, ids=["stores", "revisions"])
def test_listings_require_authentication(path: str, app_server: str) -> None:
    # When
    response = httpx2.get(f"{app_server}/v1/projects/{uuid4()}/{path}")

    # Then
    assert response.status_code == 401


@pytest.mark.parametrize("path", LISTING_PATHS, ids=["stores", "revisions"])
def test_listings_refuse_a_foreign_project(
    path: str, app_server: str, second_user_headers: dict[str, str], project_with_store
) -> None:
    # Given
    project_uuid, _ = project_with_store

    # When
    response = httpx2.get(
        f"{app_server}/v1/projects/{project_uuid}/{path}", headers=second_user_headers
    )

    # Then
    assert response.status_code == 403


def _references_url(app_server: str, project_uuid: str, name: str = "") -> str:
    path = f"datarecord-stores/store/datarecord-references/{name}".rstrip("/")
    return f"{app_server}/v1/projects/{project_uuid}/{path}"


def _references(app_server: str, headers: dict[str, str], project_uuid: str) -> list[dict]:
    response = httpx2.get(
        f"{app_server}/v1/projects/{project_uuid}/datarecord-stores/store/datarecord-revisions",
        headers=headers,
    )
    assert response.status_code == 200
    return [
        {key: reference[key] for key in ("name", "revision", "base", "label", "description")}
        for reference in response.json()["references"]
    ]


def _store_file(s3_client: S3Client, project_uuid: str) -> dict[str, Any]:
    body = s3_client.get_object(Bucket=BUCKET, Key=f"{project_uuid}/store/store.json")["Body"]
    return json.loads(body.read())


@pytest.fixture
def project_with_patch(
    app_server: str, headers: dict[str, str], project_with_store
) -> tuple[str, ListDatarecordRevisionsResult]:
    """The store of `project_with_store` with the reference `patch` made from `solved`."""
    project_uuid, expected = project_with_store
    patch = {
        "name": "patch",
        "base": "solved",
        "revision": str(expected.references[1].revision),
        "label": "Patch",
    }
    created = httpx2.post(_references_url(app_server, project_uuid), json=patch, headers=headers)
    assert created.status_code == 201
    return project_uuid, expected


def test_create_datarecord_reference(
    app_server: str, headers: dict[str, str], project_with_store
) -> None:
    # Given
    project_uuid, expected = project_with_store
    base = str(expected.references[0].revision)
    created = {
        "name": "patch/one",
        "revision": base,
        "base": "base",
        "label": "Patch",
        "description": "A patch on the base case.",
    }

    # When
    response = httpx2.post(_references_url(app_server, project_uuid), json=created, headers=headers)

    # Then
    assert response.status_code == 201
    assert response.json() == created
    assert _references(app_server, headers, project_uuid)[-1] == created


@pytest.mark.parametrize(
    ("change", "status_code"),
    [
        ({"name": "solved"}, 409),
        ({"base": "missing"}, 422),
        ({"revision": str(uuid4())}, 409),
        ({"name": "/patch"}, 422),
        ({"label": ""}, 422),
    ],
    ids=["name_taken", "unknown_base", "base_moved", "invalid_name", "empty_label"],
)
def test_create_datarecord_reference_refuses(
    change: dict[str, str],
    status_code: int,
    app_server: str,
    headers: dict[str, str],
    project_with_store,
) -> None:
    # Given
    project_uuid, expected = project_with_store
    request = {
        "name": "patch",
        "base": "base",
        "revision": str(expected.references[0].revision),
    }

    # When
    response = httpx2.post(
        _references_url(app_server, project_uuid),
        json={"label": "Patch", **request, **change},
        headers=headers,
    )

    # Then
    assert response.status_code == status_code
    assert len(_references(app_server, headers, project_uuid)) == 2, "store.json is unchanged"


def test_create_datarecord_reference_in_a_store_without_store_file(
    app_server: str, headers: dict[str, str], project_with_store
) -> None:
    # Given
    project_uuid, expected = project_with_store

    # When
    response = httpx2.post(
        f"{app_server}/v1/projects/{project_uuid}/datarecord-stores/incomplete/"
        "datarecord-references",
        json={
            "name": "patch",
            "base": "base",
            "revision": str(expected.references[0].revision),
            "label": "Patch",
        },
        headers=headers,
    )

    # Then
    assert response.status_code == 404
    assert "list its stores" in response.json()["detail"]


@pytest.mark.parametrize(
    ("name", "change", "references"),
    [
        (
            "base",
            {"label": "Inputs", "description": "The root, relabelled."},
            {
                "base": {"label": "Inputs", "description": "The root, relabelled."},
                "solved": {},
                "patch": {},
            },
        ),
        (
            "solved",
            {"label": "Solved again", "description": None},
            {"base": {}, "solved": {"label": "Solved again", "description": None}, "patch": {}},
        ),
        (
            "solved",
            {"name": "base/solved", "description": "Renamed."},
            {
                "base": {},
                "base/solved": {"base": "base", "description": "Renamed."},
                "patch": {"base": "base/solved"},
            },
        ),
    ],
    ids=["relabel_root", "relabel_and_clear_description", "rename_with_slash"],
)
def test_update_datarecord_reference(
    name: str,
    change: dict[str, str | None],
    references: dict[str, dict[str, str | None]],
    app_server: str,
    headers: dict[str, str],
    project_with_patch,
) -> None:
    # Given
    project_uuid, _ = project_with_patch
    before = _references(app_server, headers, project_uuid)

    # When
    response = httpx2.patch(
        _references_url(app_server, project_uuid, name), json=change, headers=headers
    )

    # Then
    assert response.status_code == 200
    after = _references(app_server, headers, project_uuid)
    assert after == [
        {**reference, "name": new_name, **fields}
        for reference, (new_name, fields) in zip(before, references.items(), strict=True)
    ], "the changed references keep their place, and their dependents follow a rename"
    assert response.json() in after


@pytest.mark.parametrize(
    ("name", "change", "status_code"),
    [
        ("missing", {"label": "Missing"}, 404),
        ("patch", {"name": "solved"}, 409),
        ("solved", {}, 422),
        ("solved", {"label": None}, 422),
    ],
    ids=["unknown_reference", "name_taken", "no_change", "null_label"],
)
def test_update_datarecord_reference_refuses(
    name: str,
    change: dict[str, str | None],
    status_code: int,
    app_server: str,
    headers: dict[str, str],
    project_with_patch,
) -> None:
    # Given
    project_uuid, _ = project_with_patch
    before = _references(app_server, headers, project_uuid)

    # When
    response = httpx2.patch(
        _references_url(app_server, project_uuid, name), json=change, headers=headers
    )

    # Then
    assert response.status_code == status_code
    assert _references(app_server, headers, project_uuid) == before


@pytest.mark.parametrize(
    ("name", "status_code", "remaining"),
    [
        ("solved", 204, [("base", None), ("patch", "base")]),
        ("patch", 204, [("base", None), ("solved", "base")]),
        ("missing", 404, [("base", None), ("solved", "base"), ("patch", "solved")]),
    ],
    ids=["intermediate", "leaf", "unknown_reference"],
)
def test_delete_datarecord_reference(
    name: str,
    status_code: int,
    remaining: list[tuple[str, str | None]],
    app_server: str,
    headers: dict[str, str],
    project_with_patch,
) -> None:
    # Given
    project_uuid, _ = project_with_patch

    # When
    response = httpx2.delete(_references_url(app_server, project_uuid, name), headers=headers)

    # Then
    assert response.status_code == status_code
    references = _references(app_server, headers, project_uuid)
    assert [(item["name"], item["base"]) for item in references] == remaining


@pytest.mark.parametrize(
    ("method", "name", "body"),
    [
        (
            "POST",
            "",
            {"name": "base", "base": "solved", "revision": str(uuid4()), "label": "P"},
        ),
        ("PATCH", "solved", {"name": "base"}),
        ("PATCH", "base", {"name": "inputs"}),
        ("DELETE", "base", None),
    ],
    ids=["create_root", "rename_to_root", "rename_root", "delete_root"],
)
def test_reference_writes_protect_the_root(
    method: str,
    name: str,
    body: dict[str, str] | None,
    app_server: str,
    headers: dict[str, str],
    project_with_store,
) -> None:
    # Given
    project_uuid, _ = project_with_store
    before = _references(app_server, headers, project_uuid)

    # When
    response = httpx2.request(
        method, _references_url(app_server, project_uuid, name), json=body, headers=headers
    )

    # Then
    assert response.status_code == 409
    assert "root scenario" in response.json()["detail"]
    assert _references(app_server, headers, project_uuid) == before


REFERENCE_WRITES = [
    ("POST", "", {"name": "patch", "base": "base", "revision": str(uuid4()), "label": "P"}),
    ("PATCH", "solved", {"label": "Solved again"}),
    ("DELETE", "solved", None),
]
REFERENCE_WRITE_IDS = ["create", "update", "delete"]


@pytest.mark.parametrize(("method", "name", "body"), REFERENCE_WRITES, ids=REFERENCE_WRITE_IDS)
def test_reference_writes_require_authentication(
    method: str, name: str, body: dict | None, app_server: str
) -> None:
    # When
    response = httpx2.request(method, _references_url(app_server, str(uuid4()), name), json=body)

    # Then
    assert response.status_code == 401


@pytest.mark.parametrize(("method", "name", "body"), REFERENCE_WRITES, ids=REFERENCE_WRITE_IDS)
def test_reference_writes_refuse_a_foreign_project(
    method: str,
    name: str,
    body: dict | None,
    app_server: str,
    headers: dict[str, str],
    second_user_headers: dict[str, str],
    project_with_store,
) -> None:
    # Given
    project_uuid, _ = project_with_store
    before = _references(app_server, headers, project_uuid)

    # When
    response = httpx2.request(
        method,
        _references_url(app_server, project_uuid, name),
        json=body,
        headers=second_user_headers,
    )

    # Then
    assert response.status_code == 403
    assert _references(app_server, headers, project_uuid) == before


@contextmanager
def _foreign_writes(
    s3_client: S3Client, project_uuid: str, change: Callable[[dict[str, Any]], None], times: int
) -> Iterator[None]:
    """Before each of the next `times` conditional writes of `store.json`, another writer
    changes the file with `change`."""
    pending = [change] * times

    def write_first(params: dict[str, Any], **_: Any) -> None:
        if "IfMatch" not in params or not pending:
            return
        file = _store_file(s3_client, project_uuid)
        pending.pop()(file)
        s3_client.put_object(Bucket=BUCKET, Key=params["Key"], Body=json.dumps(file))

    s3_client.meta.events.register("before-parameter-build.s3.PutObject", write_first)
    try:
        yield
    finally:
        s3_client.meta.events.unregister("before-parameter-build.s3.PutObject", write_first)


def _relabel_base(file: dict[str, Any]) -> None:
    file["references"]["base"]["label"] = f"Relabelled elsewhere {uuid4()}"


@pytest.mark.parametrize(
    ("times", "moves"),
    [(0, True), (1, True), (5, False)],
    ids=["plain", "retries_after_a_foreign_change", "gives_up_after_repeated_foreign_changes"],
)
def test_move_reference(
    times: int,
    moves: bool,
    s3_client: S3Client,
    store_file_service: DatarecordStoreFileService,
    project_with_store,
) -> None:
    # Given
    project_uuid, expected = project_with_store
    _, solved = expected.references
    new = uuid4()

    # When
    with (
        _foreign_writes(s3_client, project_uuid, _relabel_base, times=times),
        nullcontext() if moves else pytest.raises(HTTPException, match="^503: "),
    ):
        store_file_service.move_reference(
            UUID(project_uuid), "store", "solved", expected=solved.revision, revision=new
        )

    # Then
    references = _store_file(s3_client, project_uuid)["references"]
    assert references["solved"]["revision"] == str(new if moves else solved.revision)
    assert references["base"]["label"].startswith("Relabelled elsewhere") == (times > 0), (
        "the other changes survive"
    )


def test_rename_reference_rebases_a_child_added_meanwhile(
    s3_client: S3Client,
    reference_service: DatarecordReferenceService,
    admin: AuthenticatedUserResult,
    project_with_store,
) -> None:
    # Given
    project_uuid, expected = project_with_store
    _, solved = expected.references

    def add_patch(file: dict[str, Any]) -> None:
        file["references"]["patch"] = {
            "revision": str(solved.revision),
            "label": "Patch",
            "base": "solved",
        }

    # When
    with _foreign_writes(s3_client, project_uuid, add_patch, times=1):
        reference_service.update_reference(
            UUID(project_uuid),
            "store",
            "solved",
            UpdateDatarecordReferenceRequest(name="renamed"),
            admin,
        )

    # Then
    references = _store_file(s3_client, project_uuid)["references"]
    assert "solved" not in references
    assert references["patch"]["base"] == "renamed", (
        "the rename rebases the child that the other writer added"
    )


def test_move_reference_conflicts_when_the_reference_moved_meanwhile(
    s3_client: S3Client, store_file_service: DatarecordStoreFileService, project_with_store
) -> None:
    # Given
    project_uuid, expected = project_with_store
    _, solved = expected.references
    elsewhere = uuid4()
    new = uuid4()

    def move_solved(file: dict[str, Any]) -> None:
        file["references"]["solved"]["revision"] = str(elsewhere)

    # When
    with (
        _foreign_writes(s3_client, project_uuid, move_solved, times=1),
        pytest.raises(HTTPException) as excinfo,
    ):
        store_file_service.move_reference(
            UUID(project_uuid), "store", "solved", expected=solved.revision, revision=new
        )

    # Then
    assert excinfo.value.status_code == 409
    assert str(elsewhere) in excinfo.value.detail
    assert str(new) in excinfo.value.detail, "the conflict names the unreferenced revision"
    assert _store_file(s3_client, project_uuid)["references"]["solved"]["revision"] == str(
        elsewhere
    )


@pytest.mark.parametrize(
    ("name", "stale"), [("base", False), ("solved", True)], ids=["root", "stale_expected"]
)
def test_move_reference_refuses(
    name: str,
    stale: bool,
    s3_client: S3Client,
    store_file_service: DatarecordStoreFileService,
    project_with_store,
) -> None:
    # Given
    project_uuid, _ = project_with_store
    before = _store_file(s3_client, project_uuid)
    current = UUID(before["references"][name]["revision"])

    # When
    with pytest.raises(HTTPException) as excinfo:
        store_file_service.move_reference(
            UUID(project_uuid),
            "store",
            name,
            expected=uuid4() if stale else current,
            revision=uuid4(),
        )

    # Then
    assert excinfo.value.status_code == 409
    assert _store_file(s3_client, project_uuid) == before
