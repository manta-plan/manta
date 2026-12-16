# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""A native Quack client reads a registered revision under its prefix, and writes nothing."""

from __future__ import annotations

import duckdb
import pytest
from conftest import PERIODS, STORE, Endpoints, Register, Revisions, attach, remote, result


def test_reads_an_attribute_view(quack: duckdb.DuckDBPyConnection, registered: str) -> None:
    rows = remote(quack, f"SELECT entity, value FROM {registered}.attributes.p_nom ORDER BY ALL")

    assert rows == [("line", 50.0), ("wind", 100.0)]


@pytest.mark.parametrize("store", [STORE, PERIODS])
def test_static_views_hold_the_constants(
    quack: duckdb.DuckDBPyConnection, register: Register, stores: dict[str, Revisions], store: str
) -> None:
    response = register("static", stores[store].base, store=store)
    prefix = result(response)["prefix"]
    floats = remote(quack, f"FROM {prefix}.static_float ORDER BY ALL")
    bools = remote(quack, f"FROM {prefix}.static_bool ORDER BY ALL")

    assert floats == [
        ("chp", "DE0", "efficiency", 0.4),
        ("line", "DE1", "efficiency", 0.98),
        ("line", None, "p_max_pu", 0.9),
        ("line", None, "p_nom", 50.0),
        ("wind", None, "p_nom", 100.0),
    ]
    assert bools == [("wind", None, "p_nom_extendable", True)]


@pytest.mark.parametrize(
    ("view", "expected"),
    [
        (
            "bus_location",
            [
                ("DE0", "AC", "DE0", 10.0, 50.0, False),
                ("DE1", "AC", "DE1", 11.0, 51.0, False),
                ("EU gas", "gas", "EU", 0.0, 0.0, True),
            ],
        ),
        ("locations", [("DE0", 10.0, 50.0, 1, ["AC"]), ("DE1", 11.0, 51.0, 1, ["AC"])]),
        ("location_zones", [("busmap_1", "DE0", "Z1"), ("busmap_1", "DE1", "Z2")]),
        (
            "branches",
            [
                ("chp", "Link", "gas", "EU gas", "DE0", "EU", "DE0", "virtual"),
                ("chp", "Link", "gas", "EU gas", "DE1", "EU", "DE1", "virtual"),
                ("line", "Line", "AC", "DE0", "DE1", "DE0", "DE1", "between"),
            ],
        ),
        (
            "attached",
            [
                ("load", "Load", "AC", "DE1", "DE1", False),
                ("wind", "Generator", "wind", "DE0", "DE0", False),
            ],
        ),
        ("regions", []),
        ("snapshot", [(1, {"timestep": 0}, "", 3.0, 2.0), (2, {"timestep": 1}, "", 1.0, 1.0)]),
        (
            "connection_site",
            [
                (
                    {"entity": "chp", "port": 0},
                    "chp",
                    0,
                    "Link",
                    None,
                    "gas",
                    "EU",
                    None,
                    "gas",
                    True,
                ),
                (
                    {"entity": "chp", "port": 1},
                    "chp",
                    1,
                    "Link",
                    None,
                    "gas",
                    "DE0",
                    None,
                    "AC",
                    False,
                ),
                (
                    {"entity": "chp", "port": 2},
                    "chp",
                    2,
                    "Link",
                    None,
                    "gas",
                    "DE1",
                    None,
                    "AC",
                    False,
                ),
                (
                    {"entity": "line", "port": 0},
                    "line",
                    0,
                    "Line",
                    None,
                    "AC",
                    "DE0",
                    None,
                    "AC",
                    False,
                ),
                (
                    {"entity": "line", "port": 1},
                    "line",
                    1,
                    "Line",
                    None,
                    "AC",
                    "DE1",
                    None,
                    "AC",
                    False,
                ),
                (
                    {"entity": "load", "port": 0},
                    "load",
                    0,
                    "Load",
                    None,
                    "AC",
                    "DE1",
                    None,
                    "AC",
                    False,
                ),
                (
                    {"entity": "wind", "port": 0},
                    "wind",
                    0,
                    "Generator",
                    None,
                    "wind",
                    "DE0",
                    None,
                    "AC",
                    False,
                ),
            ],
        ),
        (
            "entity_site",
            [
                (1, 1, {"entity": "line", "port": 0}, "line", "Line", None, "AC", "DE0", "AC"),
                (2, 3, {"entity": "load", "port": 0}, "load", "Load", None, "AC", "DE1", "AC"),
                (
                    3,
                    2,
                    {"entity": "wind", "port": 0},
                    "wind",
                    "Generator",
                    None,
                    "wind",
                    "DE0",
                    "AC",
                ),
            ],
        ),
        ("entity_geometry", []),
    ],
)
def test_pypsa_eur_pack(
    quack: duckdb.DuckDBPyConnection, registered: str, view: str, expected: list[tuple]
) -> None:
    assert remote(quack, f'FROM {registered}."pypsa-eur".{view} ORDER BY ALL') == expected


def test_the_snapshot_table_names_the_investment_period(
    quack: duckdb.DuckDBPyConnection, register: Register, stores: dict[str, Revisions]
) -> None:
    response = register("periods", stores[PERIODS].base, store=PERIODS, packs=["pypsa-eur"])
    table = f'{result(response)["prefix"]}."pypsa-eur".snapshot'

    rows = remote(quack, f"SELECT id, period, duration, objective_weight FROM {table} ORDER BY id")

    assert rows == [(1, "2030", 3.0, 2.0), (2, "2030", 1.0, 1.0)]


@pytest.mark.parametrize(
    "statement",
    [
        "CREATE TABLE memory.main.t AS SELECT 1",
        "DROP SCHEMA manta.base CASCADE",
        "COPY (SELECT 1) TO 'out.csv'",
        "ATTACH ':memory:' AS other",
        "SET threads = 1",
        "SELECT * FROM read_csv('/etc/passwd')",
        "SELECT * FROM '/etc/passwd'",
        "SELECT getenv('HOME')",
        "SELECT system.main.current_setting('s3_secret_access_key')",
        "SELECT * FROM duckdb_secrets()",
        "SELECT quack_connection_id()",
        "SELECT name, setting FROM pg_settings",
        "SELECT name FROM pg_catalog.pg_settings",
        "SELECT * FROM system.pg_catalog.pg_settings",
        'SELECT * FROM Pg_Catalog."PG_SETTINGS"',
        "SELECT * FROM information_schema.tables",
        "SELECT sql FROM sqlite_master",
        "SELECT * FROM range(1) WHERE EXISTS (SELECT * FROM duckdb_logs)",
        "SELECT * FROM manta.revisions",
        "SELECT * FROM memory.t",
    ],
)
def test_refuses_anything_but_a_select(
    quack: duckdb.DuckDBPyConnection, registered: str, statement: str
) -> None:
    with pytest.raises(duckdb.Error, match="Authorization failed"):
        remote(quack, statement)

    assert remote(quack, f"SELECT count(*) FROM {registered}.attributes.p_nom") == [(2,)]


@pytest.mark.parametrize(
    ("statement", "expected"),
    [("SELECT * FROM range(2)", [(0,), (1,)]), ("SELECT * FROM unnest([1, 2])", [(1,), (2,)])],
)
def test_allows_row_table_functions(
    quack: duckdb.DuckDBPyConnection, statement: str, expected: list[tuple]
) -> None:
    assert remote(quack, statement) == expected


def test_refuses_a_wrong_token(endpoints: Endpoints) -> None:
    with pytest.raises(duckdb.Error):
        attach(endpoints.quack_port, "wrong")
