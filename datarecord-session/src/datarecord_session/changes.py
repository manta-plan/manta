# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The `changes` table of a diff registration: what differs between two revisions.

`<prefix>.changes(attribute, dim, label, bus, before, after, series_rows, ratio)` has one row
per attribute and subject whose value differs. A subject is the first of `SUBJECTS` among the
attribute's dimensions: an entity, a global constraint, a bus, a carrier, and so on. An attribute
over `connection` is reported per entity and the bus the port attaches to. A value that varies by snapshot has no
`before` and `after`, only `series_rows`, how many rows differ, and `ratio`, their median
after/before. Only the attributes the layers between the two revisions wrote are compared, and a
row a layer restates unchanged is no change.
"""

from __future__ import annotations

import duckdb
from datarecord import Schema

from datarecord_session.packs import field_of, literal, quote

SUBJECTS = (
    "entity",
    "connection",
    "global_constraint",
    "bus",
    "carrier",
    "sub_network",
    "period",
    "snapshot",
    "scenario",
)

_EMPTY = (
    "SELECT NULL::VARCHAR AS attribute, NULL::VARCHAR AS dim, NULL::VARCHAR AS label, "
    "NULL::VARCHAR AS bus, NULL::VARCHAR AS before, NULL::VARCHAR AS after, "
    "0::BIGINT AS series_rows, NULL::DOUBLE AS ratio WHERE false"
)


def _select(
    before_prefix: str,
    after_prefix: str,
    schema: Schema,
    attribute: str,
    dims: list[str],
    present: tuple[bool, bool],
) -> str:
    subject = next(dim for dim in SUBJECTS if dim in dims)
    view = f"attributes.{quote(attribute)}"
    after = f"FROM {after_prefix}.{view}" if present[0] else None
    before = f"FROM {before_prefix}.{view}" if present[1] else None
    after = after or f"{before} WHERE false"
    before = before or f"{after} WHERE false"
    if subject == "connection":
        dim, label, bus = (
            "entity",
            f"k.connection.{field_of(schema, 'connection', 'entity')}",
            "c.bus",
        )
        buses = f"LEFT JOIN {after_prefix}.properties.connection c ON c.connection = k.connection"
    else:
        dim, label, bus, buses = subject, f"k.{quote(subject)}", "NULL", ""
    series = "snapshot" in dims and subject != "snapshot"
    on = " AND ".join(f"b.{quote(d)} IS NOT DISTINCT FROM s.{quote(d)}" for d in dims)
    keys = ", ".join(f"coalesce(s.{quote(d)}, b.{quote(d)}) AS {quote(d)}" for d in dims)
    ratio = "TRY_CAST(after AS DOUBLE) / nullif(TRY_CAST(before AS DOUBLE), 0)"
    return f"""
        SELECT {literal(attribute)} AS attribute, '{dim}' AS dim,
               {label}::VARCHAR AS label, {bus}::VARCHAR AS bus,
               {"NULL" if series else "any_value(before)"} AS before,
               {"NULL" if series else "any_value(after)"} AS after,
               {"count(*)" if series else "0"} AS series_rows,
               median({ratio}) AS ratio
        FROM (
            SELECT {keys}, b.value::VARCHAR AS before, s.value::VARCHAR AS after
            FROM ({before}) b FULL JOIN ({after}) s ON {on}
            WHERE b.value IS DISTINCT FROM s.value
        ) k {buses}
        GROUP BY ALL"""


def create_changes(
    con: duckdb.DuckDBPyConnection,
    prefix: str,
    after_prefix: str,
    before_prefix: str,
    after: Schema,
    before: Schema,
    written: list[str],
) -> None:
    selects = []
    for attribute in written:
        present = (attribute in after.attributes, attribute in before.attributes)
        if not any(present):
            continue
        schema = after if present[0] else before
        dims = list(schema.attributes[attribute].dims)
        selects.append(_select(before_prefix, after_prefix, schema, attribute, dims, present))
    sql = " UNION ALL ".join(selects) or _EMPTY
    con.execute(f"CREATE TABLE {prefix}.changes AS {sql}")
