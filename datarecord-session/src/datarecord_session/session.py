# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The session: one DuckDB connection with one datarecord workspace, served over Quack.

One thread owns the connection and every datarecord object on it. Each call
runs on that thread, so calls queue in the order they arrive.
"""

from __future__ import annotations

import asyncio
import json
import re
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, replace
from datetime import UTC, datetime
from typing import Annotated, Any, Literal
from uuid import UUID

import duckdb
from datarecord import Revision, S3Credentials, Store, WorkingRecord, Workspace
from datarecord.store.manifest import Manifest
from pydantic import AfterValidator, AwareDatetime, BaseModel, Field, JsonValue, TypeAdapter

from datarecord_session import guard
from datarecord_session.changes import create_changes
from datarecord_session.changeset import Changeset, RefusedError, stage
from datarecord_session.config import Settings
from datarecord_session.packs import Pack, create_pack, quote
from datarecord_session.static import create_static_views, create_summary

CATALOG = "manta"

_REGISTRATION_NAME = re.compile(r"[a-z0-9][a-z0-9_-]{0,62}")
_RESERVED = {"main", "information_schema", "pg_catalog", CATALOG, "memory", "system", "temp"}
_STORE_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*")
_MANIFEST = TypeAdapter(Manifest)


def _registration_name(name: str) -> str:
    if not _REGISTRATION_NAME.fullmatch(name) or name in _RESERVED:
        raise ValueError(
            f"{name!r} is no registration name: {_REGISTRATION_NAME.pattern}, "
            f"not one of {sorted(_RESERVED)}"
        )
    return name


def _store_name(name: str) -> str:
    if not _STORE_NAME.fullmatch(name) or ".." in name:
        raise ValueError(f"{name!r} is no store name: a name under the root, without '/' or '..'")
    return name


RegistrationName = Annotated[str, AfterValidator(_registration_name)]
StoreName = Annotated[str, AfterValidator(_store_name)]


class ViewRegistration(BaseModel, frozen=True):
    kind: Literal["view"]
    store: StoreName
    revision: UUID
    packs: frozenset[Pack] = frozenset()


class DiffRegistration(BaseModel, frozen=True):
    kind: Literal["diff"]
    store: StoreName
    after: UUID
    before: UUID


RegistrationRequest = ViewRegistration | DiffRegistration


class ClaimReference(BaseModel, frozen=True):
    """A claim in datarecord's serialised form, with its store by name rather than location."""

    id: UUID
    store: StoreName
    parent: UUID
    meta: dict[str, JsonValue] = {}
    created: AwareDatetime


class WriteCredential(BaseModel, frozen=True):
    key_id: str
    secret: str = Field(repr=False)
    session_token: str | None = Field(default=None, repr=False)


class CommitRequest(BaseModel, frozen=True):
    claim: ClaimReference
    credentials: WriteCredential | None = None
    changeset: Changeset


class NotFoundError(Exception):
    pass


@dataclass(frozen=True)
class Registration:
    request: RegistrationRequest
    prefix: str
    manifest: dict[str, Any]
    views: dict[str, list[str]]


def prefix_of(name: str) -> str:
    return f"{CATALOG}.{quote(name)}"


class Session:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._thread = ThreadPoolExecutor(max_workers=1, thread_name_prefix="datarecord")
        self._con: duckdb.DuckDBPyConnection
        self._workspace: Workspace
        self._uri: str
        self._registrations: dict[str, Registration] = {}

    async def call[T](self, fn: Callable[..., T], *args: Any) -> T:
        return await asyncio.wrap_future(self._thread.submit(fn, *args))

    def start(self) -> None:
        settings = self.settings
        self._con = duckdb.connect()
        self._workspace = Workspace(con=self._con, name=CATALOG, credentials=settings.credentials)
        self._workspace.files(settings.store_root)
        self._uri = guard.serve(
            self._con, CATALOG, settings.quack_host, settings.quack_port, settings.quack_token
        )

    def stop(self) -> None:
        guard.stop(self._con, self._uri)
        self._workspace.close()
        self._con.close()
        self._thread.shutdown(wait=False)

    def names(self) -> list[str]:
        return sorted(self._registrations)

    def get(self, name: str) -> Registration:
        if name not in self._registrations:
            raise NotFoundError(f"{name} is not registered")
        return self._registrations[name]

    def register(self, name: str, request: RegistrationRequest) -> Registration:
        existing = self._registrations.get(name)
        if existing is not None and existing.request == request:
            return existing
        if existing is None:
            registration = self._create(name, request)
        else:
            self.unregister(name)
            try:
                registration = self._create(name, request)
            except BaseException:
                self._registrations[name] = self._create(name, existing.request)
                raise
        self._registrations[name] = registration
        return registration

    def _store(self, name: str) -> Store:
        return self._workspace.store(self.settings.store_uri(name))

    def _revision(self, store: str, revision: UUID) -> Revision:
        try:
            return self._store(store).revision(revision)
        except KeyError as e:
            raise NotFoundError(f"{store} has no revision {revision}") from e

    def _create(self, name: str, request: RegistrationRequest) -> Registration:
        if isinstance(request, DiffRegistration):
            return self._create_diff(name, request)
        revision = self._revision(request.store, request.revision)
        revision.record.register(name)
        try:
            return self._build(name, request, revision)
        except BaseException:
            self._workspace.unregister(name)
            raise

    def _build(self, name: str, request: ViewRegistration, revision: Revision) -> Registration:
        con = self._workspace.con
        prefix = prefix_of(name)
        record = revision.record
        views = {
            "dimensions": sorted(record.dimensions),
            "properties": sorted(record.properties),
            "attributes": sorted(record.attributes),
            "static": create_static_views(con, prefix, record.schema),
            "summary": create_summary(con, prefix, record.schema),
        }
        for pack in sorted(request.packs):
            views[pack] = create_pack(con, prefix, pack, record.schema)
        manifest = _MANIFEST.dump_python(revision.manifest, mode="json")
        return Registration(request=request, prefix=prefix, manifest=manifest, views=views)

    def _create_diff(self, name: str, request: DiffRegistration) -> Registration:
        after = self._revision(request.store, request.after)
        before = self._revision(request.store, request.before)
        written = self._written_between(request.store, after, before)
        after_name, before_name = f"_{name}_after", f"_{name}_before"
        con = self._workspace.con
        after.record.register(after_name)
        try:
            before.record.register(before_name)
            try:
                con.execute(f"CREATE SCHEMA {prefix_of(name)}")
                try:
                    create_changes(
                        con,
                        prefix_of(name),
                        prefix_of(after_name),
                        prefix_of(before_name),
                        after.record.schema,
                        before.record.schema,
                        written,
                    )
                except BaseException:
                    con.execute(f"DROP SCHEMA {prefix_of(name)} CASCADE")
                    raise
            finally:
                self._workspace.unregister(before_name)
        finally:
            self._workspace.unregister(after_name)
        return Registration(
            request=request, prefix=prefix_of(name), manifest={}, views={"diff": ["changes"]}
        )

    def _written_between(self, store: str, after: Revision, before: Revision) -> list[str]:
        """The attributes written by the layers that lead to `after` and to `before` from the
        revision they share, or by all the layers of both when they share none."""
        after_chain = self._ancestry(store, after)
        before_chain = self._ancestry(store, before)
        shared = {r.id for r in after_chain} & {r.id for r in before_chain}
        names: set[str] = set()
        for revision in (*after_chain, *before_chain):
            if revision.id not in shared:
                names.update(revision.manifest.files.attributes)
        return sorted(names)

    def _ancestry(self, store: str, revision: Revision) -> list[Revision]:
        chain = [revision]
        while chain[-1].manifest.parent is not None:
            chain.append(self._revision(store, chain[-1].manifest.parent))
        return chain

    def commit(self, request: CommitRequest) -> dict[str, Any]:
        credentials = self._write_credentials(request.credentials)
        store = self._store(request.claim.store)
        claim = store.claim_from(
            json.dumps({**request.claim.model_dump(mode="json"), "store": store.uri})
        )
        parent = self._revision(request.claim.store, claim.parent)
        meta = {"manta.committed_at": datetime.now(UTC).isoformat()}
        with WorkingRecord(parent.record) as wr:
            stage(wr, request.changeset.operations)
            try:
                revision = claim.commit(wr, meta=meta, credentials=credentials)
            except ValueError as e:
                raise RefusedError("commit_refused", e) from e
        return _MANIFEST.dump_python(revision.manifest, mode="json")

    def _write_credentials(self, given: WriteCredential | None) -> S3Credentials | None:
        """The key a commit writes its layer with: the given one, at the server of the root."""
        read = self.settings.credentials
        if (read is None) != (given is None):
            error = ValueError(
                f"a commit into {self.settings.store_root} takes a write credential "
                f"exactly when the root is an s3:// one"
            )
            raise RefusedError("commit_refused", error)
        return None if read is None or given is None else replace(read, **given.model_dump())

    def unregister(self, name: str) -> None:
        registration = self.get(name)
        if isinstance(registration.request, DiffRegistration):
            self._con.execute(f"DROP SCHEMA {registration.prefix} CASCADE")
        else:
            self._workspace.unregister(name)
        del self._registrations[name]
