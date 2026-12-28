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
from botocore.exceptions import ClientError, EndpointConnectionError
from datarecord import Workspace
from datarecord_session_fake import DATARECORD_SESSIONS, SessionFaults
from dotenv import dotenv_values
from fastapi import HTTPException
from fastapi.testclient import TestClient
from keycloak.openid_connection import KeycloakOpenID
from mypy_boto3_s3.client import S3Client
from pydantic import JsonValue
from sqlalchemy import Engine, select
from sqlalchemy.orm import Session

from manta.config.s3_config import S3Credential
from manta.entities import User
from manta.routes.v1.requests.datarecord_reference_request import UpdateDatarecordReferenceRequest
from manta.services import datarecord_commit_service
from manta.services.datarecord_reference_service import DatarecordReferenceService
from manta.services.datarecord_store_file_service import (
    DatarecordStoreFileService,
    StoreReference,
)
from manta.services.errors import StoreNotFoundError
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.datarecord_store_result import (
    KIND,
    SCENARIO,
    CommitDatarecordRevisionResult,
    ListDatarecordRevisionsResult,
)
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


def test_list_datarecord_stores_describes_an_example_store_with_its_attribution(
    app_server: str, headers: dict[str, str], s3_client: S3Client
) -> None:
    # Given
    project_uuid = _create_project(app_server, headers)
    s3_client.put_object(
        Bucket=BUCKET,
        Key=f"{project_uuid}/model-energy/store.json",
        Body=json.dumps(
            {
                "label": "model.energy example",
                "description": "A single-node capacity expansion example.",
                "references": {},
            }
        ).encode(),
    )

    # When
    response = httpx2.get(
        f"{app_server}/v1/projects/{project_uuid}/datarecord-stores", headers=headers
    )

    # Then
    assert response.status_code == 200
    assert response.json()["items"] == [
        {
            "name": "model-energy",
            "label": "model.energy example",
            "description": "A single-node capacity expansion example. From the "
            "[PyPSA documentation]"
            "(https://docs.pypsa.org/latest/examples/capacity-expansion-planning-single-node/) "
            "(CC-BY-4.0, PyPSA Contributors).",
        }
    ]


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
    return [
        reference.model_dump(mode="json", exclude={"kind"})
        for reference in _listing(app_server, headers, project_uuid).references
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
        ({"label": " solved "}, 409),
    ],
    ids=["name_taken", "unknown_base", "base_moved", "invalid_name", "empty_label", "label_taken"],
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
    assert "list its stores" in response.json()["detail"]["message"]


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
        ("patch", {"label": "Base case"}, 409),
    ],
    ids=["unknown_reference", "name_taken", "no_change", "null_label", "label_taken"],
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
    assert "root scenario" in response.json()["detail"]["message"]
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


def _listing(
    app_server: str, headers: dict[str, str], project_uuid: str
) -> ListDatarecordRevisionsResult:
    response = httpx2.get(
        f"{app_server}/v1/projects/{project_uuid}/datarecord-stores/store/datarecord-revisions",
        headers=headers,
    )
    assert response.status_code == 200
    return ListDatarecordRevisionsResult.model_validate(response.json())


def _set(name: str, value: JsonValue) -> dict[str, JsonValue]:
    return {"op": "set", "name": name, "value": value}


SET_P_NOM = _set("p_nom", 7.0)


def _commit_body(
    expected: UUID, operation: dict[str, JsonValue], reference: str = "draft"
) -> dict[str, JsonValue]:
    return {
        "reference": reference,
        "expected_revision": str(expected),
        "changeset": {"format": 1, "operations": [operation]},
    }


def _commit(
    api: TestClient,
    headers: dict[str, str],
    project_uuid: str,
    expected: UUID,
    reference: str = "draft",
    operation: dict[str, JsonValue] = SET_P_NOM,
) -> httpx2.Response:
    return api.post(
        f"/v1/projects/{project_uuid}/datarecord-stores/store/datarecord-revisions",
        json=_commit_body(expected, operation, reference),
        headers=headers,
    )


def _child_scenario(workspace: Workspace, project_uuid: str, parent: UUID) -> UUID:
    """The one scenario revision committed on `parent`."""
    store = workspace.store(f"s3://{BUCKET}/{project_uuid}/store")
    [child] = [
        revision.id
        for revision in store.revisions(meta={KIND: SCENARIO})
        if revision.parent == parent
    ]
    return child


@pytest.fixture
def project_with_draft(
    app_server: str,
    datarecord_api: TestClient,
    headers: dict[str, str],
    project_with_store: tuple[str, ListDatarecordRevisionsResult],
) -> tuple[str, UUID]:
    """The store of `project_with_store` with the scenario reference `draft` made from
    `base`, and the revision of both, and the project's session open."""
    project_uuid, expected = project_with_store
    base = expected.references[0].revision
    draft = {"name": "draft", "base": "base", "revision": str(base), "label": "Draft"}
    created = httpx2.post(_references_url(app_server, project_uuid), json=draft, headers=headers)
    assert created.status_code == 201
    opened = datarecord_api.post(f"/v1/projects/{project_uuid}/datarecord-session", headers=headers)
    assert opened.status_code == 200, opened.text
    return project_uuid, base


@DATARECORD_SESSIONS
def test_commit_datarecord_revision(
    datarecord_api: TestClient,
    app_server: str,
    headers: dict[str, str],
    admin: AuthenticatedUserResult,
    project_with_draft: tuple[str, UUID],
) -> None:
    # Given
    project_uuid, base = project_with_draft

    # When
    response = _commit(datarecord_api, headers, project_uuid, base)

    # Then
    assert response.status_code == 201, response.text
    committed = CommitDatarecordRevisionResult.model_validate(response.json())
    revision = committed.revision
    assert (revision.parent, revision.status, revision.kind, revision.created_by) == (
        base,
        "committed",
        "scenario",
        str(admin.uuid),
    )
    assert revision.committed_at is not None
    assert committed.reference.revision == revision.id
    listing = _listing(app_server, headers, project_uuid)
    assert revision in listing.revisions
    assert {reference.name: reference.revision for reference in listing.references}[
        "draft"
    ] == revision.id


@DATARECORD_SESSIONS
@pytest.mark.parametrize(
    ("reference", "expected", "operation", "status_code", "says", "claims"),
    [
        ("draft", "stale", SET_P_NOM, 409, "list the references again", 0),
        ("base", "base", SET_P_NOM, 409, "root scenario", 0),
        ("solved", "solved", SET_P_NOM, 409, "of kind 'result'", 0),
        ("draft", "draft", _set("nope", 1.0), 422, "'code': 'operation_refused'", 1),
        ("draft", "draft", {"op": "add"}, 422, "'code': 'invalid_changeset'", 1),
    ],
    ids=["stale_expected", "root", "result", "refused_changeset", "invalid_changeset"],
)
def test_commit_datarecord_revision_refuses(
    reference: str,
    expected: str,
    operation: dict[str, JsonValue],
    status_code: int,
    says: str,
    claims: int,
    datarecord_api: TestClient,
    app_server: str,
    headers: dict[str, str],
    project_with_draft: tuple[str, UUID],
) -> None:
    # Given
    project_uuid, _ = project_with_draft
    before = _listing(app_server, headers, project_uuid)
    revisions = {item.name: item.revision for item in before.references} | {"stale": uuid4()}

    # When
    response = _commit(
        datarecord_api, headers, project_uuid, revisions[expected], reference, operation
    )

    # Then
    assert response.status_code == status_code
    detail = str(response.json()["detail"])
    assert says in detail
    assert "unreferenced" not in detail, "a refusal comes before any commit"
    after = _listing(app_server, headers, project_uuid)
    assert after.references == before.references
    assert len(after.revisions) == len(before.revisions) + claims, (
        "only a refusal by the session leaves a claim"
    )


@DATARECORD_SESSIONS
def test_commit_datarecord_revision_fails_when_the_session_cannot_write(
    datarecord_api: TestClient,
    app_server: str,
    headers: dict[str, str],
    monkeypatch: pytest.MonkeyPatch,
    project_with_draft: tuple[str, UUID],
) -> None:
    # Given a write credential that SeaweedFS does not know
    project_uuid, base = project_with_draft
    before = _listing(app_server, headers, project_uuid)
    denied = S3Credential(key_id="denied", secret=str(uuid4()))
    monkeypatch.setattr(datarecord_commit_service, "layer_write_credential", lambda *_: denied)

    # When
    response = _commit(datarecord_api, headers, project_uuid, base)

    # Then
    assert response.status_code == 502, response.text
    assert "failed to commit" in response.json()["detail"]["message"]
    assert _listing(app_server, headers, project_uuid).references == before.references


def _raising(error: type[httpx2.TransportError]) -> Callable[[httpx2.Request], httpx2.Response]:
    def fault(request: httpx2.Request) -> httpx2.Response:
        raise error("the session fault", request=request)

    return fault


def _answering(status_code: int, body: JsonValue) -> Callable[[httpx2.Request], httpx2.Response]:
    return lambda request: httpx2.Response(status_code, json=body)


@DATARECORD_SESSIONS
@pytest.mark.parametrize(
    ("fault", "status_code", "says", "unreferenced"),
    [
        (_raising(httpx2.ReadTimeout), 504, "may still be committed", False),
        (_raising(httpx2.ConnectError), 502, "may still be committed", False),
        (_answering(404, {"detail": "no such parent"}), 502, "answered 404", False),
        (_answering(422, {"detail": [{"msg": "field required"}]}), 502, "answered 422", False),
        (
            lambda request: httpx2.Response(422, text="Not JSON"),
            502,
            "answered 422: Not JSON",
            False,
        ),
        (_answering(201, {"manifest": {"id": "?"}}), 502, "cannot read", True),
        (_answering(201, {}), 502, "cannot read", True),
        (lambda request: httpx2.Response(201, text="Not JSON"), 502, "cannot read", True),
    ],
    ids=[
        "timeout",
        "unreachable",
        "not_found",
        "invalid",
        "not_json",
        "unreadable_manifest",
        "no_manifest",
        "success_not_json",
    ],
)
def test_commit_datarecord_revision_fails_on_a_session_fault(
    fault: Callable[[httpx2.Request], httpx2.Response],
    status_code: int,
    says: str,
    unreferenced: bool,
    datarecord_api: TestClient,
    session_faults: SessionFaults,
    app_server: str,
    headers: dict[str, str],
    project_with_draft: tuple[str, UUID],
) -> None:
    # Given a session that faults on the commit
    project_uuid, base = project_with_draft
    before = _listing(app_server, headers, project_uuid)
    session_faults.faults["/commits"] = fault

    # When
    response = _commit(datarecord_api, headers, project_uuid, base)

    # Then the claim stays pending, and the failure names it
    assert response.status_code == status_code, response.text
    after = _listing(app_server, headers, project_uuid)
    [claim] = [revision for revision in after.revisions if revision not in before.revisions]
    assert (claim.status, claim.parent) == ("claimed", base)
    detail = response.json()["detail"]["message"]
    assert says in detail
    assert str(claim.id) in detail
    assert ("committed, unreferenced" in detail) == unreferenced, (
        "only a failure after the session committed names the revision as unreferenced"
    )
    assert after.references == before.references


@DATARECORD_SESSIONS
def test_commit_datarecord_revision_without_a_session_is_refused_before_any_claim(
    datarecord_api: TestClient,
    app_server: str,
    headers: dict[str, str],
    workspace: Workspace,
    project_with_draft: tuple[str, UUID],
) -> None:
    # Given a project whose session was suspended
    project_uuid, base = project_with_draft
    suspended = datarecord_api.delete(
        f"/v1/projects/{project_uuid}/datarecord-session", headers=headers
    )
    assert suspended.status_code == 204
    store = workspace.store(f"s3://{BUCKET}/{project_uuid}/store")
    claims = {claim.id for claim in store.claims()}
    before = _listing(app_server, headers, project_uuid)

    # When a revision is committed
    response = _commit(datarecord_api, headers, project_uuid, base)

    # Then the answer is the 409 session.not_running, and nothing was claimed or moved
    assert response.status_code == 409, response.text
    detail = response.json()["detail"]
    assert detail["code"] == "session.not_running"
    assert f"POST /v1/projects/{project_uuid}/datarecord-session" in detail["message"]
    assert {claim.id for claim in store.claims()} == claims, "no claim before the session runs"
    assert _listing(app_server, headers, project_uuid) == before


def _failing_put(error: Exception) -> Callable[..., None]:
    def fault(params: dict[str, Any], **_: Any) -> None:
        if "IfMatch" in params:
            raise error

    return fault


@DATARECORD_SESSIONS
@pytest.mark.parametrize(
    "error",
    [
        ClientError(
            {"Error": {"Code": "InternalError"}, "ResponseMetadata": {"HTTPStatusCode": 500}},
            "PutObject",
        ),
        EndpointConnectionError(endpoint_url="http://seaweedfs"),
    ],
    ids=["error_answer", "unreachable"],
)
def test_commit_datarecord_revision_fails_when_the_reference_cannot_move(
    error: Exception,
    datarecord_api: TestClient,
    headers: dict[str, str],
    s3_client: S3Client,
    workspace: Workspace,
    project_with_draft: tuple[str, UUID],
) -> None:
    # Given a bucket that fails the write of store.json
    project_uuid, base = project_with_draft
    fault = _failing_put(error)
    s3_client.meta.events.register("before-parameter-build.s3.PutObject", fault)

    # When
    try:
        response = _commit(datarecord_api, headers, project_uuid, base)
    finally:
        s3_client.meta.events.unregister("before-parameter-build.s3.PutObject", fault)

    # Then
    assert response.status_code == 502, response.text
    new = _child_scenario(workspace, project_uuid, base)
    assert f"committed, unreferenced: {new}" in response.json()["detail"]["message"]
    assert _store_file(s3_client, project_uuid)["references"]["draft"]["revision"] == str(base)


@DATARECORD_SESSIONS
def test_commit_datarecord_revision_fails_on_a_reference_to_a_missing_revision(
    datarecord_api: TestClient,
    headers: dict[str, str],
    s3_client: S3Client,
    workspace: Workspace,
    project_with_draft: tuple[str, UUID],
) -> None:
    # Given a store.json whose reference points to a revision the store does not hold
    project_uuid, _ = project_with_draft
    missing = uuid4()
    file = _store_file(s3_client, project_uuid)
    file["references"]["draft"]["revision"] = str(missing)
    s3_client.put_object(
        Bucket=BUCKET, Key=f"{project_uuid}/store/store.json", Body=json.dumps(file)
    )
    store = workspace.store(f"s3://{BUCKET}/{project_uuid}/store")
    claims = {claim.id for claim in store.claims()}

    # When
    response = _commit(datarecord_api, headers, project_uuid, missing)

    # Then
    assert response.status_code == 502, response.text
    assert (
        f"points to revision {missing}, which the store does not hold"
        in (response.json()["detail"]["message"])
    )
    assert {claim.id for claim in store.claims()} == claims, "the failure comes before any claim"


@DATARECORD_SESSIONS
def test_commit_datarecord_revision_conflicts_when_the_reference_moved_meanwhile(
    datarecord_api: TestClient,
    headers: dict[str, str],
    s3_client: S3Client,
    workspace: Workspace,
    project_with_draft: tuple[str, UUID],
) -> None:
    # Given
    project_uuid, base = project_with_draft
    elsewhere = uuid4()

    def move_draft(file: dict[str, Any]) -> None:
        file["references"]["draft"]["revision"] = str(elsewhere)

    # When
    with _foreign_writes(s3_client, project_uuid, move_draft, times=1):
        response = _commit(datarecord_api, headers, project_uuid, base)

    # Then
    assert response.status_code == 409
    new = _child_scenario(workspace, project_uuid, base)
    detail = response.json()["detail"]["message"]
    assert str(elsewhere) in detail
    assert str(new) in detail, "the conflict names the committed revision no reference reaches"
    assert _store_file(s3_client, project_uuid)["references"]["draft"]["revision"] == str(elsewhere)


@contextmanager
def _conditional_writes(s3_client: S3Client) -> Iterator[list[str]]:
    """The keys of the conditional writes made inside the block."""
    keys: list[str] = []

    def record(params: dict[str, Any], **_: Any) -> None:
        if "IfMatch" in params:
            keys.append(params["Key"])

    s3_client.meta.events.register("before-parameter-build.s3.PutObject", record)
    try:
        yield keys
    finally:
        s3_client.meta.events.unregister("before-parameter-build.s3.PutObject", record)


def _result_reference(revision: UUID, run: UUID, step: str = "solve") -> StoreReference:
    return StoreReference(
        revision=revision,
        base="base",
        label=f"Base case: {step}",
        kind="result",
        run=run,
        step=step,
    )


def test_add_references_adds_the_new_ones_in_one_write(
    s3_client: S3Client, store_file_service: DatarecordStoreFileService, project_with_store
) -> None:
    # Given
    project_uuid, _ = project_with_store
    run = uuid4()
    new = {f"base/{step}-1": _result_reference(uuid4(), run, step) for step in ("first", "second")}

    # When
    with _conditional_writes(s3_client) as writes:
        stored = store_file_service.add_references(UUID(project_uuid), "store", new)

    # Then
    assert stored == new
    assert len(writes) == 1, "one write for the whole batch"
    references = _store_file(s3_client, project_uuid)["references"]
    for name, reference in new.items():
        assert references[name] == {
            "revision": str(reference.revision),
            "base": "base",
            "label": reference.label,
            "kind": "result",
            "run": str(run),
            "step": reference.step,
        }, "run, step and kind persist in store.json"


def test_add_references_leaves_an_existing_name_untouched(
    s3_client: S3Client, store_file_service: DatarecordStoreFileService, project_with_store
) -> None:
    # Given
    project_uuid, expected = project_with_store
    solved = expected.references[1]
    taken = _result_reference(uuid4(), uuid4())
    fresh = _result_reference(uuid4(), uuid4(), "fresh")

    # When
    stored = store_file_service.add_references(
        UUID(project_uuid), "store", {"solved": taken, "fresh": fresh}
    )

    # Then
    assert stored["fresh"] == fresh
    assert stored["solved"].revision == solved.revision, "the stored reference is returned"
    references = _store_file(s3_client, project_uuid)["references"]
    assert references["solved"]["revision"] == str(solved.revision)
    assert references["fresh"]["revision"] == str(fresh.revision)


@pytest.mark.parametrize("batch", ["empty", "no_new_name"])
def test_add_references_without_a_new_name_does_not_write(
    batch: str,
    s3_client: S3Client,
    store_file_service: DatarecordStoreFileService,
    project_with_store,
) -> None:
    # Given
    project_uuid, _ = project_with_store
    before = _store_file(s3_client, project_uuid)
    references = {} if batch == "empty" else {"solved": _result_reference(uuid4(), uuid4())}

    # When
    with _conditional_writes(s3_client) as writes:
        stored = store_file_service.add_references(UUID(project_uuid), "store", references)

    # Then
    assert writes == [], "nothing new, so no write"
    assert list(stored) == list(references)
    assert _store_file(s3_client, project_uuid) == before


def test_add_references_twice_is_a_no_op(
    s3_client: S3Client, store_file_service: DatarecordStoreFileService, project_with_store
) -> None:
    # Given
    project_uuid, _ = project_with_store
    new = {"base/solve-1": _result_reference(uuid4(), uuid4())}
    store_file_service.add_references(UUID(project_uuid), "store", new)

    # When
    with _conditional_writes(s3_client) as writes:
        stored = store_file_service.add_references(UUID(project_uuid), "store", new)

    # Then
    assert stored == new
    assert writes == []


@pytest.mark.parametrize(
    ("times", "adds"),
    [(1, True), (5, False)],
    ids=["retries_after_a_foreign_change", "gives_up_after_repeated_foreign_changes"],
)
def test_add_references_retries_after_a_foreign_change(
    times: int,
    adds: bool,
    s3_client: S3Client,
    store_file_service: DatarecordStoreFileService,
    project_with_store,
) -> None:
    # Given
    project_uuid, _ = project_with_store
    new = {"base/solve-1": _result_reference(uuid4(), uuid4())}

    # When
    with (
        _foreign_writes(s3_client, project_uuid, _relabel_base, times=times),
        nullcontext() if adds else pytest.raises(HTTPException, match="^503: "),
    ):
        store_file_service.add_references(UUID(project_uuid), "store", new)

    # Then
    references = _store_file(s3_client, project_uuid)["references"]
    assert ("base/solve-1" in references) == adds
    assert references["base"]["label"].startswith("Relabelled elsewhere"), (
        "the other change survives"
    )


def test_add_references_refuses_the_root(
    s3_client: S3Client, store_file_service: DatarecordStoreFileService, project_with_store
) -> None:
    # Given
    project_uuid, _ = project_with_store
    before = _store_file(s3_client, project_uuid)

    # When
    with pytest.raises(HTTPException) as excinfo:
        store_file_service.add_references(
            UUID(project_uuid), "store", {"base": _result_reference(uuid4(), uuid4())}
        )

    # Then
    assert excinfo.value.status_code == 409
    assert _store_file(s3_client, project_uuid) == before


def test_add_references_to_an_unknown_store_is_not_found(
    store_file_service: DatarecordStoreFileService, project_with_store
) -> None:
    # Given
    project_uuid, _ = project_with_store

    # When / Then
    with pytest.raises(StoreNotFoundError):
        store_file_service.add_references(
            UUID(project_uuid), "missing", {"x": _result_reference(uuid4(), uuid4())}
        )
