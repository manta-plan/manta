# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import asdict
from uuid import UUID

from botocore.exceptions import BotoCoreError, ClientError
from datarecord import Claim, Revision, Store, Workspace
from fastapi import Depends, HTTPException
from pydantic import BaseModel, ValidationError

from manta.config.datarecord_config import datarecord_root, get_datarecord_workspace
from manta.config.s3_config import layer_write_credential
from manta.routes.v1.requests.datarecord_revision_request import CommitDatarecordRevisionRequest
from manta.services.datarecord_session_service import DatarecordSessionService
from manta.services.datarecord_store_file_service import STORE_FILE, DatarecordStoreFileService
from manta.services.errors import BackendError
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.datarecord_store_result import (
    COMMITTED_AT,
    CREATED_BY,
    KIND,
    SCENARIO,
    CommitDatarecordRevisionResult,
    DatarecordRevisionResult,
    ManifestSummary,
)
from manta.services.user_service import UserService


class DatarecordCommitService:
    """Commits a changeset to a scenario reference: the backend claims the new revision,
    the user's datarecord session writes it, and the backend moves the reference to it.

    A claim whose commit fails stays behind.
    """

    def __init__(
        self,
        store_files: DatarecordStoreFileService = Depends(),
        sessions: DatarecordSessionService = Depends(),
        workspace: Workspace = Depends(get_datarecord_workspace),
        root: str = Depends(datarecord_root),
        user_service: UserService = Depends(),
    ) -> None:
        self.store_files = store_files
        self.sessions = sessions
        self.workspace = workspace
        self.root = root
        self.user_service = user_service

    def commit(
        self,
        project_uuid: UUID,
        store: str,
        request: CommitDatarecordRevisionRequest,
        user: AuthenticatedUserResult,
    ) -> CommitDatarecordRevisionResult:
        project = self.user_service.get_owned_project(project_uuid, user)
        name, expected = request.reference, request.expected_revision
        self.store_files.expect_reference(project_uuid, store, name, expected)
        dr_store = self.workspace.store(f"{self.root}/{project_uuid}/{store}")
        parent = _referenced(dr_store, name, store, expected)
        kind = parent.meta.get(KIND)
        if kind != SCENARIO:
            raise HTTPException(
                status_code=409,
                detail=f"Reference {name!r} of store {store!r} points to a revision of kind "
                f"{kind!r}, which is not edited; only a {SCENARIO} is, so commit to a "
                f"reference that points to a {SCENARIO} revision",
            )
        api = self.sessions.running(project, user)
        claim = dr_store.claim(parent=parent, meta={KIND: SCENARIO, CREATED_BY: str(user.uuid)})
        committed = self.sessions.commit(
            api,
            {
                "claim": {**claim.model_dump(mode="json"), "store": store},
                "credentials": asdict(layer_write_credential(project_uuid, store, claim.id)),
                "changeset": request.changeset.model_dump(mode="json"),
            },
        )
        with _unreferenced(claim.id):
            manifest = _manifest(committed, claim)
            reference = self.store_files.move_reference(
                project_uuid, store, name, expected, claim.id
            )
        return CommitDatarecordRevisionResult(
            revision=DatarecordRevisionResult.from_revision(manifest, claim.created),
            reference=reference,
        )


@contextmanager
def _unreferenced(revision: UUID) -> Iterator[None]:
    """Name `revision` in each failure inside: the session committed it, and no reference
    points to it."""
    suffix = f"; committed, unreferenced: {revision}"
    try:
        yield
    except HTTPException as error:
        error.detail = f"{error.detail}{suffix}"
        raise
    except (BotoCoreError, ClientError, ValidationError) as error:
        raise BackendError(
            status_code=502,
            detail=f"The backend failed to move the reference in the {STORE_FILE}: {error}{suffix}",
        ) from error


def _referenced(dr_store: Store, name: str, store: str, revision: UUID) -> Revision:
    try:
        return dr_store.revision(revision)
    except KeyError:
        raise BackendError(
            status_code=502,
            detail=f"Reference {name!r} of store {store!r} points to revision {revision}, "
            "which the store does not hold",
        ) from None


class _Committed(BaseModel):
    manifest: ManifestSummary


def _manifest(body: str, claim: Claim) -> ManifestSummary:
    """The manifest in the session's answer `body` to the commit of `claim`."""
    try:
        manifest = _Committed.model_validate_json(body).manifest
    except ValidationError as error:
        raise BackendError(
            status_code=502,
            detail=f"The datarecord session answered a manifest the backend cannot read: {error}",
        ) from error
    _check_manifest(manifest, claim)
    return manifest


def _check_manifest(manifest: ManifestSummary, claim: Claim) -> None:
    meta = {key: value for key, value in manifest.meta.items() if key != COMMITTED_AT}
    if (manifest.id, manifest.parent, meta) != (claim.id, claim.parent, claim.meta) or (
        COMMITTED_AT not in manifest.meta
    ):
        raise BackendError(
            status_code=502,
            detail=f"The datarecord session committed revision {manifest.id} on "
            f"{manifest.parent} with meta {manifest.meta}, but the backend claimed revision "
            f"{claim.id} on {claim.parent} with meta {claim.meta} and {COMMITTED_AT!r}",
        )
