# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The session's internal API: only the backend calls it, with the API secret as bearer token."""

from __future__ import annotations

import json
import secrets
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Annotated, Any
from uuid import UUID

import uvicorn
from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel

from datarecord_session.changeset import RefusedError, refusal
from datarecord_session.config import Settings
from datarecord_session.packs import Pack
from datarecord_session.session import (
    Build,
    CommitRequest,
    NotFoundError,
    Registration,
    RegistrationName,
    RegistrationRequest,
    Session,
)


class Registered(BaseModel):
    name: str
    prefix: str


class RegistrationDetail(Registered):
    kind: str
    store: str
    revision: UUID | None = None
    packs: list[Pack] = []
    after: UUID | None = None
    before: UUID | None = None
    manifest: dict[str, Any]
    views: dict[str, list[str]]

    @classmethod
    def of(cls, name: str, registration: Registration) -> RegistrationDetail:
        fields = registration.request.model_dump(mode="python")
        if "packs" in fields:
            fields["packs"] = sorted(fields["packs"])
        return cls(
            name=name,
            prefix=registration.prefix,
            **fields,
            manifest=registration.manifest,
            views=registration.views,
        )


class Committed(BaseModel):
    manifest: dict[str, Any]


def _line(line: dict[str, Any]) -> bytes:
    return json.dumps(line, separators=(",", ":")).encode() + b"\n"


def _result(registration: Registration, name: str) -> dict[str, Any]:
    detail = RegistrationDetail.of(name, registration)
    return {"type": "result", "result": detail.model_dump(mode="json")}


async def _stream(
    lines: AsyncIterator[dict[str, Any] | Registration],
    first: dict[str, Any] | Registration,
    name: str,
) -> AsyncIterator[bytes]:
    pending: list[dict[str, Any] | Registration] = [first]
    while True:
        for line in pending:
            yield _line(_result(line, name) if isinstance(line, Registration) else line)
        pending = []
        try:
            pending.append(await anext(lines))
        except StopAsyncIteration:
            return


async def _existing(registration: Registration) -> AsyncIterator[Registration]:
    yield registration


def not_found(request: Request, exc: Exception) -> JSONResponse:
    return JSONResponse(status_code=404, content={"detail": str(exc)})


def refused(request: Request, exc: RefusedError) -> JSONResponse:
    return JSONResponse(status_code=422, content={"detail": exc.detail})


def _operation_index(loc: tuple[str | int, ...]) -> int | None:
    match loc:
        case ("body", "changeset", "operations", int() as index, *_):
            return index
    return None


def _invalid_changeset(errors: list[dict[str, Any]]) -> dict[str, Any]:
    """The refusal of a changeset that does not parse, in the shape of `RefusedError.detail`,
    with the index of the operation when all errors concern one."""
    indices = {_operation_index(error["loc"]) for error in errors}
    message = "; ".join(
        f"{'.'.join(map(str, error['loc'][1:]))}: {error['msg']}" for error in errors
    )
    index = indices.pop() if len(indices) == 1 else None
    return refusal("invalid_changeset", "ValidationError", message, index)


def invalid(request: Request, exc: RequestValidationError) -> JSONResponse:
    """A coded refusal when only the changeset is invalid, else FastAPI's 422 without the
    `input` and `ctx` of each error, which may hold a credential."""
    errors = list(exc.errors())
    if all(error["loc"][:2] == ("body", "changeset") for error in errors):
        return JSONResponse(status_code=422, content={"detail": _invalid_changeset(errors)})
    detail = [{key: error[key] for key in ("type", "loc", "msg")} for error in errors]
    return JSONResponse(status_code=422, content={"detail": detail})


def create_app(settings: Settings) -> FastAPI:
    session = Session(settings)
    expected = f"Bearer {settings.api_secret}".encode()

    def require_secret(authorization: Annotated[str, Header()] = "") -> None:
        if not secrets.compare_digest(authorization.encode(), expected):
            raise HTTPException(status_code=401, detail="Invalid API secret")

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        await session.call(session.start)
        yield
        await session.call(session.stop)

    app = FastAPI(
        title="datarecord session", lifespan=lifespan, dependencies=[Depends(require_secret)]
    )
    app.add_exception_handler(NotFoundError, not_found)
    app.add_exception_handler(RefusedError, refused)
    app.add_exception_handler(RequestValidationError, invalid)

    @app.get("/health")
    async def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/registrations")
    async def names() -> list[str]:
        return await session.call(session.names)

    @app.put("/registrations/{name}", response_class=StreamingResponse)
    async def register(name: RegistrationName, request: RegistrationRequest) -> StreamingResponse:
        """Builds or joins the registration, and streams NDJSON: `step` lines, then one `result`
        line with the registration's description, or one `error` line. A failure before the first
        line answers its status code."""
        outcome = await session.registration(name, request)
        lines = outcome.lines() if isinstance(outcome, Build) else _existing(outcome)
        first = await anext(lines)
        return StreamingResponse(_stream(lines, first, name), media_type="application/x-ndjson")

    @app.get("/registrations/{name}")
    async def get(name: RegistrationName) -> RegistrationDetail:
        return RegistrationDetail.of(name, await session.call(session.get, name))

    @app.delete("/registrations/{name}", status_code=204)
    async def unregister(name: RegistrationName) -> Response:
        await session.call(session.unregister, name)
        return Response(status_code=204)

    @app.post("/commits", status_code=201)
    async def commit(request: CommitRequest) -> Committed:
        return Committed(manifest=await session.call(session.commit, request))

    return app


def main() -> None:
    settings = Settings.from_env()
    uvicorn.run(create_app(settings), host=settings.api_host, port=settings.api_port)
