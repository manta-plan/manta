# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from collections.abc import Callable
from uuid import UUID

from botocore.exceptions import ClientError
from fastapi import Depends, HTTPException
from mypy_boto3_s3.client import S3Client

from manta.config.s3_config import get_s3_client, s3_bucket_name
from manta.routes.v1.requests.datarecord_reference_request import (
    CreateDatarecordReferenceRequest,
    UpdateDatarecordReferenceRequest,
)
from manta.services.datarecord_store_file import (
    ROOT_REFERENCE,
    STORE_FILE,
    StoreFile,
    StoreReference,
    store_file_key,
    store_not_found,
)
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.datarecord_store_result import StoreReferenceResult
from manta.services.user_service import UserService

WRITE_ATTEMPTS = 5

_EDIT_ROOT_HINT = "which is not edited; create a reference on it and commit to that one"


class StoreReferences:
    """The references in the `store.json` of a project's stores, which only the BE writes.

    Each change reads the file with its ETag, checks and changes it, and writes it back with
    `If-Match`. A 412 means another writer changed the file since the read, maybe on another
    reference, so the change runs again on a fresh read: only its check decides a conflict.
    Nothing here checks the ownership of the project.

    The reference named `ROOT_REFERENCE` is the root scenario: it is neither created,
    renamed, deleted nor moved here, and no other reference takes its name.
    """

    def __init__(
        self,
        client: S3Client = Depends(get_s3_client),
        bucket: str = Depends(s3_bucket_name),
    ) -> None:
        self.client = client
        self.bucket = bucket

    def create(
        self, project_uuid: UUID, store: str, request: CreateDatarecordReferenceRequest
    ) -> StoreReferenceResult:
        _refuse_root(request.name, store, "pick another name for the new reference")

        def change(file: StoreFile) -> StoreReferenceResult:
            _refuse_taken(file, request.name, store)
            base = file.references.get(request.base)
            if base is None:
                raise HTTPException(
                    status_code=422,
                    detail=f"base {request.base!r} names no reference of store {store!r}",
                )
            _expect_revision(base, request.base, store, request.revision)
            reference = StoreReference(
                revision=request.revision,
                base=request.base,
                label=request.label,
                description=request.description,
            )
            file.references[request.name] = reference
            return _result(request.name, reference)

        return self._change(project_uuid, store, change)

    def update(
        self,
        project_uuid: UUID,
        store: str,
        name: str,
        request: UpdateDatarecordReferenceRequest,
    ) -> StoreReferenceResult:
        new = request.name or name
        renamed = new != name
        if renamed:
            _refuse_root(name, store, "which keeps its name")
            _refuse_root(new, store, "pick another name")
        changes = request.model_dump(exclude_unset=True, exclude={"name"})

        def change(file: StoreFile) -> StoreReferenceResult:
            reference = _reference(file, name, store).model_copy(update=changes)
            if renamed:
                _refuse_taken(file, new, store)
                _rebase(file, name, new)
            file.references = dict(
                (new, reference) if key == name else (key, value)
                for key, value in file.references.items()
            )
            return _result(new, reference)

        return self._change(project_uuid, store, change)

    def delete(self, project_uuid: UUID, store: str, name: str) -> None:
        """Delete reference `name`; the references made from it then count as made from
        the one it was made from."""
        _refuse_root(name, store, "which is not deleted")

        def change(file: StoreFile) -> None:
            _reference(file, name, store)
            _rebase(file, name, file.references.pop(name).base)

        self._change(project_uuid, store, change)

    def move(
        self, project_uuid: UUID, store: str, name: str, expected: UUID, revision: UUID
    ) -> StoreReferenceResult:
        """Move reference `name` from revision `expected` to `revision`: the compare-and-swap
        that confirms a commit.

        It refuses the root scenario and a reference that no longer points to `expected`. It
        does not compare the kinds of the two revisions: a kind is fixed at the claim, so the
        caller checks it once, before.
        """
        _refuse_root(name, store, _EDIT_ROOT_HINT)

        def change(file: StoreFile) -> StoreReferenceResult:
            reference = _reference(file, name, store)
            _expect_revision(reference, name, store, expected)
            reference.revision = revision
            return _result(name, reference)

        return self._change(project_uuid, store, change)

    def expect(self, project_uuid: UUID, store: str, name: str, expected: UUID) -> None:
        """Refuse what `move` would refuse, before any work towards the move starts."""
        _refuse_root(name, store, _EDIT_ROOT_HINT)
        file, _ = self._read(store_file_key(project_uuid, store), project_uuid, store)
        _expect_revision(_reference(file, name, store), name, store, expected)

    def _change[T](self, project_uuid: UUID, store: str, change: Callable[[StoreFile], T]) -> T:
        key = store_file_key(project_uuid, store)
        for _ in range(WRITE_ATTEMPTS):
            file, etag = self._read(key, project_uuid, store)
            result = change(file)
            if self._write(key, file, etag):
                return result
        raise HTTPException(
            status_code=503,
            detail=f"The {STORE_FILE} of store {store!r} in project {project_uuid} changed "
            f"before each of {WRITE_ATTEMPTS} writes, retry the request",
        )

    def _read(self, key: str, project_uuid: UUID, store: str) -> tuple[StoreFile, str]:
        try:
            response = self.client.get_object(Bucket=self.bucket, Key=key)
        except self.client.exceptions.NoSuchKey:
            raise store_not_found(project_uuid, store) from None
        return StoreFile.model_validate_json(response["Body"].read()), response["ETag"]

    def _write(self, key: str, file: StoreFile, etag: str) -> bool:
        try:
            self.client.put_object(
                Bucket=self.bucket,
                Key=key,
                Body=file.model_dump_json(exclude_none=True, indent=2),
                ContentType="application/json",
                IfMatch=etag,
            )
        except ClientError as error:
            if error.response["ResponseMetadata"]["HTTPStatusCode"] not in (409, 412):
                raise
            return False
        return True


class DatarecordReferenceService:
    def __init__(
        self,
        references: StoreReferences = Depends(),
        user_service: UserService = Depends(),
    ) -> None:
        self.references = references
        self.user_service = user_service

    def create_reference(
        self,
        project_uuid: UUID,
        store: str,
        request: CreateDatarecordReferenceRequest,
        user: AuthenticatedUserResult,
    ) -> StoreReferenceResult:
        self.user_service.get_owned_project(project_uuid, user)
        return self.references.create(project_uuid, store, request)

    def update_reference(
        self,
        project_uuid: UUID,
        store: str,
        name: str,
        request: UpdateDatarecordReferenceRequest,
        user: AuthenticatedUserResult,
    ) -> StoreReferenceResult:
        self.user_service.get_owned_project(project_uuid, user)
        return self.references.update(project_uuid, store, name, request)

    def delete_reference(
        self, project_uuid: UUID, store: str, name: str, user: AuthenticatedUserResult
    ) -> None:
        self.user_service.get_owned_project(project_uuid, user)
        self.references.delete(project_uuid, store, name)


def _reference(file: StoreFile, name: str, store: str) -> StoreReference:
    reference = file.references.get(name)
    if reference is None:
        raise HTTPException(
            status_code=404, detail=f"Reference {name!r} not found in store {store!r}"
        )
    return reference


def _refuse_taken(file: StoreFile, name: str, store: str) -> None:
    if name in file.references:
        raise HTTPException(
            status_code=409, detail=f"Reference {name!r} already exists in store {store!r}"
        )


def _expect_revision(
    reference: StoreReference,
    name: str,
    store: str,
    expected: UUID,
) -> None:
    if reference.revision == expected:
        return
    raise HTTPException(
        status_code=409,
        detail=f"Reference {name!r} of store {store!r} points to revision "
        f"{reference.revision}, not {expected}; list the references again",
    )


def _refuse_root(name: str, store: str, hint: str) -> None:
    if name == ROOT_REFERENCE:
        raise HTTPException(
            status_code=409,
            detail=f"Reference {name!r} is the root scenario of store {store!r}, {hint}",
        )


def _rebase(file: StoreFile, old: str, new: str | None) -> None:
    for reference in file.references.values():
        if reference.base == old:
            reference.base = new


def _result(name: str, reference: StoreReference) -> StoreReferenceResult:
    return StoreReferenceResult.model_validate({**reference.model_dump(), "name": name})
