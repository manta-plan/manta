# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import json
import time
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from uuid import uuid4

import httpx2
import pytest

from manta.services.datarecord_session_launcher import (
    DatarecordSessionInstance,
    DatarecordSessionSpec,
)

DATARECORD_SESSIONS = pytest.mark.xdist_group("datarecord-sessions")
"""Starting a session holds an advisory lock that a sweep's removal of orphaned
containers skips over, and a sweep stops every expired session in the database. So the
tests that start sessions and the tests that sweep them run on one xdist worker, one
after another."""


@dataclass
class FakeDatarecordSession:
    spec: DatarecordSessionSpec
    registrations: dict[str, dict] = field(default_factory=dict)


def ndjson(*lines: dict) -> bytes:
    return b"".join(json.dumps(line, separators=(",", ":")).encode() + b"\n" for line in lines)


class _Lines(httpx2.SyncByteStream):
    """A response body that sends each line as its own chunk, then raises `fault` if there is
    one, as a connection that drops after the lines it sent."""

    def __init__(self, lines: list[dict], fault: Exception | None = None) -> None:
        self.lines = lines
        self.fault = fault

    def __iter__(self) -> Iterator[bytes]:
        for line in self.lines:
            yield ndjson(line)
        if self.fault is not None:
            raise self.fault


def ndjson_response(lines: list[dict], fault: Exception | None = None) -> httpx2.Response:
    """The session's 200 answer of a registration, with `lines` as its stream."""
    return httpx2.Response(
        200, headers={"Content-Type": "application/x-ndjson"}, stream=_Lines(lines, fault)
    )


class FakeDatarecordSessionLauncher:
    """Stands in for Docker and the session containers: each started instance serves the
    session's internal API in memory, at its endpoint, through `http`, and answers a path
    in `answers` with its function.

    A PUT of a registration streams its steps and its result, as the session does. With
    `put_fault` set, the stream raises it after the steps instead of sending the result, and
    with `put_ends_early` the stream ends after the steps with neither a result nor an error."""

    def __init__(self, stores: set[str], start_delay: float = 0.0, healthy: bool = True) -> None:
        self.stores = stores
        self.start_delay = start_delay
        self.healthy = healthy
        self.refusals: dict[str, int] = {}
        self.put_fault: Exception | None = None
        self.put_ends_early = False
        self.answers: dict[str, Callable[[httpx2.Request], httpx2.Response]] = {}
        self.started: list[DatarecordSessionSpec] = []
        self.running: dict[str, FakeDatarecordSession] = {}
        self.http = httpx2.Client(transport=httpx2.MockTransport(self._handle))

    def start(self, spec: DatarecordSessionSpec) -> DatarecordSessionInstance:
        time.sleep(self.start_delay)
        endpoint = f"datarecord-session-{uuid4()}"
        self.started.append(spec)
        self.running[endpoint] = FakeDatarecordSession(spec)
        return DatarecordSessionInstance(ref=endpoint, endpoint=endpoint)

    def stop(self, ref: str) -> None:
        self.running.pop(ref, None)

    def list(self) -> set[str]:
        return set(self.running)

    def _put_stream(self, body: dict, registered: dict) -> httpx2.Response:
        if body["kind"] == "diff":
            steps = [{"type": "step", "step": "diff"}]
        else:
            steps = [
                {"type": "step", "step": "views"},
                {"type": "step", "step": "static"},
                {"type": "step", "step": "summary", "done": 0, "total": 1},
                {"type": "step", "step": "summary", "done": 1, "total": 1},
            ]
            if body.get("packs"):
                steps.append({"type": "step", "step": "packs"})
        if self.put_fault is not None:
            return ndjson_response(steps, self.put_fault)
        if self.put_ends_early:
            return ndjson_response(steps)
        return ndjson_response([*steps, {"type": "result", "result": registered}])

    def _handle(self, request: httpx2.Request) -> httpx2.Response:
        session = self.running.get(request.url.host)
        if session is None or not self.healthy:
            raise httpx2.ConnectError(f"{request.url.host} is not running", request=request)
        if request.headers["Authorization"] != f"Bearer {session.spec.api_secret}":
            return httpx2.Response(401, json={"detail": "Invalid API secret"})
        if request.url.path in self.answers:
            return self.answers[request.url.path](request)
        if request.url.path == "/health":
            return httpx2.Response(200, json={"status": "ok"})
        name = request.url.path.removeprefix("/registrations/")
        registered = {
            "name": name,
            "prefix": f'manta."{name}"',
            "manifest": {},
            "views": {"diff": ["changes"]} if name.startswith("diff") else {},
        }
        if request.method == "PUT":
            body = json.loads(request.content)
            if body["store"] in self.refusals:
                status = self.refusals[body["store"]]
                return httpx2.Response(status, json={"detail": f"Store {body['store']} refused"})
            if body["store"] not in self.stores:
                return httpx2.Response(404, json={"detail": f"Store {body['store']} not found"})
            session.registrations[name] = body
            return self._put_stream(body, {**registered, **body})
        if name not in session.registrations:
            return httpx2.Response(404, json={"detail": f"{name} is not registered"})
        if request.method == "DELETE":
            del session.registrations[name]
            return httpx2.Response(204)
        return httpx2.Response(200, json={**registered, **session.registrations[name]})


class SessionFaults(httpx2.HTTPTransport):
    """The app's transport to the session containers, which answers a request to a path in
    `faults` with the fault's response or error instead of passing it on."""

    def __init__(self) -> None:
        super().__init__()
        self.faults: dict[str, Callable[[httpx2.Request], httpx2.Response]] = {}

    def handle_request(self, request: httpx2.Request) -> httpx2.Response:
        fault = self.faults.get(request.url.path)
        return super().handle_request(request) if fault is None else fault(request)
