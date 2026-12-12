# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from uuid import UUID

from fastapi import Depends

from manta.routes.v1.requests.datarecord_reference_request import (
    CreateDatarecordReferenceRequest,
    UpdateDatarecordReferenceRequest,
)
from manta.services.datarecord_store_file_service import (
    DatarecordStoreFileService,
    UpdateReferenceChanges,
)
from manta.services.results.authenticated_user_result import AuthenticatedUserResult
from manta.services.results.datarecord_store_result import StoreReferenceResult
from manta.services.user_service import UserService


class DatarecordReferenceService:
    """The references in the `store.json` of a project's stores, for the project's owner."""

    def __init__(
        self,
        store_files: DatarecordStoreFileService = Depends(),
        user_service: UserService = Depends(),
    ) -> None:
        self.store_files = store_files
        self.user_service = user_service

    def create_reference(
        self,
        project_uuid: UUID,
        store: str,
        request: CreateDatarecordReferenceRequest,
        user: AuthenticatedUserResult,
    ) -> StoreReferenceResult:
        self.user_service.get_owned_project(project_uuid, user)
        return self.store_files.create_reference(
            project_uuid,
            store,
            name=request.name,
            base=request.base,
            revision=request.revision,
            label=request.label,
            description=request.description,
        )

    def update_reference(
        self,
        project_uuid: UUID,
        store: str,
        name: str,
        request: UpdateDatarecordReferenceRequest,
        user: AuthenticatedUserResult,
    ) -> StoreReferenceResult:
        self.user_service.get_owned_project(project_uuid, user)
        changes = UpdateReferenceChanges(**request.model_dump(exclude_unset=True))
        return self.store_files.update_reference(project_uuid, store, name, changes)

    def delete_reference(
        self, project_uuid: UUID, store: str, name: str, user: AuthenticatedUserResult
    ) -> None:
        self.user_service.get_owned_project(project_uuid, user)
        self.store_files.delete_reference(project_uuid, store, name)
