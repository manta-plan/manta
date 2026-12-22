# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""A project folder with two small PyPSA-Eur-like stores, and a session serving it in a subprocess.

The stores are written with the pinned datarecord itself, as no exported store
opens with it. Their root revisions are empty and `base` holds the data. A
connection is a port of an entity, attached to the bus in its `bus` property,
as datarecord 0.1.0a4 stores write them. The stores differ only in their
snapshot: one over timestep, as a network without investment periods writes it,
or one over period and timestep. A third store, `bare`,
holds only an entity dimension, too little for the pypsa-eur pack. The session
runs as its own process, as in its image, so a native Quack client in this
process reaches it over the network.
"""

from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
import time
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import duckdb
import httpx
import pytest
from datarecord import (
    AttributeSpec,
    Dimension,
    PropertySpec,
    Revision,
    Schema,
    WorkingRecord,
    Workspace,
)

STORE = "europe"
QUACK_TOKEN = "quack-token"
API_SECRET = "api-secret"

PERIODS = "periods"

BARE = "bare"


@dataclass(frozen=True)
class Snapshots:
    dimensions: dict[str, Dimension]
    labels: dict[str, list[Any]]
    at: dict[str, Any]


SNAPSHOTS = {
    STORE: Snapshots(
        dimensions={
            "timestep": Dimension(dtype="int"),
            "snapshot": Dimension(over=["timestep"]),
        },
        labels={"timestep": [0, 1], "snapshot": [{"timestep": t} for t in (0, 1)]},
        at={"timestep": [0, 1]},
    ),
    PERIODS: Snapshots(
        dimensions={
            "period": Dimension(dtype="int"),
            "timestep": Dimension(dtype="int"),
            "snapshot": Dimension(over=["period", "timestep"]),
        },
        labels={
            "period": [2030],
            "timestep": [0, 1],
            "snapshot": [{"period": 2030, "timestep": t} for t in (0, 1)],
        },
        at={"period": 2030, "timestep": [0, 1]},
    ),
}


def _schema(snapshots: Snapshots) -> Schema:
    return Schema(
        dimensions={
            "entity": Dimension(dtype="str"),
            "ctype": Dimension(one_of=["Bus", "Generator", "Line", "Link", "Load"]),
            "bus": Dimension(dtype="str"),
            "port": Dimension(dtype="int"),
            **snapshots.dimensions,
            "connection": Dimension(over=["entity", "port"]),
            "global_constraint": Dimension(dtype="str"),
            "scenario": Dimension(dtype="str"),
            "planning_horizon": Dimension(dtype="int"),
        },
        properties={
            "entity": {"ctype": PropertySpec(one_of="ctype"), "carrier": PropertySpec(dtype="str")},
            "bus": {
                "carrier": PropertySpec(dtype="str"),
                "location": PropertySpec(dtype="str"),
                "x": PropertySpec(dtype="float"),
                "y": PropertySpec(dtype="float"),
            },
            "connection": {"bus": PropertySpec(one_of="bus")},
            "global_constraint": {"bus": PropertySpec(one_of="bus")},
        },
        attributes={
            "p_nom": AttributeSpec(dtype="float", dims={"entity"}, default=0.0),
            "p_max_pu": AttributeSpec(dtype="float", dims={"entity", "snapshot"}, default=1.0),
            "snapshot_weighting_generators": AttributeSpec(
                dtype="float", dims={"snapshot"}, default=1.0
            ),
            "snapshot_weighting_objective": AttributeSpec(
                dtype="float", dims={"snapshot"}, default=1.0
            ),
            "p_nom_extendable": AttributeSpec(dtype="bool", dims={"entity"}, default=False),
            "efficiency": AttributeSpec(dtype="float", dims={"connection"}, default=1.0),
            "busmap_1": AttributeSpec(dtype="str", dims={"bus"}, default=""),
            "constant": AttributeSpec(
                dtype="float", dims={"global_constraint", "scenario"}, default=0.0
            ),
            "marginal_cost": AttributeSpec(
                dtype="float", dims={"entity", "scenario", "planning_horizon"}, default=0.0
            ),
        },
        partial={
            "entity",
            "bus",
            "port",
            "connection",
            "global_constraint",
            "scenario",
            "planning_horizon",
        },
    )


@dataclass(frozen=True)
class Empty:
    schema: Schema
    con: duckdb.DuckDBPyConnection
    dimensions: dict = field(default_factory=dict)
    properties: dict = field(default_factory=dict)
    attributes: dict = field(default_factory=dict)

    def flags(self, **categories: object) -> dict:
        return {}


@dataclass(frozen=True)
class Revisions:
    root: str
    base: str
    scenario: str
    child: str
    series: str
    everywhere: str
    central: str
    priced: str
    costed: str
    crossed: str
    hidden: str
    flat: str
    windy: str
    lined: str
    tuned: str


def _base(root: Revision, snapshots: Snapshots) -> Revision:
    with WorkingRecord(root.record) as w:
        w.add(
            "bus",
            ["DE0", "DE1", "EU gas"],
            carrier=["AC", "AC", "gas"],
            location=["DE0", "DE1", "EU"],
            x=[10.0, 11.0, 0.0],
            y=[50.0, 51.0, 0.0],
        )
        w.add(
            "entity",
            ["wind", "line", "load", "chp"],
            ctype=["Generator", "Line", "Load", "Link"],
            carrier=["wind", "AC", "AC", "gas"],
        )
        w.add("port", [0, 1, 2])
        ends = [("wind", 0, "DE0"), ("line", 0, "DE0"), ("line", 1, "DE1"), ("load", 0, "DE1")]
        ends += [("chp", 0, "EU gas"), ("chp", 1, "DE0"), ("chp", 2, "DE1")]
        ports = [{"entity": e, "port": p} for e, p, _ in ends]
        w.add("connection", ports, bus=[b for _, _, b in ends])
        for dim, labels in snapshots.labels.items():
            w.add(dim, labels)
        w.set("p_nom", [100.0, 50.0], entity=["wind", "line"])
        w.set("p_max_pu", [0.3, 0.8], entity="wind", **snapshots.at)
        w.set("p_max_pu", 0.9, entity="line")
        w.set("snapshot_weighting_generators", 3.0, **_first(snapshots))
        w.set("snapshot_weighting_objective", 2.0, **_first(snapshots))
        w.set("p_nom_extendable", True, entity="wind")
        w.set("efficiency", [0.98, 0.4], entity=["line", "chp"], port=1)
        w.set("busmap_1", ["Z1", "Z2"], bus=["DE0", "DE1"])
        w.add("scenario", ["central", "high"])
        w.add("planning_horizon", [2030, 2040])
        w.add("global_constraint", ["co2", "land DE0"], bus=[None, "DE0"])
        w.set("constant", [1e6, 50.0], global_constraint=["co2", "land DE0"], scenario="central")
        return root.store.commit(w)


def _scenario(base: Revision, snapshots: Snapshots) -> Revision:
    """Base with a changed constant, a changed series, an added constant, a changed
    connection value, a changed global constraint, and a restated one."""
    with WorkingRecord(base.record) as w:
        w.set("p_nom", 150.0, entity="wind")
        w.set("p_nom", 50.0, entity="line")
        w.set("p_max_pu", 0.5, entity="wind", **_first(snapshots))
        w.set("p_nom_extendable", True, entity="line")
        w.set("efficiency", 0.9, entity="line", port=1)
        w.set("constant", 5e5, global_constraint="co2", scenario="central")
        return base.store.commit(w)


def _child(scenario: Revision) -> Revision:
    """The scenario with wind's p_nom changed again, its p_max_pu one value for every snapshot,
    chp removed, and pv added with a p_nom and a p_nom_extendable left NULL."""
    with WorkingRecord(scenario.record) as w:
        w.set("p_nom", 200.0, entity="wind")
        w.set("p_max_pu", 0.7, entity="wind")
        w.remove("entity", ["chp"])
        w.add("entity", ["pv"], ctype=["Generator"], carrier=["solar"])
        w.set("p_nom", 30.0, entity="pv")
        w.set("p_nom_extendable", None, entity="pv")
        return scenario.store.commit(w)


def _series(child: Revision, snapshots: Snapshots) -> Revision:
    """The child with line's p_max_pu, one value for every snapshot before, a series: the same
    value at the first snapshot, half of it at the second."""
    with WorkingRecord(child.record) as w:
        w.set("p_max_pu", [0.9, 0.45], entity="line", **snapshots.at)
        return child.store.commit(w)


def _everywhere(series: Revision) -> Revision:
    """The series with co2's constant, one value per scenario before, one for every scenario."""
    with WorkingRecord(series.record) as w:
        w.set("constant", 7e5, global_constraint="co2")
        return series.store.commit(w)


def _central(everywhere: Revision) -> Revision:
    """Everywhere with co2's constant set again for the central scenario alone, to half."""
    with WorkingRecord(everywhere.record) as w:
        w.set("constant", 3.5e5, global_constraint="co2", scenario="central")
        return everywhere.store.commit(w)


def _priced(central: Revision) -> Revision:
    """Central with wind's marginal cost, one value for every scenario and horizon."""
    with WorkingRecord(central.record) as w:
        w.set("marginal_cost", 5.0, entity="wind")
        return central.store.commit(w)


def _costed(priced: Revision) -> Revision:
    """Priced with wind's marginal cost raised for the central scenario, in every horizon."""
    with WorkingRecord(priced.record) as w:
        w.set("marginal_cost", 6.0, entity="wind", scenario="central")
        return priced.store.commit(w)


def _crossed(costed: Revision) -> Revision:
    """Costed with wind's marginal cost raised in 2030, for every scenario: a row crossing the
    central one, so that the central scenario keeps its value in 2040 alone."""
    with WorkingRecord(costed.record) as w:
        w.set("marginal_cost", 6.0, entity="wind", planning_horizon=2030)
        return costed.store.commit(w)


def _hidden(costed: Revision) -> Revision:
    """Costed with wind's marginal cost back to the priced value in each horizon, for every
    scenario: rows crossing the central one in all of its horizons, which so holds nowhere."""
    with WorkingRecord(costed.record) as w:
        w.set("marginal_cost", 5.0, entity="wind", planning_horizon=[2030, 2040])
        return costed.store.commit(w)


def _flat(central: Revision) -> Revision:
    """Central with one marginal cost for every entity, scenario and horizon."""
    with WorkingRecord(central.record) as w:
        w.set("marginal_cost", 3.0)
        return central.store.commit(w)


def _windy(flat: Revision) -> Revision:
    """Flat with wind's marginal cost doubled, in every scenario and horizon."""
    with WorkingRecord(flat.record) as w:
        w.set("marginal_cost", 6.0, entity="wind")
        return flat.store.commit(w)


def _lined(windy: Revision) -> Revision:
    """Windy with line's marginal cost raised in 2030, for every scenario."""
    with WorkingRecord(windy.record) as w:
        w.set("marginal_cost", 4.0, entity="line", planning_horizon=2030)
        return windy.store.commit(w)


def _tuned(lined: Revision) -> Revision:
    """Lined with wind's marginal cost raised for the central scenario, in every horizon: a row
    whose dimensions cross those of line's row, which it never meets."""
    with WorkingRecord(lined.record) as w:
        w.set("marginal_cost", 7.0, entity="wind", scenario="central")
        return lined.store.commit(w)


def _first(snapshots: Snapshots) -> dict[str, Any]:
    return {k: v[0] if isinstance(v, list) else v for k, v in snapshots.at.items()}


@pytest.fixture(scope="session")
def project(tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, dict[str, Revisions]]:
    folder = tmp_path_factory.mktemp("project")
    ws = Workspace()
    stores = {}
    for name, snapshots in SNAPSHOTS.items():
        empty = Empty(_schema(snapshots), ws.con)
        root = ws.store(str(folder / name)).commit(empty, parent=None)
        base = _base(root, snapshots)
        scenario = _scenario(base, snapshots)
        child = _child(scenario)
        series = _series(child, snapshots)
        everywhere = _everywhere(series)
        central = _central(everywhere)
        priced = _priced(central)
        costed = _costed(priced)
        flat = _flat(central)
        windy = _windy(flat)
        lined = _lined(windy)
        stores[name] = Revisions(
            root=str(root.id),
            base=str(base.id),
            scenario=str(scenario.id),
            child=str(child.id),
            series=str(series.id),
            everywhere=str(everywhere.id),
            central=str(central.id),
            priced=str(priced.id),
            costed=str(costed.id),
            crossed=str(_crossed(costed).id),
            hidden=str(_hidden(costed).id),
            flat=str(flat.id),
            windy=str(windy.id),
            lined=str(lined.id),
            tuned=str(_tuned(lined).id),
        )
    ws.close()
    return folder, stores


@pytest.fixture(scope="session")
def bare_revision(project: tuple[Path, dict[str, Revisions]]) -> str:
    ws = Workspace()
    schema = Schema(dimensions={"entity": Dimension(dtype="str")})
    root = ws.store(str(project[0] / BARE)).commit(Empty(schema, ws.con), parent=None)
    ws.close()
    return str(root.id)


@pytest.fixture(scope="session")
def stores(project: tuple[Path, dict[str, Revisions]]) -> dict[str, Revisions]:
    return project[1]


@pytest.fixture(scope="session")
def revisions(stores: dict[str, Revisions]) -> Revisions:
    return stores[STORE]


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("localhost", 0))
        return s.getsockname()[1]


def _wait_for(api: httpx.Client, process: subprocess.Popen[bytes]) -> None:
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        assert process.poll() is None, "the session exited during start-up"
        try:
            api.get("/health").raise_for_status()
            return
        except httpx.TransportError:
            time.sleep(0.2)
    raise TimeoutError("the session did not report healthy within 60 s")


@dataclass(frozen=True)
class Endpoints:
    api: str
    quack_port: int


@pytest.fixture(scope="session")
def endpoints(project: tuple[Path, dict[str, Revisions]]) -> Iterator[Endpoints]:
    api_port, quack_port = _free_port(), _free_port()
    env = {
        **os.environ,
        "DATARECORD_SESSION_STORE_ROOT": str(project[0]),
        "DATARECORD_SESSION_QUACK_TOKEN": QUACK_TOKEN,
        "DATARECORD_SESSION_API_SECRET": API_SECRET,
        "DATARECORD_SESSION_QUACK_HOST": "localhost",
        "DATARECORD_SESSION_QUACK_PORT": str(quack_port),
        "DATARECORD_SESSION_API_HOST": "localhost",
        "DATARECORD_SESSION_API_PORT": str(api_port),
    }
    script = Path(sys.executable).with_name("datarecord-session")
    process = subprocess.Popen([script], env=env)  # noqa: S603
    endpoints = Endpoints(api=f"http://localhost:{api_port}", quack_port=quack_port)
    try:
        with httpx.Client(base_url=endpoints.api, headers=_auth(API_SECRET)) as api:
            _wait_for(api, process)
        yield endpoints
    finally:
        process.terminate()
        process.wait(timeout=30)


def _auth(secret: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {secret}"}


@pytest.fixture
def api(endpoints: Endpoints) -> Iterator[httpx.Client]:
    with httpx.Client(base_url=endpoints.api, headers=_auth(API_SECRET)) as client:
        yield client


Register = Callable[..., httpx.Response]


def lines(response: httpx.Response) -> list[dict[str, Any]]:
    """The NDJSON lines of a registration's answer."""
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("application/x-ndjson"), response.headers
    assert response.text.endswith("\n") and "\n\n" not in response.text, "one object per line"
    return [json.loads(line) for line in response.text.splitlines()]


def result(response: httpx.Response) -> dict[str, Any]:
    """The registration that a successful PUT answers, from its last line."""
    *steps, last = lines(response)
    assert last["type"] == "result" and all(s["type"] == "step" for s in steps), lines(response)
    return last["result"]


@pytest.fixture
def register(api: httpx.Client) -> Iterator[Register]:
    def put(name: str, revision: str, /, **overrides: Any) -> httpx.Response:
        body = {"kind": "view", "store": STORE, "revision": revision, "packs": [], **overrides}
        return api.put(f"/registrations/{name}", json=body)

    yield put
    for name in api.get("/registrations").json():
        api.delete(f"/registrations/{name}").raise_for_status()


@pytest.fixture
def registered(register: Register, revisions: Revisions) -> str:
    return result(register("base", revisions.base, packs=["pypsa-eur"]))["prefix"]


def attach(port: int, token: str) -> duckdb.DuckDBPyConnection:
    con = duckdb.connect()
    con.load_extension("httpfs")
    con.load_extension("quack")
    con.execute(f"ATTACH 'quack:localhost:{port}' AS r (TOKEN '{token}')")
    return con


@pytest.fixture(scope="session")
def quack(endpoints: Endpoints) -> Iterator[duckdb.DuckDBPyConnection]:
    con = attach(endpoints.quack_port, QUACK_TOKEN)
    yield con
    con.close()


def remote(quack: duckdb.DuckDBPyConnection, sql: str) -> list[tuple]:
    return quack.execute("FROM quack_query_by_name('r', ?)", [sql]).fetchall()
