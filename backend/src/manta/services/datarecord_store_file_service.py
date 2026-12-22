# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from collections.abc import Callable
from dataclasses import dataclass
from uuid import UUID

from botocore.exceptions import ClientError
from fastapi import Depends, HTTPException
from mypy_boto3_s3.client import S3Client
from pydantic import BaseModel, ConfigDict

from manta.config.s3_config import get_s3_client, s3_bucket_name
from manta.services.errors import StoreNotFoundError
from manta.services.results.datarecord_store_result import StoreReferenceResult

STORE_FILE = "store.json"

ROOT_REFERENCE = "base"

WRITE_ATTEMPTS = 5

_EDIT_ROOT_HINT = "which is not edited; create a reference on it and commit to that one"

LABEL_TAKEN = "A scenario called “{label}” already exists in this project. Pick another name."


class StoreReference(BaseModel):
    model_config = ConfigDict(extra="allow")

    revision: UUID
    label: str
    base: str | None = None
    description: str | None = None
    kind: str | None = None
    run: UUID | None = None
    step: str | None = None


class StoreFile(BaseModel):
    model_config = ConfigDict(extra="allow")

    label: str
    description: str | None = None
    references: dict[str, StoreReference]


def store_file_key(project_uuid: UUID, store: str) -> str:
    return f"{project_uuid}/{store}/{STORE_FILE}"


class _Unset:
    """Marks a field that was not sent, as opposed to `None`, which clears it."""


UNSET = _Unset()


@dataclass(frozen=True)
class UpdateReferenceChanges:
    name: str | _Unset = UNSET
    label: str | _Unset = UNSET
    description: str | None | _Unset = UNSET


class DatarecordStoreFileService:
    """Reads and writes the `store.json` of a project's stores, which only the BE writes.

    Each change reads the file with its ETag, checks and changes it, and writes it back with
    `If-Match`. A 412 means another writer changed the file since the read, maybe on another
    reference, so the change runs again on a fresh read: only its check decides a conflict.
    Nothing here checks the ownership of the project, which the caller checks.

    The reference named `ROOT_REFERENCE` is the root scenario: it is neither created,
    renamed, deleted nor moved here, and no other reference takes its name.

    A created or relabelled reference takes no label another reference of the store has,
    compared without case and without the whitespace around it.
    """

    def __init__(
        self,
        client: S3Client = Depends(get_s3_client),
        bucket: str = Depends(s3_bucket_name),
    ) -> None:
        self.client = client
        self.bucket = bucket

    def create_reference(
        self,
        project_uuid: UUID,
        store: str,
        *,
        name: str,
        base: str,
        revision: UUID,
        label: str,
        description: str | None,
    ) -> StoreReferenceResult:
        """Create reference `name` from reference `base`, which must point to `revision`.

        A taken label is refused before a taken name: two saves of one scenario name ask
        for the same reference name too, and the later one is told to pick another name.
        """
        _refuse_root(name, store, "pick another name for the new reference")

        def change(file: StoreFile) -> StoreReferenceResult:
            _refuse_taken_label(file, label)
            _refuse_taken(file, name, store)
            base_reference = file.references.get(base)
            if base_reference is None:
                raise HTTPException(
                    status_code=422,
                    detail=f"base {base!r} names no reference of store {store!r}",
                )
            _expect_revision(base_reference, base, store, revision)
            reference = StoreReference(
                revision=revision, base=base, label=label, description=description
            )
            file.references[name] = reference
            return _result(name, reference)

        return self._change(project_uuid, store, change)

    def update_reference(
        self,
        project_uuid: UUID,
        store: str,
        name: str,
        changes: UpdateReferenceChanges,
    ) -> StoreReferenceResult:
        """Change the fields of reference `name` that `changes` sets; a new name also
        renames the `base` of every reference made from it."""
        new = name if changes.name is UNSET else changes.name
        update: dict[str, str | None] = {}
        if changes.label is not UNSET:
            update["label"] = changes.label
        if changes.description is not UNSET:
            update["description"] = changes.description
        renamed = new != name
        if renamed:
            _refuse_root(name, store, "which keeps its name")
            _refuse_root(new, store, "pick another name")

        def change(file: StoreFile) -> StoreReferenceResult:
            reference = _reference(file, name, store).model_copy(update=update)
            if changes.label is not UNSET:
                _refuse_taken_label(file, changes.label, own=name)
            if renamed:
                _refuse_taken(file, new, store)
                _rebase(file, name, new)
            file.references = dict(
                (new, reference) if key == name else (key, value)
                for key, value in file.references.items()
            )
            return _result(new, reference)

        return self._change(project_uuid, store, change)

    def delete_reference(self, project_uuid: UUID, store: str, name: str) -> None:
        """Delete reference `name`; the references made from it then count as made from
        the one it was made from."""
        _refuse_root(name, store, "which is not deleted")

        def change(file: StoreFile) -> None:
            _reference(file, name, store)
            _rebase(file, name, file.references.pop(name).base)

        self._change(project_uuid, store, change)

    def move_reference(
        self, project_uuid: UUID, store: str, name: str, expected: UUID, revision: UUID
    ) -> StoreReferenceResult:
        """Move reference `name` from revision `expected` to `revision`: the compare-and-swap
        that confirms a commit.

        It refuses the root scenario and a reference that no longer points to `expected`. It
        does not compare the kinds of the two revisions: a kind is fixed at the claim, so the
        caller checks it once, before. It does not check the ownership of the project either,
        which the caller has checked before the commit.
        """
        _refuse_root(name, store, _EDIT_ROOT_HINT)

        def change(file: StoreFile) -> StoreReferenceResult:
            reference = _reference(file, name, store)
            _expect_revision(reference, name, store, expected)
            reference.revision = revision
            return _result(name, reference)

        return self._change(project_uuid, store, change)

    def expect_reference(self, project_uuid: UUID, store: str, name: str, expected: UUID) -> None:
        """Refuse what `move_reference` would refuse, before any work towards the move starts."""
        _refuse_root(name, store, _EDIT_ROOT_HINT)
        file, _ = self._read(store_file_key(project_uuid, store), project_uuid, store)
        _expect_revision(_reference(file, name, store), name, store, expected)

    def add_references(
        self, project_uuid: UUID, store: str, references: dict[str, StoreReference]
    ) -> dict[str, StoreReference]:
        """Add each of `references` whose name the store does not have yet, in one write.

        A name the store already has keeps its reference. The result holds, for every
        requested name, the reference the store has afterwards. When no name is new the
        file is not written.
        """
        for name in references:
            _refuse_root(name, store, "which is not added to")

        def change(file: StoreFile) -> tuple[dict[str, StoreReference], bool]:
            added = {name: ref for name, ref in references.items() if name not in file.references}
            file.references.update(added)
            return {name: file.references[name] for name in references}, bool(added)

        return self._change(project_uuid, store, change, changed=lambda result: result[1])[0]

    def _change[T](
        self,
        project_uuid: UUID,
        store: str,
        change: Callable[[StoreFile], T],
        changed: Callable[[T], bool] = lambda _: True,
    ) -> T:
        """Run `change` on a fresh read until its write succeeds; `changed` tells from the
        result whether the file changed at all, and an unchanged file is not written."""
        key = store_file_key(project_uuid, store)
        for _ in range(WRITE_ATTEMPTS):
            file, etag = self._read(key, project_uuid, store)
            result = change(file)
            if not changed(result) or self._write(key, file, etag):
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
            raise StoreNotFoundError(project_uuid, store) from None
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


def _reference(file: StoreFile, name: str, store: str) -> StoreReference:
    reference = file.references.get(name)
    if reference is None:
        raise HTTPException(
            status_code=404, detail=f"Reference {name!r} not found in store {store!r}"
        )
    return reference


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


def _result(name: str, reference: StoreReference) -> StoreReferenceResult:
    return StoreReferenceResult.model_validate({**reference.model_dump(), "name": name})


def _refuse_taken(file: StoreFile, name: str, store: str) -> None:
    if name in file.references:
        raise HTTPException(
            status_code=409, detail=f"Reference {name!r} already exists in store {store!r}"
        )


def _refuse_taken_label(file: StoreFile, label: str, own: str | None = None) -> None:
    """Refuse `label` when a reference has it, other than reference `own`, which keeps its label."""
    wanted = _label_key(label)
    if any(
        name != own and _label_key(reference.label) == wanted
        for name, reference in file.references.items()
    ):
        raise HTTPException(status_code=409, detail=LABEL_TAKEN.format(label=label.strip()))


def _label_key(label: str) -> str:
    return label.strip().casefold()


def _rebase(file: StoreFile, old: str, new: str | None) -> None:
    for reference in file.references.values():
        if reference.base == old:
            reference.base = new
