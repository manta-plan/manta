# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The `static_<dtype>` views of a registration: every constant value, one long view per value type.

`<prefix>.static_<dtype>(entity, bus, attribute, value)` has one branch per
attribute of that type over `entity` or `connection` that holds rows by the
owner map. A branch reads the rows without a snapshot, by the snapshot's
`timestep` field, so the filter reaches the Parquet scan.
`bus` is set only for attributes over `connection`: the bus the port attaches
to, from the connection's `bus` property. A caller filters on
`attribute` first, which drops branches before any read.
"""

from __future__ import annotations

from collections.abc import Callable

import duckdb
from datarecord import Schema
from datarecord.schema.dtypes import DUCK_TYPES

from datarecord_session.changes import SUBJECTS
from datarecord_session.packs import field_of, literal, quote

DTYPES = ("float", "int", "bool", "str")


def _without_snapshot(schema: Schema) -> str:
    return f"snapshot.{field_of(schema, 'snapshot', 'timestep')} IS NULL"


def _branch(prefix: str, schema: Schema, attribute: str) -> str:
    dims = schema.attributes[attribute].dims
    source = f"{prefix}.attributes.{quote(attribute)} a"
    entity, bus = "a.entity", "NULL"
    if "connection" in dims:
        entity, bus = f"a.connection.{field_of(schema, 'connection', 'entity')}", "c.bus"
        source += f" LEFT JOIN {prefix}.properties.connection c ON c.connection = a.connection"
    where = f" WHERE {_without_snapshot(schema)}" if "snapshot" in dims else ""
    return (
        f"SELECT {entity} AS entity, {bus}::VARCHAR AS bus, {literal(attribute)} AS attribute, "
        f"a.value FROM {source}{where}"
    )


def create_static_views(con: duckdb.DuckDBPyConnection, prefix: str, schema: Schema) -> list[str]:
    stored = {
        a for (a,) in con.execute(f"SELECT DISTINCT attribute FROM {prefix}.owner_map").fetchall()
    }
    labelled = {a for a, spec in schema.attributes.items() if spec.dims & {"entity", "connection"}}
    names = []
    for dtype in DTYPES:
        attributes = sorted(a for a in stored & labelled if schema.attributes[a].dtype == dtype)
        empty = (
            f"SELECT NULL::VARCHAR AS entity, NULL::VARCHAR AS bus, NULL::VARCHAR AS attribute, "
            f"NULL::{DUCK_TYPES[dtype]} AS value WHERE false"
        )
        sql = " UNION ALL ".join(_branch(prefix, schema, a) for a in attributes) or empty
        con.execute(f"CREATE VIEW {prefix}.static_{dtype} AS {sql}")
        names.append(f"static_{dtype}")
    return names


def _summary_select(prefix: str, schema: Schema, attribute: str) -> str:
    dims = schema.attributes[attribute].dims
    subject = next(dim for dim in SUBJECTS if dim in dims)
    table = f"{prefix}.attributes.{quote(attribute)} a"
    series = "snapshot" in dims and subject != "snapshot"
    constant = (
        "any_value(a.value) FILTER (WHERE a.snapshot IS NULL)" if series else "any_value(a.value)"
    )
    rows = "count(*) FILTER (WHERE a.snapshot IS NOT NULL)" if series else "0::BIGINT"
    per_subject = (
        f"SELECT a.{quote(subject)} AS subject, {constant} AS constant, {rows} AS series_rows "
        f"FROM {table} GROUP BY ALL"
    )
    if subject == "connection":
        entity = field_of(schema, "connection", "entity")
        return (
            f"SELECT {literal(attribute)} AS attribute, 'entity' AS dim, "
            f"s.subject.{entity}::VARCHAR AS label, c.bus::VARCHAR AS bus, "
            "any_value(s.constant)::VARCHAR AS constant, "
            "sum(s.series_rows)::BIGINT AS series_rows "
            f"FROM ({per_subject}) s "
            f"JOIN {prefix}.properties.connection c ON c.connection = s.subject GROUP BY ALL"
        )
    return (
        f"SELECT {literal(attribute)} AS attribute, '{subject}' AS dim, subject::VARCHAR AS label, "
        f"NULL::VARCHAR AS bus, constant::VARCHAR AS constant, series_rows FROM ({per_subject})"
    )


def create_summary(
    con: duckdb.DuckDBPyConnection,
    prefix: str,
    schema: Schema,
    progress: Callable[[int, int], None] | None = None,
) -> list[str]:
    """`<prefix>.attribute_summary(attribute, dim, label, bus, constant, series_rows)` and
    `<prefix>.ctype_attributes(ctype, attribute, entities)`.

    The summary has one row per attribute with stored rows and per subject (an entity, or a bus,
    carrier and so on): its constant value, and how many rows vary by snapshot. A row without a
    snapshot holds for every snapshot, so whether a value is constant or a series is a property
    of the rows. It is built once, as a table, since a registered revision does not change, and
    an entity page would otherwise scan every attribute. `bus` is set for an attribute over
    `connection`: the bus the port attaches to. `ctype_attributes` lists the attributes with a
    stored value for some entity of each ctype, where an entity without a value reads the default
    rather than the attribute not applying to it.

    The summary is filled by one statement per attribute, so that `progress(done, total)` is called
    with `done` 0 before the first and after each of the `total` attributes."""
    stored = {
        a for (a,) in con.execute(f"SELECT DISTINCT attribute FROM {prefix}.owner_map").fetchall()
    }
    selects = [
        _summary_select(prefix, schema, attribute)
        for attribute in sorted(stored & set(schema.attributes))
    ]
    empty = (
        "SELECT NULL::VARCHAR AS attribute, NULL::VARCHAR AS dim, NULL::VARCHAR AS label, "
        "NULL::VARCHAR AS bus, NULL::VARCHAR AS constant, 0::BIGINT AS series_rows WHERE false"
    )
    total = len(selects)
    if progress is not None:
        progress(0, total)
    con.execute(f"CREATE TABLE {prefix}.attribute_summary AS {selects[0] if selects else empty}")
    for done, select in enumerate(selects, start=1):
        if done > 1:
            con.execute(f"INSERT INTO {prefix}.attribute_summary {select}")
        if progress is not None:
            progress(done, total)
    con.execute(
        f"""
        CREATE VIEW {prefix}.ctype_attributes AS
        SELECT e.ctype, s.attribute, count(DISTINCT s.label) AS entities
        FROM {prefix}.attribute_summary s
        JOIN {prefix}.properties.entity e ON e.entity = s.label
        WHERE s.dim = 'entity'
        GROUP BY ALL
        """
    )
    return ["attribute_summary", "ctype_attributes"]
