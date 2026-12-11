# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Time aggregation of PyPSA networks built from a datarecord.

A time aggregation maps each snapshot to a representative snapshot, the first of its
cluster. A record keeps it as a `snapshot.<name>` property. A network built from the record
is clustered to the representative snapshots and solved. Its results are then expanded back
to every snapshot of the record by the rules in `time_aggregation`.
"""

from collections.abc import Sequence

import numpy as np
import pandas as pd
import pypsa
from datarecord import LazyRelations, RecordLike, Revision, Schema, select
from datarecord.schema.schema import cast_declared
from datarecord.tools.pypsa import PyPSA
from duckdb import CaseExpression, DuckDBPyConnection, DuckDBPyRelation
from duckdb import ColumnExpression as col
from duckdb import FunctionExpression as fn
from duckdb.sqltypes import DuckDBPyType
from playbook.blocks.core import DataRecordError
from playbook.blocks.run import NarrowedRevision

from playbook_library.time_aggregation import (
    Overlay,
    TimeAxis,
    TimeLabels,
    checked_clusters,
    cluster_members,
    cluster_starts,
    held,
    interpolated,
    settled,
    shaped,
    time_aggregations,
    time_relation,
)

PYPSA_TIME = TimeAxis("snapshot", "timestep", "period")
"""The time axis of a record with investment periods, whose snapshots are structs."""


def unnarrowed(rev: Revision | NarrowedRevision) -> RecordLike:
    """The record of `rev`, or of the revision a step narrowed to one period.

    Raises:
        DataRecordError: If a step narrowed `rev` along another dimension, whose whole
            network PyPSA cannot build or write back.
    """
    if not isinstance(rev, NarrowedRevision):
        return rev.record
    others = sorted(rev.labels.keys() - {"period"})
    if others:
        raise DataRecordError(
            f"The whole network of a revision narrowed at {others} cannot be built or written "
            "back: only a selection of 'period' can be undone, so select no other dimension "
            "on this step"
        )
    return rev.revision.record


def _with_period(rev: Revision | NarrowedRevision) -> RecordLike:
    """The record of `rev`, or of the revision a step narrowed, at its period with `period` kept.

    Its snapshots are then labelled as the PyPSA tool writes the results of a network
    built from `rev`.
    """
    if isinstance(rev, NarrowedRevision) and "period" in rev.labels:
        return select(rev.revision.record, **{**rev.labels, "period": [rev.labels["period"]]})
    return rev.record


def has_periods(schema: Schema) -> bool:
    """Whether a record of `schema` has investment periods, so `snapshot` is a multi-dim."""
    return PYPSA_TIME.dim in schema.multi_dimensions


def pypsa_time(schema: Schema) -> TimeAxis:
    """Return the time axis of a record of `schema`.

    Without investment periods, a time aggregation refers to `snapshot` itself.
    """
    if has_periods(schema):
        return PYPSA_TIME
    return TimeAxis(PYPSA_TIME.dim, PYPSA_TIME.dim, None)


def snapshot_labels(schema: Schema, column: pd.Series) -> pd.Series:
    """Return the snapshots in `column`, read from a record of `schema`, as PyPSA labels them.

    A record with investment periods stores a snapshot as a struct, which PyPSA labels by
    the tuple `(period, timestep)`. Any other snapshot is its timestep already.
    """
    if not has_periods(schema):
        return column
    return column.map(lambda s: (s["period"], s["timestep"]), na_action="ignore")


def _typed(
    con: DuckDBPyConnection, frame: pd.DataFrame, types: dict[str, DuckDBPyType]
) -> DuckDBPyRelation:
    """Return `frame` as a relation, with each column in `types` cast to its type."""
    rel = con.from_df(frame)
    casts = {c: f'CAST("{c}" AS {t}) AS "{c}"' for c, t in types.items()}
    return rel.project(", ".join(casts.get(c, f'"{c}"') for c in rel.columns))


def _packed(schema: Schema, frame: pd.DataFrame, labels: Sequence[str]) -> pd.DataFrame:
    """Return `frame` with the snapshots in columns `labels` as structs, if `schema` has periods."""
    if not has_periods(schema):
        return frame
    structs = {
        c: frame[c].map(lambda s: {"period": s[0], "timestep": s[1]}, na_action="ignore")
        for c in labels
    }
    return frame.assign(**structs)


def snapshot_rows(
    schema: Schema, con: DuckDBPyConnection, frame: pd.DataFrame, labels: Sequence[str]
) -> DuckDBPyRelation:
    """Return `frame` as a relation, with the snapshots in columns `labels` as `schema` has them.

    It reverses `snapshot_labels`.
    """
    snapshot = schema.duck_type(schema.dimensions["snapshot"])
    return _typed(con, _packed(schema, frame, labels), dict.fromkeys(labels, snapshot))


def snapshot_axis(schema: Schema, con: DuckDBPyConnection, frame: pd.DataFrame) -> DuckDBPyRelation:
    """Return `frame`, the snapshots and properties as `snapshot_frame` gives them, as stored.

    It reverses `snapshot_frame` over the columns of the `snapshot` axis of `schema`.
    """
    axis = pypsa_time(schema)
    aggregations = time_aggregations(schema, axis)
    if has_periods(schema):
        frame = frame.assign(
            **{n: frame[n].map(lambda s: s[1], na_action="ignore") for n in aggregations}
        )
    return cast_declared(schema, con.from_df(_packed(schema, frame, ["snapshot"])), "snapshot")


def snapshot_frame(record: RecordLike) -> pd.DataFrame:
    """Return every snapshot of `record` with its properties, in axis order.

    Snapshots, and the representatives of time aggregations, are labelled as by
    `snapshot_labels`. Each snapshot also has its `period` and `timestep`. Without
    investment periods, every snapshot has `period` 0 and is its own timestep.
    """
    schema = record.schema
    rel = time_relation(record, PYPSA_TIME)
    if not has_periods(schema):
        frame = rel.df()
        return frame.assign(period=0, timestep=frame["snapshot"])
    period = col("snapshot")["period"]
    timestep = col("snapshot")["timestep"]
    pairs = {"snapshot": fn("row", period, timestep)}
    pairs |= {
        n: CaseExpression(col(n).isnotnull(), fn("row", period, col(n)))
        for n in time_aggregations(schema, PYPSA_TIME)
    }
    columns = [pairs.get(c, col(c)).alias(c) for c in rel.columns]
    return rel.select(*columns, period.alias("period"), timestep.alias("timestep")).df()


def series_frame(record: RecordLike, attribute: str) -> pd.DataFrame:
    """Return the rows of `attribute` of `record`, labelled as by `snapshot_labels`."""
    frame = record.attributes[attribute].df()
    if "snapshot" not in frame:
        return frame
    return frame.assign(snapshot=snapshot_labels(record.schema, frame["snapshot"]))


PYPSA_LABELS = TimeLabels(pypsa_time, snapshot_frame, snapshot_axis)
"""How PyPSA labels the snapshots of a record, read as a frame and stored back."""


def _network_snapshots(n: pypsa.Network, frame: pd.DataFrame) -> pd.Index:
    """Return the snapshots in `frame` as PyPSA indexes them in `n`.

    With investment periods, the index has the levels `period` and `timestep`.
    """
    if not n.has_periods:
        return pd.Index(frame["timestep"], name="snapshot")
    return pd.MultiIndex.from_frame(frame[["period", "timestep"]])


def _held_frame(n: pypsa.Network, base: RecordLike) -> pd.DataFrame:
    """Return the snapshots of `base` in the investment periods `n` has, as `snapshot_frame` does.

    A network built from a `base` with investment periods may have only some of them. A
    network without them was built from a `base` of one period, and has every snapshot.
    """
    frame = snapshot_frame(base)
    if not n.has_periods:
        return frame
    return frame[frame["period"].isin(n.snapshots.unique(level="period"))]


def snapshot_map(n: pypsa.Network, rev: Revision, name: str) -> pd.Series:
    """Return the representative of each snapshot of `n`, built from `rev`, by `snapshot.<name>`.

    `n` may have only some investment periods of `rev`, or be the one period a step
    narrowed `rev` to. Snapshots are labelled as `n` labels them. Raises `ValueError` if
    `rev` has no valid `snapshot.<name>`.
    """
    base = _with_period(rev)
    frame = _held_frame(n, base)
    representatives = checked_clusters(frame, name, pypsa_time(base.schema))
    snapshots = _network_snapshots(n, frame)
    positions = pd.Index(frame["snapshot"]).get_indexer(representatives)
    return pd.Series(list(snapshots[positions]), index=snapshots)


def cluster_network(n: pypsa.Network, rev: Revision, name: str) -> pypsa.Network:
    """Cluster `n`, built from `rev`, by the time aggregation `snapshot.<name>` of `rev`.

    Each cluster becomes one snapshot at its representative, weighted by the sum of its
    snapshots' weightings. Series are aggregated as PyPSA's `from_snapshot_map` aggregates
    them. Raises `ValueError` as `snapshot_map` does.
    """
    return n.cluster.temporal.from_snapshot_map(snapshot_map(n, rev, name))


STATES = {
    "state_of_charge": (
        "StorageUnit",
        "cyclic_state_of_charge",
        "cyclic_state_of_charge_per_period",
        "state_of_charge_initial_per_period",
        "state_of_charge_initial",
    ),
    "e": ("Store", "e_cyclic", "e_cyclic_per_period", "e_initial_per_period", "e_initial"),
}
"""The results that are a state at the end of a snapshot, with the attributes that set its start.

Each maps to its component, its flags for cycling over the horizon, cycling per period and
starting afresh per period, and its initial state.
"""


def _starts(
    n_c: pypsa.Network,
    unsolved: pypsa.Network,
    name: str,
    leads: pd.DataFrame,
    multi_investment_periods: bool,
) -> pd.DataFrame:
    """Return the state `name` of each entity of `n_c` before each of its snapshots.

    `leads` has the row of the record for each snapshot of `n_c`, and labels the result.
    A cluster starts where PyPSA starts it. Storage that cycles ends where it starts.
    Solved over investment periods, storage that cycles per period opens each period at
    that period's last state. Storage that starts afresh per period opens it at its
    initial state. Within a period, both carry over the state of the snapshot before.
    Any other storage opens its first active cluster at its last active state if it
    cycles, or at its initial state if not. Each later cluster carries over the last
    active state. An inactive cluster keeps its own state. Initial states come from
    `unsolved`, because a solve may overwrite them.
    """
    ctype, *flags, initial_state = STATES[name]
    c = n_c.components[ctype]
    states = c.dynamic[name]
    active = c.get_activity_mask(index=states.columns).to_numpy(bool)
    cyclic, cycles_per_period, starts_per_period = (
        c.static.loc[states.columns, flags].to_numpy(bool).T
    )
    initial = unsolved.components[ctype].static.loc[states.columns, initial_state].to_numpy(float)
    values = states.to_numpy()
    carried = np.roll(states.where(active).ffill().to_numpy(), 1, axis=0)
    lagged = pd.DataFrame(carried).ffill().to_numpy()
    first = active & (active.cumsum(axis=0) == 1)
    overall = np.where(first & ~cyclic, initial, lagged)
    opens = cluster_starts(leads, "period")[:, None]
    ends = states.groupby(leads["period"].to_numpy()).transform("last").to_numpy()
    wrapped = np.where(cycles_per_period, ends, initial)
    per_period = np.where(opens, wrapped, np.roll(values, 1, axis=0))
    by_period = multi_investment_periods & (cycles_per_period | starts_per_period)
    opening = np.where(by_period, per_period, overall)
    previous = pd.DataFrame(np.where(active, opening, values), columns=states.columns)
    previous["snapshot"] = leads["snapshot"].to_numpy()
    return previous.melt(id_vars="snapshot", var_name="entity", value_name="previous")


def _weighting(base: RecordLike, frame: pd.DataFrame, attribute: str) -> np.ndarray:
    """Return the snapshot weighting `attribute` of `base` at each snapshot of `frame`.

    It is read as PyPSA builds it: rows reach snapshots by the broadcast rule, and a
    snapshot that none reaches weighs 1, PyPSA's default.
    """
    if attribute not in base.flags():
        return np.ones(len(frame))
    rows = settled(base, attribute, PYPSA_TIME).df()
    labelled = rows.assign(snapshot=snapshot_labels(base.schema, rows["snapshot"]))
    return frame["snapshot"].map(labelled.set_index("snapshot")["value"]).fillna(1.0).to_numpy()


def _series_of(base: RecordLike, attribute: str, ctype: str) -> DuckDBPyRelation:
    """Return the rows of input `attribute` over snapshots for the entities of component `ctype`.

    Without rows of `attribute` in `base`, the relation is empty with the same columns.
    """
    entities = base.properties["entity"].filter(f"ctype = '{ctype}'").project("entity")
    if attribute not in base.flags():
        return entities.filter("false").project(
            "entity, NULL AS snapshot, NULL AS scenario, NULL::DOUBLE AS value"
        )
    rows = settled(base, attribute, PYPSA_TIME)
    return rows.join(entities, "entity").project("entity, snapshot, scenario, value")


def write_expanded_results(
    n_c: pypsa.Network,
    unsolved: pypsa.Network,
    rev: Revision,
    name: str,
    multi_investment_periods: bool,
    left_out: Sequence[str] = (),
) -> Revision:
    """Store the results of `n_c` at every snapshot of `rev`, as one child revision of it.

    `n_c` is the network of `rev`, or some investment periods of it, or the one period a
    step narrowed `rev` to, clustered by
    `snapshot.<name>` and solved. It was solved over investment periods if
    `multi_investment_periods`. `unsolved` is that network before the solve, with the
    initial states it started from. Rows of the periods `n_c` lacks are those that a
    results-only write of `n_c` gives. Rows at the representative snapshots are kept and
    spread over their clusters by these rules:

    - A load draws its original `p_set`.
    - A generator with a `p_max_pu` series follows that series within a cluster. Its
      dispatch is scaled by `p_max_pu` over its cluster mean, weighted by the generator
      weightings. It is capped at `p_nom_opt * p_max_pu`, and held where that mean is 0.
    - A state (`state_of_charge`, `e`) runs from the state its cluster starts at to its
      own at the cluster's end. It moves in step with the store weightings. A cluster starts where
      PyPSA starts it: wrapped, at the initial state or carried over. An inactive cluster
      keeps the state PyPSA reports there.
    - Any other series, flows and duals alike, is held over its cluster.
    - An asset in `left_out`, which the solve left out, draws no demand and starts each
      cluster empty, so it keeps the zero flows and states `n_c` gives it.

    Held flows and uncapped generation keep the weighted energy of each cluster. PyPSA
    averages `p_set` and `p_max_pu` unweighted. So only with uniform weightings within a
    cluster does the cap never bind and the expanded dispatch balance per cluster. The
    expanded dispatch never balances at each snapshot.

    Raises `NotImplementedError` for a stochastic network. Raises `ValueError` if `rev`
    has no valid `snapshot.<name>`, or `n_c` is not clustered by it.
    """
    if n_c.has_scenarios:
        raise NotImplementedError("Expanding the results of a stochastic network")
    con = rev.store.workspace.con
    base = _with_period(rev)
    frame = _held_frame(n_c, base)
    axis = pypsa_time(base.schema)
    checked_clusters(frame, name, axis)
    leads = frame[cluster_starts(frame, name)]
    if not n_c.snapshots.equals(_network_snapshots(n_c, leads)):
        raise ValueError(f"The network is not clustered by snapshot.{name}")
    results = PyPSA.to_datarecord(n_c, con, results_only=True, base=rev.record)
    weightings = ("snapshot_weighting_generators", "snapshot_weighting_stores")
    snapshots = snapshot_frame(base)
    weight, progress = (_weighting(base, snapshots, attribute) for attribute in weightings)
    clusters = cluster_members(snapshots, name, weight, progress, axis)
    members = snapshot_rows(base.schema, con, clusters, ["snapshot", "rep"])
    dropped = con.from_df(pd.DataFrame({"entity": list(left_out)}, dtype=str))
    demand = _series_of(base, "p_set", "Load").join(dropped, "entity", how="anti")
    profile = _series_of(base, "p_max_pu", "Generator")
    capacities = n_c.generators["p_nom_opt"].rename("value").rename_axis("entity")
    capacity = con.from_df(capacities.reset_index())
    held_snapshots = snapshot_rows(base.schema, con, frame[["snapshot"]], ["snapshot"])

    def expanded(attribute: str) -> DuckDBPyRelation:
        rel = results.attributes[attribute]
        if "snapshot" not in rel.columns:
            return rel
        inside = rel.join(held_snapshots, "snapshot", how="semi")
        elsewhere = rel.join(held_snapshots, "snapshot", how="anti")
        return spread(attribute, inside).union(elsewhere)

    def spread(attribute: str, rel: DuckDBPyRelation) -> DuckDBPyRelation:
        if attribute in STATES:
            previous = _starts(n_c, unsolved, attribute, leads, multi_investment_periods)
            previous.loc[previous["entity"].isin(left_out), "previous"] = 0.0
            starts = snapshot_rows(base.schema, con, previous, ["snapshot"])
            return interpolated(rel, members, starts, axis)
        if attribute == "p":
            return shaped(rel, members, demand, profile, capacity, axis)
        return held(rel, members, axis)

    attributes = LazyRelations(tuple(results.attributes), expanded)
    return rev.store.commit(Overlay(results, attributes=attributes), parent=rev)
