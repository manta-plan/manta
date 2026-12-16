# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Example data for local development and the integration tests.

TODO: temporary, until projects can get real data in some other way. It is deliberately
self-contained, so removing it means deleting this module, its config and its callers
(main.prepare(), AuthService, and DatarecordStoreService for EXAMPLE_STORE_DESCRIPTIONS).
That is also why it talks to S3 directly rather than through S3FileStorageService: the
originals live outside every project, which that service rightly refuses to address, and
growing it for this alone isn't worth it. The resulting duplication of key building and
error handling is accepted.
"""

import json
import logging
from collections.abc import Callable, Collection, Iterator
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from uuid import UUID

import httpx2
from boto3.exceptions import S3UploadFailedError
from botocore.exceptions import BotoCoreError, ClientError
from fastapi import Depends
from mypy_boto3_s3.client import S3Client
from sqlalchemy.orm import Session

from manta.config.database_config import get_db_session
from manta.config.example_data_config import (
    ADMIN_EXAMPLE_PROJECT_UUID,
    ADMIN_IDP_SUBJECT,
    ADMIN_USERNAME,
    EXAMPLE_DATA_PREFIX,
    EXAMPLE_PROJECT_NAME,
    EXAMPLE_RUNS,
    example_run_snapshot,
)
from manta.config.s3_config import get_s3_client, s3_bucket_name
from manta.entities import Project, Run, User
from manta.services.datarecord_store_file_service import ROOT_REFERENCE
from manta.services.results.run_result import DataRecordResult

logger = logging.getLogger(__name__)

PUBLIC_OBJECTS_URL = "https://storage.googleapis.com/storage/v1/b/manta-public-test-data/o"
"""The public bucket of example datarecord stores (the same ones playbook-library's
own tests run on), listed through Google Cloud Storage's JSON API."""

PUBLIC_DATA_VERSION = "2026-12-15"
"""The bucket folder holding the stores written with the pinned datarecord version."""

_PUBLIC_PREFIX = f"{PUBLIC_DATA_VERSION}/"

_MARKER = "store.json"
# boto3's own connection pool size: any more and it discards connections, with a warning.
_CONCURRENT_COPIES = 10
_DESCRIPTION = "Example datarecord stores to start runs from."
_S3_ERRORS = (ClientError, BotoCoreError, S3UploadFailedError)


def _http_client() -> httpx2.Client:
    # The 5s default is too short for the public bucket when downloading concurrently.
    return httpx2.Client(timeout=60)


def _copy_store(store: str, names: Collection[str], copy: Callable[[str], object]) -> None:
    """Copies a store's files concurrently, `store.json` only once everything else is in, so a
    store with a `store.json` is complete."""
    marker = f"{store}/{_MARKER}"
    with ThreadPoolExecutor(_CONCURRENT_COPIES) as pool:
        list(pool.map(copy, [name for name in names if name != marker]))
    if marker in names:
        copy(marker)


class ExampleDataService:
    """Example datarecord stores, and projects that start out with a copy of them.

    The stores are downloaded once from the public bucket to `<EXAMPLE_DATA_PREFIX>/<store>`,
    outside every project so no run ever writes to them, and copied from there into a
    project's own storage, `<project uuid>/<store>`, within S3 itself.
    """

    def __init__(
        self,
        db: Session = Depends(get_db_session),
        client: S3Client = Depends(get_s3_client),
        bucket: str = Depends(s3_bucket_name),
    ) -> None:
        self.db = db
        self.client = client
        self.bucket = bucket

    def seed(self, stores: Collection[str] = ()) -> None:
        """Downloads the given stores (all of them when none are given), skipping those
        already downloaded. Failing to reach the public bucket only logs a warning, so the
        app still starts offline."""
        try:
            with _http_client() as http:
                for store in stores or self._public_stores(http):
                    if self._exists(f"{EXAMPLE_DATA_PREFIX}/{store}/{_MARKER}"):
                        logger.info("Example store %r already downloaded, skipping", store)
                        continue
                    logger.info("Downloading example store %r...", store)
                    self._download_store(http, store)
        except (httpx2.HTTPError, *_S3_ERRORS):
            logger.warning("Failed to download example data, continuing without it", exc_info=True)

    def ensure_admin_project(self, idp_source: str) -> None:
        """Creates manta-admin and its example project (with a fixed uuid) unless they
        exist, and copies in any example store it doesn't have yet. `idp_source` is the
        issuer manta-admin's tokens will carry."""
        owner = (
            self.db.query(User)
            .filter(User.idp_subject == ADMIN_IDP_SUBJECT, User.idp_source == idp_source)
            .one_or_none()
        )
        if owner is None:
            owner = User(
                username=ADMIN_USERNAME, idp_subject=ADMIN_IDP_SUBJECT, idp_source=idp_source
            )
            self.db.add(owner)
            self.db.commit()
            logger.info("Created user %r (uuid=%s)", owner.username, owner.uuid)

        project = (
            self.db.query(Project).filter(Project.uuid == ADMIN_EXAMPLE_PROJECT_UUID).one_or_none()
        )
        if project is None:
            project = Project(
                uuid=ADMIN_EXAMPLE_PROJECT_UUID,
                name=EXAMPLE_PROJECT_NAME,
                description=_DESCRIPTION,
                owner_id=owner.id,
            )
            self.db.add(project)
            self.db.commit()
            logger.info("Created project %r (uuid=%s)", project.name, project.uuid)

        self._fill_project(project.uuid)

    def create_project(self, owner_id: int) -> None:
        project = Project(name=EXAMPLE_PROJECT_NAME, description=_DESCRIPTION, owner_id=owner_id)
        self.db.add(project)
        self.db.commit()
        logger.info("Created project %r (uuid=%s)", project.name, project.uuid)

        copied = self._fill_project(project.uuid)
        for run in EXAMPLE_RUNS:
            if self._example_run_fits(project.uuid, run, copied):
                self._add_example_run(project, run)

    def _example_run_fits(self, project_uuid: UUID, run: dict, copied: Collection[str]) -> bool:
        """Whether the project holds the run's store and every revision the run names, which
        it logs a warning about when not."""
        if run["store"] not in copied:
            logger.warning(
                "Example store %r was not copied into project %s, so it gets no example run",
                run["store"],
                project_uuid,
            )
            return False
        try:
            missing = self._missing_revisions(project_uuid, run)
        except _S3_ERRORS:
            logger.warning(
                "Failed to check the example run's revisions in project %s, so it gets no "
                "example run",
                project_uuid,
                exc_info=True,
            )
            return False
        if missing:
            logger.warning(
                "Project %s's copy of example store %r lacks revisions %s, so it gets no "
                "example run",
                project_uuid,
                run["store"],
                ", ".join(missing),
            )
            return False
        return True

    def _missing_revisions(self, project_uuid: UUID, run: dict) -> list[str]:
        """The revisions the example run names, the one it started from and each step's
        output, that have no manifest in the project's copy of its store."""
        named = {run["revision"]} | {
            step["output"] for step in run["steps"] if step["output"] is not None
        }
        layers = f"{project_uuid}/{run['store']}/layers"
        return sorted(
            revision for revision in named if not self._exists(f"{layers}/{revision}/manifest.json")
        )

    def _add_example_run(self, project: Project, run: dict) -> None:
        self.db.add(
            Run(
                project_id=project.id,
                playbook=run["playbook"],
                inputs=run["inputs"],
                settings=run["settings"],
                created_at=datetime.fromisoformat(run["created_at"]),
                snapshot=example_run_snapshot(run),
            )
        )
        self.db.commit()
        logger.info("Added example run %s to project %s", run["revision"], project.uuid)

    def copy_to_project(self, project_uuid: UUID, stores: Collection[str] = ()) -> list[str]:
        """Copies the given stores (all downloaded ones when none are given), skipping those
        already in the project. Returns the stores it copied."""
        return list(self._copy_stores(project_uuid, stores))

    def _copy_stores(self, project_uuid: UUID, stores: Collection[str] = ()) -> Iterator[str]:
        """Copies stores as copy_to_project() does, yielding each once it is copied."""
        for store, names in self._downloaded_stores().items():
            # Without a store.json, its download was cut short (see _copy_store()).
            if (stores and store not in stores) or f"{store}/{_MARKER}" not in names:
                continue
            if self._exists(f"{project_uuid}/{store}/{_MARKER}"):
                continue
            logger.info("Copying example store %r into project %s...", store, project_uuid)
            _copy_store(
                store,
                names,
                lambda name: self.client.copy_object(
                    Bucket=self.bucket,
                    Key=f"{project_uuid}/{name}",
                    CopySource={"Bucket": self.bucket, "Key": f"{EXAMPLE_DATA_PREFIX}/{name}"},
                ),
            )
            yield store

    def data_record(self, project_uuid: UUID, store: str) -> DataRecordResult:
        """The record a run on one of the project's copied stores starts from: the `base`
        revision its `store.json` references."""
        prefix = f"{project_uuid}/{store}"
        content = self.client.get_object(Bucket=self.bucket, Key=f"{prefix}/{_MARKER}")
        references = json.loads(content["Body"].read())["references"]
        return DataRecordResult(
            store_url=f"s3://{self.bucket}/{prefix}",
            revision_uuid=references[ROOT_REFERENCE]["revision"],
            selection={},
        )

    def _fill_project(self, project_uuid: UUID) -> list[str]:
        """Copies every downloaded store into the project, and returns those it copied, up
        to the first that fails."""
        copied: list[str] = []
        # The project is usable without it, just empty, so this must not fail its creation.
        try:
            for store in self._copy_stores(project_uuid):
                copied.append(store)
        except _S3_ERRORS:
            logger.warning(
                "Failed to copy example data into project %s", project_uuid, exc_info=True
            )
        return copied

    def _exists(self, key: str) -> bool:
        return self.client.list_objects_v2(Bucket=self.bucket, Prefix=key)["KeyCount"] > 0

    def _downloaded_stores(self) -> dict[str, list[str]]:
        """Each downloaded store's file names, relative to EXAMPLE_DATA_PREFIX."""
        stores: dict[str, list[str]] = {}
        paginator = self.client.get_paginator("list_objects_v2")
        for page in paginator.paginate(Bucket=self.bucket, Prefix=f"{EXAMPLE_DATA_PREFIX}/"):
            for obj in page.get("Contents", []):
                name = obj["Key"].removeprefix(f"{EXAMPLE_DATA_PREFIX}/")
                stores.setdefault(name.split("/", 1)[0], []).append(name)
        return stores

    def _public_stores(self, http: httpx2.Client) -> list[str]:
        """The public folders with a `store.json`."""
        listing = http.get(
            PUBLIC_OBJECTS_URL,
            params={"prefix": _PUBLIC_PREFIX, "matchGlob": f"{_PUBLIC_PREFIX}*/{_MARKER}"},
        )
        return [
            item["name"].removeprefix(_PUBLIC_PREFIX).removesuffix(f"/{_MARKER}")
            for item in listing.raise_for_status().json()["items"]
        ]

    def _download_store(self, http: httpx2.Client, store: str) -> None:
        links = {
            item["name"].removeprefix(_PUBLIC_PREFIX): item["mediaLink"]
            for item in self._public_objects(http, store)
        }

        def download(name: str) -> None:
            content = http.get(links[name]).raise_for_status().content
            self.client.put_object(
                Bucket=self.bucket, Key=f"{EXAMPLE_DATA_PREFIX}/{name}", Body=content
            )

        _copy_store(store, links, download)

    def _public_objects(self, http: httpx2.Client, store: str) -> list[dict]:
        objects: list[dict] = []
        params = {"prefix": f"{_PUBLIC_PREFIX}{store}/"}
        while True:
            page = http.get(PUBLIC_OBJECTS_URL, params=params).raise_for_status().json()
            objects.extend(page.get("items", []))
            if "nextPageToken" not in page:
                return objects
            params["pageToken"] = page["nextPageToken"]
