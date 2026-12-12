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
import threading
from collections.abc import AsyncIterator, Callable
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


Progress = Callable[[str, int | None, int | None], None]


def _silent(step: str, done: int | None = None, total: int | None = None) -> None:
    """The progress of a build that nobody follows."""


class Build:
    """A registration being built on the session's thread, and the lines of its progress.

    The thread appends a `step` line as each step starts, and finishes the build with a
    registration or an error. Any number of readers follow it on the event loop, each from
    its own position, so a reader that joins late starts at the step the build is in.
    """

    def __init__(
        self,
        request: RegistrationRequest,
        loop: asyncio.AbstractEventLoop,
        release: Callable[[], None],
    ) -> None:
        self.request = request
        self._loop = loop
        self._release = release
        self._lines: list[dict[str, Any]] = []
        self._lock = threading.Lock()
        self._finished = False
        self._followed = False
        self._registration: Registration | None = None
        self._error: Exception | None = None
        self._waiters: list[asyncio.Event] = []

    def progress(self, step: str, done: int | None = None, total: int | None = None) -> None:
        line: dict[str, Any] = {"type": "step", "step": step}
        if done is not None and total is not None:
            line |= {"done": done, "total": total}
        with self._lock:
            self._lines.append(line)
        self._loop.call_soon_threadsafe(self._wake)

    def finish(self, registration: Registration | None, error: Exception | None) -> None:
        with self._lock:
            self._registration, self._error = registration, error
        self._loop.call_soon_threadsafe(self._complete)

    def _wake(self) -> None:
        waiters, self._waiters = self._waiters, []
        for waiter in waiters:
            waiter.set()

    def _complete(self) -> None:
        self._finished = True
        self._release()
        self._wake()

    async def _changed(self) -> None:
        waiter = asyncio.Event()
        self._waiters.append(waiter)
        await waiter.wait()

    async def wait(self) -> None:
        while not self._finished:
            await self._changed()

    async def lines(self) -> AsyncIterator[dict[str, Any] | Registration]:
        """The `step` lines, then the registration, or the `error` line when the build failed
        after its first step. A build that failed before any step raises its error instead, so
        the caller can still answer a status code. The first reader starts at the first line, and a
        reader that joins later at the step the build is in."""
        position = max(len(self._lines) - 1, 0) if self._followed else 0
        self._followed = True
        while True:
            if position < len(self._lines):
                yield self._lines[position]
                position += 1
            elif self._finished:
                break
            else:
                await self._changed()
        if self._error is not None and not self._lines:
            raise self._error
        if self._error is not None:
            step = self._lines[-1]["step"]
            yield {"type": "error", "step": step, "detail": str(self._error)}
        elif self._registration is not None:
            yield self._registration


class Session:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._thread = ThreadPoolExecutor(max_workers=1, thread_name_prefix="datarecord")
        self._con: duckdb.DuckDBPyConnection
        self._workspace: Workspace
        self._uri: str
        self._registrations: dict[str, Registration] = {}
        self._builds: dict[str, Build] = {}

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

    async def registration(self, name: str, request: RegistrationRequest) -> Build | Registration:
        """The registration when it exists for this request, else the build to follow: the one
        in flight for an equal request, else a new one, after any build of another request."""
        loop = asyncio.get_running_loop()
        while (running := self._builds.get(name)) is not None:
            if running.request == request:
                return running
            await running.wait()
        existing = self._registrations.get(name)
        if existing is not None and existing.request == request:
            return existing

        def release() -> None:
            del self._builds[name]

        build = Build(request, loop, release)
        self._builds[name] = build
        self._thread.submit(self._build_registration, name, request, build)
        return build

    def _build_registration(self, name: str, request: RegistrationRequest, build: Build) -> None:
        try:
            registration = self.register(name, request, build.progress)
        except Exception as e:
            build.finish(None, e)
        else:
            build.finish(registration, None)

    def register(
        self, name: str, request: RegistrationRequest, progress: Progress = _silent
    ) -> Registration:
        existing = self._registrations.get(name)
        if existing is not None and existing.request == request:
            return existing
        if existing is None:
            registration = self._create(name, request, progress)
        else:
            self.unregister(name)
            try:
                registration = self._create(name, request, progress)
            except BaseException:
                self._registrations[name] = self._create(name, existing.request, _silent)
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

    def _create(self, name: str, request: RegistrationRequest, progress: Progress) -> Registration:
        if isinstance(request, DiffRegistration):
            return self._create_diff(name, request, progress)
        revision = self._revision(request.store, request.revision)
        progress("views")
        revision.record.register(name)
        try:
            return self._build(name, request, revision, progress)
        except BaseException:
            self._workspace.unregister(name)
            raise

    def _build(
        self, name: str, request: ViewRegistration, revision: Revision, progress: Progress
    ) -> Registration:
        con = self._workspace.con
        prefix = prefix_of(name)
        record = revision.record
        views = {
            "dimensions": sorted(record.dimensions),
            "properties": sorted(record.properties),
            "attributes": sorted(record.attributes),
        }
        progress("static")
        views["static"] = create_static_views(con, prefix, record.schema)
        views["summary"] = create_summary(
            con, prefix, record.schema, lambda done, total: progress("summary", done, total)
        )
        if request.packs:
            progress("packs")
        for pack in sorted(request.packs):
            views[pack] = create_pack(con, prefix, pack, record.schema)
        manifest = _MANIFEST.dump_python(revision.manifest, mode="json")
        return Registration(request=request, prefix=prefix, manifest=manifest, views=views)

    def _create_diff(
        self, name: str, request: DiffRegistration, progress: Progress
    ) -> Registration:
        after = self._revision(request.store, request.after)
        before = self._revision(request.store, request.before)
        written = self._written_between(request.store, after, before)
        after_name, before_name = f"_{name}_after", f"_{name}_before"
        progress("diff")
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
