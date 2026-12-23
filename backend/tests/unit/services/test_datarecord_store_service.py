# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import json
from collections.abc import Iterator
from pathlib import Path
from uuid import uuid4

import pytest
from datarecord import Workspace
from fastapi import HTTPException
from pydantic import ValidationError

from manta.entities import Project
from manta.services.datarecord_store_service import DatarecordStoreService
from manta.services.errors import AuthorizationError, BackendError, NotFoundError
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.datarecord_store_result import DatarecordStoreResult
from manta.services.user_service import UserService


@pytest.fixture
def workspace() -> Iterator[Workspace]:
    workspace = Workspace()
    yield workspace
    workspace.close()


@pytest.fixture
def project() -> Project:
    project = Project(name="North Sea Wind", owner_id=1)
    project.id = 10
    project.uuid = uuid4()
    return project


def _user(user_id: int = 1) -> AuthenticatedUserResult:
    return AuthenticatedUserResult(id=user_id, uuid=uuid4(), username="alice")


def _service(
    workspace: Workspace, root: Path, project: Project | None, mock_db_class
) -> DatarecordStoreService:
    db = mock_db_class({Project: project})
    return DatarecordStoreService(workspace=workspace, root=str(root), user_service=UserService(db))


def test_list_stores_returns_the_folders_with_a_store_file(
    workspace, project, tmp_path, mock_db_class, build_datarecord_store
) -> None:
    # Given
    build_datarecord_store(workspace, f"{tmp_path}/{project.uuid}/b-store")
    workspace.store(f"{tmp_path}/{project.uuid}/incomplete").claim(parent=None)
    for name in ["a-store", ".hidden"]:
        (tmp_path / str(project.uuid) / name).mkdir()
        (tmp_path / str(project.uuid) / name / "store.json").write_text(
            json.dumps({"label": "A", "references": {}})
        )
    service = _service(workspace, tmp_path, project, mock_db_class)

    # When
    result = service.list_stores(project.uuid, user=_user())

    # Then
    assert result.items == [
        DatarecordStoreResult(name="a-store", label="A", description=None),
        DatarecordStoreResult(
            name="b-store", label="Test store", description="A base scenario and one result."
        ),
    ]


def test_list_stores_of_a_project_without_files_is_empty(
    workspace, project, tmp_path, mock_db_class
) -> None:
    # Given
    service = _service(workspace, tmp_path, project, mock_db_class)

    # When
    result = service.list_stores(project.uuid, user=_user())

    # Then
    assert result.items == []


_PYPSA_EUR_ATTRIBUTION = (
    "Built with PyPSA-Eur (CC-BY-4.0, The PyPSA-Eur Authors) with this [configuration]"
    "(https://github.com/open-energy-transition/pypsa-eur/blob/dev/pypsa-eur-datarecords/config/"
    "test/config.keep-assets-perfect-hr-si.yaml). For the data sources used in PyPSA-Eur, refer "
    "to the [data inventory]"
    "(https://pypsa-eur.readthedocs.io/en/latest/data_sources/#data-inventory)."
)


@pytest.mark.parametrize(
    ("store", "description"),
    [
        (
            "HRV-SVN-aggregated",
            "The model the perfect-foresight solve receives, and its results. "
            f"{_PYPSA_EUR_ATTRIBUTION} "
            "Processed by the Manta team (CC-BY-4.0, Manta contributors).",
        ),
        (
            "HRV-SVN-full-res",
            f"Unsolved, for the weather year 2013 only. {_PYPSA_EUR_ATTRIBUTION}",
        ),
        (
            "HRV-SVN-full-res-incl-results",
            "Inputs for the weather year 2013, and the results of one "
            f"capacity-expansion-plus-dispatch run. {_PYPSA_EUR_ATTRIBUTION} "
            "Processed by the Manta team (CC-BY-4.0, Manta contributors).",
        ),
        (
            "ac-dc-meshed",
            "A small example that solves in under a second. From the [PyPSA documentation]"
            "(https://docs.pypsa.org/latest/examples/ac-dc-lopf/) (CC-BY-4.0, PyPSA Contributors).",
        ),
        (
            "model-energy",
            "A single-node capacity expansion example. From the [PyPSA documentation]"
            "(https://docs.pypsa.org/latest/examples/capacity-expansion-planning-single-node/) "
            "(CC-BY-4.0, PyPSA Contributors).",
        ),
    ],
)
def test_list_stores_describes_an_example_store_with_its_attribution(
    store, description, workspace, project, tmp_path, mock_db_class
) -> None:
    # Given
    (tmp_path / str(project.uuid) / store).mkdir(parents=True)
    (tmp_path / str(project.uuid) / store / "store.json").write_text(
        json.dumps({"label": "Example", "description": "Without attribution.", "references": {}})
    )
    service = _service(workspace, tmp_path, project, mock_db_class)

    # When
    result = service.list_stores(project.uuid, user=_user())

    # Then
    assert result.items == [
        DatarecordStoreResult(name=store, label="Example", description=description)
    ], "an example store's description carries its attribution, whatever its store.json says"


@pytest.mark.parametrize("description", ["Its own description.", None])
def test_list_stores_keeps_the_description_of_any_other_store(
    description, workspace, project, tmp_path, mock_db_class
) -> None:
    # Given
    (tmp_path / str(project.uuid) / "open-tyndp-NT-cy2009-cba").mkdir(parents=True)
    (tmp_path / str(project.uuid) / "open-tyndp-NT-cy2009-cba" / "store.json").write_text(
        json.dumps({"label": "TYNDP", "description": description, "references": {}})
    )
    service = _service(workspace, tmp_path, project, mock_db_class)

    # When
    result = service.list_stores(project.uuid, user=_user())

    # Then
    assert result.items == [
        DatarecordStoreResult(
            name="open-tyndp-NT-cy2009-cba", label="TYNDP", description=description
        )
    ]


def test_list_revisions_returns_revisions_and_references(
    workspace, project, tmp_path, mock_db_class, build_datarecord_store
) -> None:
    # Given
    expected = build_datarecord_store(workspace, f"{tmp_path}/{project.uuid}/store")
    service = _service(workspace, tmp_path, project, mock_db_class)

    # When
    result = service.list_revisions(project.uuid, "store", user=_user())

    # Then
    assert result == expected


def test_list_revisions_shows_a_new_revision_at_the_next_listing(
    workspace, project, tmp_path, mock_db_class, build_datarecord_store
) -> None:
    # Given
    store = workspace.store(f"{tmp_path}/{project.uuid}/store")
    build_datarecord_store(workspace, store.uri)
    service = _service(workspace, tmp_path, project, mock_db_class)
    before = service.list_revisions(project.uuid, "store", user=_user())
    [claim] = store.claims()
    claim.commit(store.revision(claim.parent).record)

    # When
    after = service.list_revisions(project.uuid, "store", user=_user())

    # Then
    committed = before.revisions[-1].model_copy(update={"status": "committed"})
    assert after.revisions == [*before.revisions[:-1], committed]


def test_list_revisions_reports_the_kind_of_the_reference_before_that_of_the_revision(
    workspace, project, tmp_path, mock_db_class, build_datarecord_store
) -> None:
    # Given
    store = workspace.store(f"{tmp_path}/{project.uuid}/store")
    expected = build_datarecord_store(workspace, store.uri)
    base = store.revision(expected.revisions[0].id)
    bare = store.claim(parent=base)
    bare.commit(base.record)
    run = uuid4()
    store_file = tmp_path / str(project.uuid) / "store" / "store.json"
    file = json.loads(store_file.read_text())
    file["references"]["bare"] = {
        "revision": str(bare.id),
        "base": "base",
        "label": "Bare",
        "kind": "result",
        "run": str(run),
        "step": "solve",
    }
    store_file.write_text(json.dumps(file))
    service = _service(workspace, tmp_path, project, mock_db_class)

    # When
    result = service.list_revisions(project.uuid, "store", user=_user())

    # Then
    kinds = {reference.name: reference.kind for reference in result.references}
    assert kinds == {"base": "scenario", "solved": "result", "bare": "result"}, (
        "the reference carries its own kind and the others keep that of their revision"
    )
    assert next(r for r in result.revisions if r.id == bare.id).kind is None


def test_list_revisions_of_an_unknown_store_is_not_found(
    workspace, project, tmp_path, mock_db_class
) -> None:
    # Given
    service = _service(workspace, tmp_path, project, mock_db_class)

    # When / Then
    with pytest.raises(HTTPException) as excinfo:
        service.list_revisions(project.uuid, "missing", user=_user())
    assert excinfo.value.status_code == 404
    assert f"/v1/projects/{project.uuid}/datarecord-stores" in excinfo.value.detail


LISTINGS = [
    lambda service, project_uuid, user: service.list_stores(project_uuid, user=user),
    lambda service, project_uuid, user: service.list_revisions(project_uuid, "store", user=user),
]
STORES, REVISIONS = LISTINGS


@pytest.mark.parametrize(
    ("listing", "store_file", "meta", "error", "match"),
    [
        (STORES, {"label": "A"}, {}, ValidationError, "references"),
        (REVISIONS, {"label": "A"}, {}, ValidationError, "references"),
        (
            REVISIONS,
            {"label": "A", "references": {}},
            {"manta.run": "run-1"},
            ValidationError,
            "run",
        ),
        (
            REVISIONS,
            {"label": "A", "references": {"gone": {"revision": str(uuid4()), "label": "Gone"}}},
            {},
            BackendError,
            "'store'.*'gone'",
        ),
    ],
    ids=["stores_malformed_file", "revisions_malformed_file", "non_uuid_run", "dangling_reference"],
)
def test_listing_fails_on_malformed_store_data(
    listing, store_file, meta, error, match, workspace, project, tmp_path, mock_db_class
) -> None:
    # Given
    workspace.store(f"{tmp_path}/{project.uuid}/store").claim(parent=None, meta=meta)
    (tmp_path / str(project.uuid) / "store" / "store.json").write_text(json.dumps(store_file))
    service = _service(workspace, tmp_path, project, mock_db_class)

    # When / Then
    with pytest.raises(error, match=match):
        listing(service, project.uuid, _user())


@pytest.mark.parametrize("listing", LISTINGS, ids=["stores", "revisions"])
@pytest.mark.parametrize(
    ("exists", "error", "status_code"),
    [(True, AuthorizationError, 403), (False, HTTPException, 404)],
    ids=["foreign_project", "unknown_project"],
)
def test_listing_needs_an_owned_project(
    listing, exists, error, status_code, workspace, project, tmp_path, mock_db_class
) -> None:
    # Given
    service = _service(workspace, tmp_path, project if exists else None, mock_db_class)

    # When / Then
    with pytest.raises(error) as excinfo:
        listing(service, project.uuid, _user(user_id=2))
    assert excinfo.value.status_code == status_code


def test_record_contents_has_the_labels_of_the_dimensions_asked_for(
    workspace, project, tmp_path, mock_db_class, build_datarecord_store
) -> None:
    # Given
    url = f"{tmp_path}/{project.uuid}/store"
    revision = build_datarecord_store(workspace, url).references[0].revision
    service = _service(workspace, tmp_path, project, mock_db_class)

    # When
    contents, without_labels = (
        service.record_contents(project.uuid, url, revision, dims, _user())
        for dims in (frozenset({"period"}), frozenset())
    )

    # Then
    assert contents.coordinates == {"period": {2030, 2050}}
    assert without_labels.coordinates == {}
    assert contents.dims.keys() == {"period"}, "the record has no entities"


def test_record_contents_reads_a_revision_once(
    workspace, project, tmp_path, mock_db_class, build_datarecord_store
) -> None:
    # Given
    url = f"{tmp_path}/{project.uuid}/store"
    revision = build_datarecord_store(workspace, url).references[0].revision
    service = _service(workspace, tmp_path, project, mock_db_class)
    asked = (project.uuid, url, revision, frozenset({"period"}))

    # When
    first = service.record_contents(*asked, _user())
    again = service.record_contents(*asked, _user())

    # Then
    assert again is first
    with pytest.raises(AuthorizationError):
        service.record_contents(*asked, _user(user_id=2))


@pytest.mark.parametrize(
    "path",
    [
        "../{other}/store",
        "../example-data/store",
        "./../{other}/store",
        "%2e%2e/{other}/store",
        "store/../../{other}/store",
        "nested/store",
        "store?versionId=1",
        "",
    ],
)
def test_record_contents_refuses_a_store_outside_the_projects_storage(
    path, workspace, project, tmp_path, mock_db_class
) -> None:
    # Given
    service = _service(workspace, tmp_path, project, mock_db_class)
    url = f"{tmp_path}/{project.uuid}/{path.format(other=uuid4())}"

    # When / Then
    with pytest.raises(AuthorizationError):
        service.record_contents(project.uuid, url, uuid4(), frozenset(), _user())


@pytest.mark.parametrize(
    "url",
    ["{root}/{other}/store", "s3://other-bucket/{project}/store", "file:///{project}/store"],
    ids=["other_project", "other_bucket", "other_scheme"],
)
def test_record_contents_refuses_a_store_that_is_not_the_projects(
    url, workspace, project, tmp_path, mock_db_class
) -> None:
    # Given
    service = _service(workspace, tmp_path, project, mock_db_class)
    store_url = url.format(root=tmp_path, other=uuid4(), project=project.uuid)

    # When / Then
    with pytest.raises(AuthorizationError):
        service.record_contents(project.uuid, store_url, uuid4(), frozenset(), _user())


def test_record_contents_of_an_unknown_revision_raises_404(
    workspace, project, tmp_path, mock_db_class, build_datarecord_store
) -> None:
    # Given
    url = f"{tmp_path}/{project.uuid}/store"
    build_datarecord_store(workspace, url)
    service = _service(workspace, tmp_path, project, mock_db_class)

    # When / Then
    with pytest.raises(NotFoundError) as exc_info:
        service.record_contents(project.uuid, url, uuid4(), frozenset(), _user())
    assert (exc_info.value.status_code, exc_info.value.code) == (404, "record.revision_missing")
