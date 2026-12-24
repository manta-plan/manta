# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The `changes` table of a diff registration: what differs between two revisions.

`<prefix>.changes(attribute, dim, label, bus, before, after, series_rows, ratio, before_varies)`
has one row per attribute and subject whose value differs. A subject is the first of `SUBJECTS`
among the attribute's dimensions: an entity, a global constraint, a bus, a carrier, and so on. An
attribute over `connection` is reported per entity and the bus the port attaches to. A value that
varies by snapshot has no `before` and `after`, only `series_rows`, how many rows differ, and
`ratio`, their median after/before. A row is compared with `before`'s at its labels, or else with
the most specific row `before` stores for every label of some of its dimensions, as datarecord
resolves it. One value stored for every label of dimensions `before` varies over is one row with
`before` NULL, its `after` that value, no `series_rows` and no `ratio`, and `before_varies`
flagging those dimensions, a struct of a BOOLEAN per dimension of the schema as the owner map's
`varies`; every flag is false everywhere else. A subject with such a value and other changes
has one row, the other changes' `before` and `after` and the flags of the value. Only the
attributes the layers between the two revisions wrote are compared, and a row a layer restates
unchanged is no change.

`before` is an ancestor of `after`, and only what the layers between them hold is compared
(`changes_select`): a survey of their keys first, then per attribute their rows folded newest
first, each with `before`'s value at its labels, and the rows of `before` a removed label drops.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

import duckdb
from datarecord import Record, Schema
from datarecord.resolve.sources import LayerSource
from datarecord.schema.schema import flag_type, with_columns
from datarecord.templates import Plan, text
from duckdb import DuckDBPyRelation

from datarecord_session.changeset import RefusedError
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

type Index = tuple[tuple[str, str, str | None], ...]


def _at(alias: str, column: str, field: str | None = None) -> str:
    """`column` of the rows under `alias`, or its `field` where it is a multi-dimension."""
    return f"{alias}.{quote(column)}" + ("" if field is None else f".{quote(field)}")


def _covering(by: Sequence[str], of: Sequence[str]) -> str:
    """Whether a key `by` covers a key `of`: equal on every dimension `by` names a label of."""
    return " AND ".join(f"({a} IS NULL OR {a} = {b})" for a, b in zip(by, of, strict=True))


def _known(alias: str, subject: str, axis: DuckDBPyRelation) -> str:
    """Whether `before`'s `axis` of `subject` holds the row's subject, or the row names none."""
    label = _at(alias, subject)
    return f"({label} IS NULL OR {label} IN (SELECT {quote(subject)} FROM ({text(axis)})))"


def _struct(fields: Mapping[str, str]) -> str:
    return "{" + ", ".join(f"{literal(f)}: {e}" for f, e in fields.items()) + "}"


@dataclass(frozen=True)
class ChangesPlan:
    """The changes of one attribute, a `Plan` of `datarecord.templates`.

    Attributes
    ----------
    dims
        The attribute's dimensions, its rows' key besides `breakpoint`.
    index
        Per dimension of the owner map's index, the column and field the rows hold its label in.
    subject, entity
        The dimension the changes are reported per, and `connection`'s entity field where it
        is that.
    flags
        The schema's dimensions, one field of `before_varies` each.
    layered
        Whether more than one layer holds rows, so that newer ones take over older ones.
    known
        Whether rows have a subject `before` holds rows of, so that they look up their old value
        and the dimensions `before` varies over.
    broad
        Whether `before` may hold rows for every subject.
    removed
        The dimensions some of whose labels the layers removed from rows of `before`.
    read
        `before`'s read of the attribute, when `known` or `removed`.
    """

    dims: tuple[str, ...]
    index: Index
    subject: str
    entity: str | None
    series: bool
    flags: tuple[str, ...]
    layered: bool
    known: bool
    broad: bool
    removed: tuple[str, ...]
    read: Plan | None

    def build(
        self,
        con: duckdb.DuckDBPyConnection,
        *,
        rows: DuckDBPyRelation,
        removed: Mapping[str, DuckDBPyRelation],
        known: DuckDBPyRelation | None = None,
        owners: DuckDBPyRelation | None = None,
        buses: DuckDBPyRelation | None = None,
        **read: Any,
    ) -> DuckDBPyRelation:
        ctes = {"layered": text(rows), "kept": self._kept(removed, known)}
        ctes["flagged"] = self._flagged(owners)
        if self.read is not None:
            ctes["stored"] = text(self.read.build(con, **read))
        ctes["compared"] = self._compared()
        found = "SELECT * FROM compared WHERE old IS DISTINCT FROM new OR replaces"
        if self.removed:
            ctes["gone"] = self._gone(removed)
            found += " UNION ALL BY NAME SELECT * FROM gone WHERE old IS NOT NULL"
        ctes["found"] = found
        listed = ",\n".join(
            f"{n} AS {'NOT MATERIALIZED ' if n == 'stored' else ''}({q})" for n, q in ctes.items()
        )
        return con.sql(f"WITH {listed}\n{self._grouped(buses)}")

    def _kept(self, removed: Mapping[str, DuckDBPyRelation], known: DuckDBPyRelation | None) -> str:
        """The layers' rows no newer row takes over and naming no removed label, each with
        whether `before` knows its subject."""
        where = ["true"]
        if self.layered:
            newer = _covering(self._keys("s"), self._keys("r"))
            where.append(
                f"NOT EXISTS (SELECT 1 FROM layered s WHERE s._layer > r._layer AND {newer})"
            )
        where += [
            f"NOT EXISTS (SELECT 1 FROM ({text(removed[d])}) x WHERE x.{quote(d)} = r.{quote(d)})"
            for d in self.removed
        ]
        known_sql = "false" if known is None else _known("r", self.subject, known)
        return f"SELECT r.*, {known_sql} AS _known FROM layered r WHERE {' AND '.join(where)}"

    def _flagged(self, owners: DuckDBPyRelation | None) -> str:
        """The kept rows with `before_varies`: the dimensions a row leaves NULL that `before`'s
        rows it covers vary over, and `replaces` where there is one."""
        if owners is None:
            return f"SELECT *, {self._unflagged()} AS before_varies, false AS replaces FROM kept"
        varies = {d: f"(k.{quote(d)} IS NULL AND o.varies.{quote(d)})" for d in self.dims}
        fields = {
            f: f"coalesce(bool_or({varies[f]}), false)" if f in varies else "false"
            for f in self.flags
        }
        replaces = f"coalesce(bool_or({' OR '.join(varies.values())}), false)"
        covered = _covering(self._keys("k"), [f"o.{quote(d)}" for d, _, _ in self.index])
        return (
            f"SELECT k.*, {_struct(fields)} AS before_varies, {replaces} AS replaces "
            f"FROM kept k LEFT JOIN ({text(owners)}) o ON k._known AND {covered} GROUP BY ALL"
        )

    def _compared(self) -> str:
        """Each flagged row with the most specific value of `before` covering it, where it has
        a subject `before` knows and replaces no values that vary."""
        kept = ", ".join(f"f.{quote(c)}" for c in (*self.dims, "breakpoint"))
        columns = f"f.attribute, {kept}, f.before_varies, f.replaces, f.value AS new"
        if not self.known:
            return f"SELECT {columns}, NULL AS old FROM flagged f"
        s = quote(self.subject)
        subject = f"b.{s} = f._subject"
        if self.broad:
            subject = f"({subject} OR (f._lookup AND b.{s} IS NULL))"
        others = [f"{a}.{quote(d)}" for d in self.dims if d != self.subject for a in "bf"]
        on = [subject, _covering(others[::2], others[1::2]) or "true"]
        on.append("b.breakpoint IS NOT DISTINCT FROM f.breakpoint")
        specific = " + ".join(f"(b.{quote(d)} IS NOT NULL)::INTEGER" for d in self.dims)
        lookup = "_known AND NOT replaces"
        flagged = f"SELECT *, {lookup} AS _lookup, CASE WHEN {lookup} THEN {s} END AS _subject"
        return (
            f"SELECT {columns}, b.value AS old FROM ({flagged} FROM flagged) f "
            f"LEFT JOIN stored b ON {' AND '.join(on)} "
            f"QUALIFY row_number() OVER (PARTITION BY {kept} ORDER BY {specific} DESC) = 1"
        )

    def _gone(self, removed: Mapping[str, DuckDBPyRelation]) -> str:
        """`before`'s rows naming a label the layers removed, with no new value."""
        columns = ", ".join(f"b.{quote(c)}" for c in (*self.dims, "breakpoint"))
        named = " OR ".join(
            f"b.{quote(d)} IN (SELECT {quote(d)} FROM ({text(removed[d])}))" for d in self.removed
        )
        return (
            f"SELECT b.attribute, {columns}, {self._unflagged()} AS before_varies, "
            f"false AS replaces, NULL AS new, b.value AS old FROM stored b WHERE {named}"
        )

    def _grouped(self, buses: DuckDBPyRelation | None) -> str:
        """The found rows per subject, a connection's per entity and the bus of its port."""
        if buses is None:
            dim, label, bus, join = self.subject, f"k.{quote(self.subject)}", "NULL", ""
            keys = label
        else:
            dim, label, bus = "entity", f"k.connection.{self.entity}", "c.bus"
            join = f"LEFT JOIN ({text(buses)}) c ON c.connection = k.connection"
            keys = f"{label}, {bus}"
        replaced = "any_value(k.new) FILTER (WHERE k.replaces)"
        if self.series:
            before, after = "NULL", replaced
            counted = "count(*) FILTER (WHERE NOT k.replaces)"
        else:
            before = "any_value(k.old)"
            after = f"coalesce(any_value(k.new) FILTER (WHERE NOT k.replaces), {replaced})"
            counted = "0"
        ratio = "TRY_CAST(k.new::VARCHAR AS DOUBLE) / nullif(TRY_CAST(k.old::VARCHAR AS DOUBLE), 0)"
        varies = _struct({f: f"bool_or(k.before_varies.{quote(f)})" for f in self.flags})
        return (
            f"SELECT k.attribute, {literal(dim)} AS dim, {label}::VARCHAR AS label, "
            f"{bus}::VARCHAR AS bus, {before}::VARCHAR AS before, {after}::VARCHAR AS after, "
            f"({counted})::BIGINT AS series_rows, median({ratio}) AS ratio, "
            f"{varies} AS before_varies FROM found k {join} GROUP BY k.attribute, {keys}"
        )

    def _keys(self, alias: str) -> list[str]:
        return [_at(alias, c, f) for _, c, f in self.index]

    def _unflagged(self) -> str:
        return _struct(dict.fromkeys(self.flags, "false"))


def changes_select(before: Record, layers: Sequence[Record]) -> str:
    """The statement of the `changes` rows from `before` to the revision `layers` lead to.

    `layers` are the layers between them, oldest first, each read alone through its one source,
    and only the attributes they wrote are compared. One survey of the layers' keys, of the
    owner map of `before` and of the labels the layers removed plans the statement of each
    attribute: an attribute whose rows are all new subjects reads no `before`, and one with no
    rows left has no statement.

    Raises
    ------
    RefusedError
        `diff_refused`, where rows of an attribute cross: a layer's and another layer's or
        `before`'s, each naming a dimension of the owner map's index the other leaves NULL.
    """
    con = before.con
    sources = [layer.sources[0] for layer in layers]
    schema = sources[-1].schema if sources else before.schema
    written = sorted({a for s in sources for a in s.attributes()})
    rows = {a: _rows(con, schema, sources, a) for a in written}
    used = {d for a in written for d in schema.dimensions_of(a)}
    restated = sorted({d for s in sources for d in s.axes()} & used)
    removed = {d: _removed(before, sources, d) for d in restated}
    owners = text(before._fold.owner_map)
    named, known, kept, removals = _survey(before, schema, rows, removed, owners)
    buses = _buses(before, sources) if "connection" in used else None
    templates = before.workspace.templates
    selects = []
    for a in written:
        dims = schema.dimensions_of(a)
        subject = _subject(schema, a)
        stored = named[a]
        gone = tuple(d for d in dims if d in removals) if stored else ()
        looked = a in known and bool(stored)
        if a not in kept and not gone:
            continue
        read = before._read(a) if looked or gone else None
        index = _index(schema, a)
        plan = ChangesPlan(
            dims=dims,
            index=index,
            subject=subject,
            entity=field_of(schema, "connection", "entity") if subject == "connection" else None,
            series="snapshot" in dims and subject != "snapshot",
            flags=tuple(schema.dimensions),
            layered=sum(a in s.attributes() for s in sources) > 1,
            known=looked,
            broad=subject not in {d for d, _, _ in index} or any(subject not in q for q in stored),
            removed=gone,
            read=None if read is None else read.plan,
        )
        slots: dict[str, Any] = {"rows": rows[a], "removed": {d: removed[d] for d in gone}}
        if looked:
            slots["known"] = before.dimensions[subject]
            slots["owners"] = con.sql(f"FROM ({owners}) WHERE attribute = {literal(a)}")
        if subject == "connection":
            slots["buses"] = buses
        if read is not None:
            slots |= read.kwargs
        once = () if read is None else read.once
        selects.append(templates.memoize(plan, once=once).text(**slots))
    return " UNION ALL ".join(f"({s})" for s in selects) or _empty(schema)


def _subject(schema: Schema, attribute: str) -> str:
    return next(d for d in SUBJECTS if d in schema.dimensions_of(attribute))


def _index(schema: Schema, attribute: str) -> Index:
    """The dimensions of the owner map's index of `attribute`, each with where its rows hold the
    label (`Schema.index_column`)."""
    dims = schema.attributes[attribute].dims
    owned = schema.owned_per(attribute)
    found = ((d, schema.index_column(d, dims)) for d in schema.partial_dimensions if d in owned)
    return tuple((d, c, f) for d, (c, f) in found if c is not None)


def _rows(
    con: duckdb.DuckDBPyConnection, schema: Schema, sources: Sequence[LayerSource], attribute: str
) -> DuckDBPyRelation:
    """The layers' rows of `attribute` in its long columns, each with its layer's position."""
    columns = schema.long_columns_for(attribute)
    arms = [
        f"SELECT {i} AS _layer, * FROM ({text(with_columns(schema, rel, *columns))})"
        for i, s in enumerate(sources)
        if (rel := s.attribute(attribute)) is not None
    ]
    return con.sql(" UNION ALL BY NAME ".join(arms))


def _removed(before: Record, sources: Sequence[LayerSource], dim: str) -> DuckDBPyRelation:
    """The labels of `dim` that `before` or a layer held and the last layer restating it lacks."""
    axes = [before.dimensions[dim], *(s.axis(dim) for s in sources if dim in s.axes())]
    held = " UNION ".join(f"SELECT {quote(dim)} FROM ({text(a)})" for a in axes[:-1])
    return before.con.sql(f"({held}) EXCEPT SELECT {quote(dim)} FROM ({text(axes[-1])})")


def _buses(before: Record, sources: Sequence[LayerSource]) -> DuckDBPyRelation:
    """The bus of each connection of `after`: in the last layer restating them, else `before`."""
    restating = [s for s in sources if "connection" in s.axes()]
    axis = restating[-1].axis("connection") if restating else before.properties["connection"]
    return before.con.sql(f"SELECT connection, bus FROM ({text(axis)})")


type Patterns = dict[str, set[frozenset[str]]]


def _survey(
    before: Record,
    schema: Schema,
    rows: Mapping[str, DuckDBPyRelation],
    removed: Mapping[str, DuckDBPyRelation],
    owners: str,
) -> tuple[Patterns, set[str], set[str], set[str]]:
    """One statement over the layers' keys, `before`'s owner map and the removed labels.

    Returns, per attribute, the dimensions of the owner map's index that `before`'s rows name;
    the attributes with rows of a subject `before` knows; those with such rows or values; and
    the dimensions with removed labels.

    Raises
    ------
    RefusedError
        `diff_refused`, where rows of an attribute cross (`_crossing`).
    """
    partial = schema.partial_dimensions
    parts = []
    for a, rel in rows.items():
        subject = _subject(schema, a)
        stored = a in before.schema.attributes
        known = _known("r", subject, before.dimensions[subject]) if stored else "false"
        parts.append(
            f"SELECT {literal(a)} AS attribute, 0 AS kind, NULL AS named, "
            "bool_or(_known) AS known, bool_or(_known OR value IS NOT NULL) AS kept "
            f"FROM (SELECT *, {known} AS _known FROM ({text(rel)}) r) r"
        )
        if index := _index(schema, a):
            parts.append(f"({_crossing(a, index, subject, rel, owners)})")
    if rows:
        flags = ", ".join(f"{quote(d)} IS NOT NULL" for d in partial)
        listed = ", ".join(map(literal, rows))
        parts.append(
            f"SELECT attribute, -1, [{flags}], NULL, NULL FROM ({owners}) "
            f"WHERE attribute IN ({listed}) GROUP BY ALL"
        )
    parts += [
        f"SELECT {literal(d)}, -2, NULL, count(*) > 0, NULL FROM ({text(rel)})"
        for d, rel in removed.items()
    ]
    named: Patterns = {a: set() for a in rows}
    known, kept, removals = set(), set(), set()
    found = before.con.sql(" UNION ALL ".join(parts)).fetchall() if parts else []
    for a, kind, flagged, yes, is_kept in found:
        if kind == -3 and yes:
            error = ValueError(
                f"rows of {a!r} cross, each naming a dimension the other leaves NULL, "
                "which a diff does not support yet"
            )
            raise RefusedError("diff_refused", error)
        if kind == -2 and yes:
            removals.add(a)
        if kind == -1:
            named[a].add(frozenset(d for d, f in zip(partial, flagged, strict=True) if f))
        if kind == 0:
            known |= {a} if yes else set()
            kept |= {a} if is_kept else set()
    return named, known, kept, removals


def _crossing(a: str, index: Index, subject: str, rows: DuckDBPyRelation, owners: str) -> str:
    """Whether a layer's row of `a` crosses a newer layer's or `before`'s: the two meet, equal or
    one NULL on each dimension of the index, and each names one the other leaves NULL.

    Only `before`'s rows of the subjects the layers name, or of every subject, can meet theirs.
    """
    names = [quote(d) for d, _, _ in index]
    keys = ", ".join(f"{_at('r', c, f)} AS {quote(d)}" for d, c, f in index)
    named = " + ".join(f"({n} IS NOT NULL)::INTEGER * {1 << i}" for i, n in enumerate(names))
    meet = " AND ".join(f"(l.{n} IS NULL OR k.{n} IS NULL OR l.{n} = k.{n})" for n in names)
    near = ""
    if subject in {d for d, _, _ in index}:
        s = quote(subject)
        near = (
            f" AND ({s} IS NULL OR {s} IN (SELECT {s} FROM layered) "
            f"OR EXISTS (SELECT 1 FROM layered WHERE {s} IS NULL))"
        )
    return (
        f"WITH layered AS (SELECT DISTINCT _layer AS layer, {keys} FROM ({text(rows)}) r), "
        f"keyed AS (SELECT * FROM layered UNION ALL SELECT DISTINCT -1, {', '.join(names)} "
        f"FROM ({owners}) WHERE attribute = {literal(a)}{near}), "
        f"named AS (SELECT *, {named} AS _named FROM keyed) "
        f"SELECT {literal(a)}, -3, NULL, count(*) > 0, NULL FROM named l JOIN named k "
        f"ON l.layer >= 0 AND (k.layer > l.layer OR k.layer = -1) AND {meet} "
        "AND (l._named & ~k._named) <> 0 AND (k._named & ~l._named) <> 0"
    )


def _empty(schema: Schema) -> str:
    varies = flag_type(tuple(schema.dimensions))
    return (
        "SELECT NULL::VARCHAR AS attribute, NULL::VARCHAR AS dim, NULL::VARCHAR AS label, "
        "NULL::VARCHAR AS bus, NULL::VARCHAR AS before, NULL::VARCHAR AS after, "
        f"0::BIGINT AS series_rows, NULL::DOUBLE AS ratio, NULL::{varies} AS before_varies "
        "WHERE false"
    )
