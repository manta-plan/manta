# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import json
import re
from datetime import datetime
from functools import cache
from uuid import UUID

from datarecord import Store, Workspace
from fastapi import Depends

from manta.config.datarecord_config import datarecord_root, get_datarecord_workspace
from manta.config.example_data_config import EXAMPLE_STORE_DESCRIPTIONS
from manta.services.datarecord_store_file_service import StoreFile, store_file_key
from manta.services.errors import BackendError, StoreNotFoundError
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.datarecord_store_result import (
    DatarecordReferenceResult,
    DatarecordRevisionResult,
    DatarecordStoreResult,
    ListDatarecordRevisionsResult,
    ListDatarecordStoresResult,
)
from manta.services.user_service import UserService

STORE_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")


class DatarecordStoreService:
    def __init__(
        self,
        workspace: Workspace = Depends(get_datarecord_workspace),
        root: str = Depends(datarecord_root),
        user_service: UserService = Depends(),
    ) -> None:
        self.workspace = workspace
        self.root = root
        self.user_service = user_service

    def list_stores(
        self, project_uuid: UUID, user: AuthenticatedUserResult
    ) -> ListDatarecordStoresResult:
        self.user_service.get_owned_project(project_uuid, user)
        prefix = f"{self.root}/{project_uuid}"
        files = self.workspace.files(prefix)
        found = {
            name: self.store_file(project_uuid, name)
            for name in files.list(f"{prefix}/")
            if STORE_NAME.fullmatch(name)
        }
        return ListDatarecordStoresResult(
            items=[
                DatarecordStoreResult(
                    name=name,
                    label=file.label,
                    description=EXAMPLE_STORE_DESCRIPTIONS.get(name, file.description),
                )
                for name, file in sorted(found.items())
                if file is not None
            ]
        )

    def list_revisions(
        self, project_uuid: UUID, store: str, user: AuthenticatedUserResult
    ) -> ListDatarecordRevisionsResult:
        self.user_service.get_owned_project(project_uuid, user)
        file = self.store_file(project_uuid, store)
        if file is None:
            raise StoreNotFoundError(project_uuid, store)
        dr_store = self.workspace.store(f"{self.root}/{project_uuid}/{store}")
        claims = dr_store.claims()
        committed = [
            DatarecordRevisionResult.from_revision(revision, _claimed_at(dr_store, revision.id))
            for revision in dr_store.revisions()
        ]
        committed_ids = {revision.id for revision in committed}
        claimed = [
            DatarecordRevisionResult.from_claim(claim)
            for claim in claims
            if claim.id not in committed_ids
        ]
        revisions = sorted(committed + claimed, key=lambda revision: revision.created_at)
        kinds = {revision.id: revision.kind for revision in revisions}
        dangling = [name for name, ref in file.references.items() if ref.revision not in kinds]
        if dangling:
            raise BackendError(
                detail=f"Store {store!r} in project {project_uuid} references missing "
                f"revisions in {dangling}"
            )
        return ListDatarecordRevisionsResult(
            store=store,
            revisions=revisions,
            references=[
                DatarecordReferenceResult.model_validate(
                    {
                        **reference.model_dump(),
                        "name": name,
                        "kind": reference.kind or kinds[reference.revision],
                    }
                )
                for name, reference in file.references.items()
            ],
        )

    def store_file(self, project_uuid: UUID, store: str) -> StoreFile | None:
        """The `store.json` of a store, or None when it has none."""
        uri = f"{self.root}/{store_file_key(project_uuid, store)}"
        text = self.workspace.files(uri).read_text(uri)
        return None if text is None else StoreFile.model_validate_json(text)


@cache
def _claimed_at(store: Store, revision_id: UUID) -> datetime:
    return store.claim_from(json.dumps({"id": str(revision_id), "store": store.uri})).created
