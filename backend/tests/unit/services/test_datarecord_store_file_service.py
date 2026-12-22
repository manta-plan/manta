# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import io
import json
from collections.abc import Callable
from typing import Any
from uuid import uuid4

import pytest
from botocore.exceptions import ClientError
from fastapi import HTTPException

from manta.services.datarecord_store_file_service import (
    LABEL_TAKEN,
    DatarecordStoreFileService,
    UpdateReferenceChanges,
    store_file_key,
)
from manta.services.results.datarecord_store_result import StoreReferenceResult

PROJECT = uuid4()
STORE = "store"
KEY = store_file_key(PROJECT, STORE)
BASE_REVISION = uuid4()


class _NoSuchKeyError(Exception):
    pass


class _FakeS3Client:
    """One bucket in memory whose `put_object` honours `IfMatch` like S3. `before_write`
    runs once, before the first write, to stand in for a concurrent writer."""

    def __init__(self, file: dict[str, Any]) -> None:
        self.body = json.dumps(file)
        self.version = 0
        self.writes = 0
        self.before_write: Callable[[], None] | None = None
        self.exceptions = type("Exceptions", (), {"NoSuchKey": _NoSuchKeyError})

    def get_object(self, **_: Any) -> dict[str, Any]:
        return {"Body": io.BytesIO(self.body.encode()), "ETag": str(self.version)}

    def put_object(self, **kwargs: Any) -> None:
        if self.before_write is not None:
            before_write, self.before_write = self.before_write, None
            before_write()
        if kwargs["IfMatch"] != str(self.version):
            raise ClientError(
                {
                    "Error": {"Code": "PreconditionFailed"},
                    "ResponseMetadata": {"HTTPStatusCode": 412},
                },
                "PutObject",
            )
        self.body = kwargs["Body"]
        self.version += 1
        self.writes += 1

    def file(self) -> dict[str, Any]:
        return json.loads(self.body)

    def add(self, name: str, label: str) -> None:
        file = self.file()
        file["references"][name] = {"revision": str(BASE_REVISION), "base": "base", "label": label}
        self.body = json.dumps(file)
        self.version += 1


@pytest.fixture
def s3_client() -> _FakeS3Client:
    return _FakeS3Client(
        {
            "label": "Store",
            "references": {
                "base": {"revision": str(BASE_REVISION), "label": "Base case"},
                "cheap-wind": {
                    "revision": str(BASE_REVISION),
                    "base": "base",
                    "label": "Cheaper offshore wind",
                },
            },
        }
    )


@pytest.fixture
def service(s3_client: _FakeS3Client) -> DatarecordStoreFileService:
    return DatarecordStoreFileService(s3_client, "bucket")  # type: ignore[arg-type]


def _create(service: DatarecordStoreFileService, name: str, label: str) -> StoreReferenceResult:
    return service.create_reference(
        PROJECT,
        STORE,
        name=name,
        base="base",
        revision=BASE_REVISION,
        label=label,
        description=None,
    )


@pytest.mark.parametrize(
    "label",
    ["Cheaper offshore wind", "cheaper OFFSHORE wind", "  Cheaper offshore wind  ", "Base case"],
    ids=["same", "other_case", "surrounding_whitespace", "root_label"],
)
def test_create_reference_refuses_a_label_taken(
    label: str, service: DatarecordStoreFileService, s3_client: _FakeS3Client
) -> None:
    # Given
    before = s3_client.file()

    # When
    with pytest.raises(HTTPException) as error:
        _create(service, "cheap-wind-2", label)

    # Then
    assert error.value.status_code == 409
    assert error.value.detail == LABEL_TAKEN.format(label=label.strip())
    assert s3_client.file() == before, "store.json is unchanged"


def test_label_taken_reads_as_product_text() -> None:
    # Given
    label = "Cheaper offshore wind"

    # When
    detail = LABEL_TAKEN.format(label=label)

    # Then
    assert detail == (
        "A scenario called \u201cCheaper offshore wind\u201d already exists in this project. "
        "Pick another name."
    ), "the frontend shows this detail as it is"


def test_create_reference_takes_a_new_label(
    service: DatarecordStoreFileService, s3_client: _FakeS3Client
) -> None:
    # When
    result = _create(service, "dear-wind", "Dearer offshore wind")

    # Then
    assert result.label == "Dearer offshore wind"
    assert s3_client.file()["references"]["dear-wind"]["label"] == "Dearer offshore wind"


def test_create_reference_refuses_a_label_a_concurrent_create_took(
    service: DatarecordStoreFileService, s3_client: _FakeS3Client
) -> None:
    # Given
    s3_client.before_write = lambda: s3_client.add("other", "Dearer offshore wind")

    # When
    with pytest.raises(HTTPException) as error:
        _create(service, "dear-wind", "Dearer offshore wind")

    # Then
    assert error.value.status_code == 409, "the retry on a fresh read sees the concurrent label"
    assert "dear-wind" not in s3_client.file()["references"]
    assert s3_client.writes == 0


def test_create_reference_refuses_the_label_of_a_concurrent_create_of_the_same_name(
    service: DatarecordStoreFileService, s3_client: _FakeS3Client
) -> None:
    # Given
    s3_client.before_write = lambda: s3_client.add("dear-wind", "Dearer offshore wind")

    # When
    with pytest.raises(HTTPException) as error:
        _create(service, "dear-wind", "dearer offshore wind")

    # Then
    assert error.value.status_code == 409
    assert error.value.detail == LABEL_TAKEN.format(label="dearer offshore wind"), (
        "the later of two saves of one scenario name is asked for another name, not told "
        "that its reference exists"
    )
    assert s3_client.file()["references"]["dear-wind"]["label"] == "Dearer offshore wind", (
        "the first save keeps its reference"
    )
    assert s3_client.writes == 0


def test_create_reference_refuses_a_name_taken_under_another_label(
    service: DatarecordStoreFileService, s3_client: _FakeS3Client
) -> None:
    # Given
    s3_client.before_write = lambda: s3_client.add("dear-wind", "Dear wind!")

    # When
    with pytest.raises(HTTPException) as error:
        _create(service, "dear-wind", "Dearer offshore wind")

    # Then
    assert error.value.status_code == 409
    assert error.value.detail == "Reference 'dear-wind' already exists in store 'store'", (
        "a free label does not hide a taken reference name"
    )
    assert s3_client.writes == 0


def test_update_reference_refuses_a_label_a_concurrent_create_took(
    service: DatarecordStoreFileService, s3_client: _FakeS3Client
) -> None:
    # Given
    s3_client.before_write = lambda: s3_client.add("dear-wind", "Dearer offshore wind")

    # When
    with pytest.raises(HTTPException) as error:
        service.update_reference(
            PROJECT, STORE, "cheap-wind", UpdateReferenceChanges(label="Dearer offshore wind")
        )

    # Then
    assert error.value.status_code == 409
    assert error.value.detail == LABEL_TAKEN.format(label="Dearer offshore wind"), (
        "the retry on a fresh read sees the concurrent label"
    )
    assert s3_client.file()["references"]["cheap-wind"]["label"] == "Cheaper offshore wind"
    assert s3_client.writes == 0


def test_update_reference_refuses_the_label_of_a_concurrent_create_while_renaming_to_its_name(
    service: DatarecordStoreFileService, s3_client: _FakeS3Client
) -> None:
    # Given
    s3_client.before_write = lambda: s3_client.add("dear-wind", "Dearer offshore wind")

    # When
    with pytest.raises(HTTPException) as error:
        service.update_reference(
            PROJECT,
            STORE,
            "cheap-wind",
            UpdateReferenceChanges(name="dear-wind", label="Dearer offshore wind"),
        )

    # Then
    assert error.value.status_code == 409
    assert error.value.detail == LABEL_TAKEN.format(label="Dearer offshore wind"), (
        "a taken label is refused before a taken name"
    )
    assert "cheap-wind" in s3_client.file()["references"]
    assert s3_client.writes == 0


@pytest.mark.parametrize(
    "label", ["Cheaper offshore wind", "CHEAPER offshore wind "], ids=["same", "other_case"]
)
def test_update_reference_refuses_a_label_taken(
    label: str, service: DatarecordStoreFileService, s3_client: _FakeS3Client
) -> None:
    # Given
    s3_client.add("dear-wind", "Dearer offshore wind")
    before = s3_client.file()

    # When
    with pytest.raises(HTTPException) as error:
        service.update_reference(PROJECT, STORE, "dear-wind", UpdateReferenceChanges(label=label))

    # Then
    assert error.value.status_code == 409
    assert error.value.detail == LABEL_TAKEN.format(label=label.strip())
    assert s3_client.file() == before, "store.json is unchanged"


def test_update_reference_refuses_a_label_taken_while_renaming(
    service: DatarecordStoreFileService, s3_client: _FakeS3Client
) -> None:
    # Given
    s3_client.add("dear-wind", "Dearer offshore wind")

    # When
    with pytest.raises(HTTPException) as error:
        service.update_reference(
            PROJECT,
            STORE,
            "dear-wind",
            UpdateReferenceChanges(name="renamed", label="Cheaper offshore wind"),
        )

    # Then
    assert error.value.status_code == 409
    assert "renamed" not in s3_client.file()["references"]


@pytest.mark.parametrize(
    "label",
    ["Cheaper offshore wind", "cheaper offshore wind"],
    ids=["own_label", "own_label_other_case"],
)
def test_update_reference_keeps_its_own_label(
    label: str, service: DatarecordStoreFileService, s3_client: _FakeS3Client
) -> None:
    # When
    result = service.update_reference(
        PROJECT, STORE, "cheap-wind", UpdateReferenceChanges(label=label, description="Again.")
    )

    # Then
    assert result.label == label
    assert s3_client.file()["references"]["cheap-wind"]["description"] == "Again."


def test_update_reference_without_a_label_ignores_an_existing_duplicate(
    service: DatarecordStoreFileService, s3_client: _FakeS3Client
) -> None:
    # Given
    s3_client.add("twin", "Cheaper offshore wind")

    # When
    result = service.update_reference(
        PROJECT,
        STORE,
        "twin",
        UpdateReferenceChanges(description="Saved before labels were unique."),
    )

    # Then
    assert result.description == "Saved before labels were unique."
