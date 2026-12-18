# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Time aggregation of PyPSA networks built from a datarecord.

A time aggregation maps each snapshot to a representative snapshot, the first of its
cluster. A record keeps it as a `snapshot.<name>` property. A network built from the record
is clustered to the representative snapshots and solved. Its results are then expanded back
to every snapshot of the record by the rules in `time_aggregation`.
"""

from collections.abc import Mapping, Sequence

import numpy as np
import pandas as pd
import pypsa
from datarecord import LazyRelations, RecordLike, Revision, Schema, select
from datarecord.schema.schema import cast_declared
from datarecord.tools.pypsa import PyPSA
from duckdb import CaseExpression, DuckDBPyConnection, DuckDBPyRelation
from duckdb import ColumnExpression as col
from duckdb import ConstantExpression as lit
from duckdb import FunctionExpression as fn
from duckdb.sqltypes import DuckDBPyType
from playbook.blocks.core import DataRecordError
from playbook.blocks.run import NarrowedRevision

from playbook_library.pypsa_load_shedding import (
    MARGINAL_COST_SHED,
    P_SHED,
    load_buses,
    with_load_shed,
)
from playbook_library.time_aggregation import (
    Overlay,
    TimeAxis,
    TimeLabels,
    apportioned,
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
"""The time axis of a record the PyPSA tool writes, whose snapshots are structs."""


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
    """Whether a record of `schema` has investment periods, so `snapshot` is over `period`."""
    return PYPSA_TIME.period in schema.over(PYPSA_TIME.dim)


def snapshot_labels(schema: Schema, column: pd.Series) -> pd.Series:
    """Return the snapshots in `column`, read from a record of `schema`, as PyPSA labels them.

    PyPSA labels a snapshot by the tuple `(period, timestep)` in a record with investment
    periods, and by its timestep in any other.
    """
    if not has_periods(schema):
        return column.map(lambda s: s["timestep"], na_action="ignore")
    return column.map(lambda s: (s["period"], s["timestep"]), na_action="ignore")


def _typed(
    con: DuckDBPyConnection, frame: pd.DataFrame, types: dict[str, DuckDBPyType]
) -> DuckDBPyRelation:
    """Return `frame` as a relation, with each column in `types` cast to its type."""
    rel = con.from_df(frame)
    casts = {c: f'CAST("{c}" AS {t}) AS "{c}"' for c, t in types.items()}
    return rel.project(", ".join(casts.get(c, f'"{c}"') for c in rel.columns))


def _packed(schema: Schema, frame: pd.DataFrame, labels: Sequence[str]) -> pd.DataFrame:
    """Return `frame` with the snapshots in columns `labels` as the structs `schema` has."""
    if not has_periods(schema):
        packed = {c: frame[c].map(lambda s: {"timestep": s}, na_action="ignore") for c in labels}
    else:
        packed = {
            c: frame[c].map(lambda s: {"period": s[0], "timestep": s[1]}, na_action="ignore")
            for c in labels
        }
    return frame.assign(**packed)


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
    if has_periods(schema):
        aggregations = time_aggregations(schema, PYPSA_TIME)
        frame = frame.assign(
            **{n: frame[n].map(lambda s: s[1], na_action="ignore") for n in aggregations}
        )
    return cast_declared(schema, con.from_df(_packed(schema, frame, ["snapshot"])), "snapshot")


def snapshot_frame(record: RecordLike) -> pd.DataFrame:
    """Return every snapshot of `record` with its properties, in axis order.

    Snapshots, and the representatives of time aggregations, are labelled as by
    `snapshot_labels`. Each snapshot also has its `period` and `timestep`. Without
    investment periods, every snapshot has `period` 0.
    """
    schema = record.schema
    rel = time_relation(record, PYPSA_TIME)
    timestep = col("snapshot")["timestep"]
    if not has_periods(schema):
        columns = [timestep.alias(c) if c == "snapshot" else col(c) for c in rel.columns]
        return rel.select(*columns, lit(0).alias("period"), timestep.alias("timestep")).df()
    period = col("snapshot")["period"]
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


PYPSA_LABELS = TimeLabels(PYPSA_TIME, snapshot_frame, snapshot_axis)
"""How PyPSA labels the snapshots of a record, read as a frame and stored back."""


def _shed_frame(n: pypsa.Network, labelled: RecordLike, whole: RecordLike) -> pd.DataFrame:
    """Return the load shed at each bus and snapshot of `whole`, labelled as by `snapshot_labels`.

    `labelled` is the record `n` was built from, its snapshots labelled as in `whole`. At
    a snapshot of `n`, it is the shed of `n`, and none where `n` has no series of it.
    Elsewhere it is the shed `whole` holds, and none where `whole` holds none. It has rows
    only at the buses of `n` with a load (`load_buses`).
    """
    frame = _held_frame(n, labelled)
    labels = pd.Series(frame["snapshot"].to_numpy(), index=_network_snapshots(n, frame))
    buses = load_buses(n)
    own = n.c.buses.dynamic[P_SHED] if P_SHED in n.c.buses.dynamic else pd.DataFrame()
    own = own.reindex(index=n.snapshots, columns=buses, fill_value=0.0)
    snapshots = pd.Index(labels.loc[n.snapshots].to_list(), tupleize_cols=False, name="snapshot")
    shed = own.set_axis(snapshots).rename_axis(columns="bus").stack().rename("value").reset_index()
    if P_SHED in whole.schema.attributes:
        stored = series_frame(whole, P_SHED)[shed.columns]
        shed = pd.concat([stored, shed]).drop_duplicates(["snapshot", "bus"], keep="last")
    grid = pd.DataFrame({"snapshot": snapshot_frame(whole)["snapshot"]})
    grid = grid.merge(pd.DataFrame({"bus": buses}), how="cross")
    return grid.merge(shed, on=["snapshot", "bus"], how="left").fillna({"value": 0.0})


def _shed_cost_frame(n: pypsa.Network, labelled: RecordLike, whole: RecordLike) -> pd.DataFrame:
    """Return the cost of shedding load at each bus and investment period of `whole`.

    `labelled` is the record `n` was built from. In the periods of `n` it is the cost of
    `n`, if `n` has one, and elsewhere the cost `whole` holds. A row `whole` holds for every
    period is repeated at each, so that no cost stands beside another for the same period.
    Without investment periods, `period` is None.
    """
    columns = ["period", "bus", "value"]
    every, solved = [None], [None]
    if has_periods(whole.schema):
        every = snapshot_frame(whole)["period"].unique()
        solved = _held_frame(n, labelled)["period"].unique()
    costs = pd.DataFrame(columns=columns)
    if MARGINAL_COST_SHED in whole.schema.attributes:
        stored = series_frame(whole, MARGINAL_COST_SHED)[columns]
        shared = stored["period"].isna()
        spread = stored[shared].drop(columns="period")
        spread = pd.DataFrame({"period": every}).merge(spread, how="cross")
        costs = pd.concat([spread, stored[~shared]])
    if MARGINAL_COST_SHED in n.c.buses.static:
        own = n.c.buses.static.loc[load_buses(n), MARGINAL_COST_SHED]
        own = own.rename("value").rename_axis("bus").reset_index()
        costs = pd.concat([costs, pd.DataFrame({"period": solved}).merge(own, how="cross")])
    return costs.drop_duplicates(["period", "bus"], keep="last")


def network_record(
    n: pypsa.Network, parent: Revision | NarrowedRevision, base: RecordLike, results_only: bool
) -> RecordLike:
    """Return `n` as `PyPSA.to_datarecord` presents it over `base`, with the load shed of `n`.

    `base` is the record of `parent` that `n` is written over. The load shed is the
    attribute `p_shed`, at every bus with a load and snapshot of the record `unnarrowed`
    gives, if `n` has the bus series of it or `base` declares it. Like the results of `n`,
    it replaces that of `parent` only at the snapshots of `n`, so a step narrowed along
    another dimension than `period` cannot write it. Its cost is the attribute
    `marginal_cost_shed`, as `_shed_cost_frame` gives it, if `n` or that record has one.
    """
    con = parent.store.workspace.con
    shedding = P_SHED in n.c.buses.dynamic or P_SHED in base.schema.attributes
    whole = unnarrowed(parent) if shedding else base
    source = PyPSA.to_datarecord(n, con, results_only=results_only, base=base)
    if not shedding:
        return source
    labelled = _with_period(parent) if results_only else whole
    shed = _shed_frame(n, labelled, whole)
    added = {P_SHED: snapshot_rows(source.schema, con, shed, ["snapshot"])}
    if MARGINAL_COST_SHED in n.c.buses.static or MARGINAL_COST_SHED in whole.schema.attributes:
        period = source.schema.duck_type(source.schema.dimensions["period"])
        costs = _shed_cost_frame(n, labelled, whole)
        added[MARGINAL_COST_SHED] = _typed(con, costs, {"period": period})
    return with_load_shed(source, added)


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


def cluster_network(n: pypsa.Network, rev: Revision, name: str) -> pypsa.Network:
    """Cluster `n`, built from `rev`, by the time aggregation `snapshot.<name>` of `rev`.

    `n` may have only some investment periods of `rev`, or be the one period a step
    narrowed `rev` to. Each cluster becomes one
    snapshot at its representative, weighted by the sum of its snapshots' weightings.
    Series are aggregated as PyPSA's `from_snapshot_map` aggregates them. Raises
    `ValueError` if `rev` has no valid `snapshot.<name>`.
    """
    base = _with_period(rev)
    frame = _held_frame(n, base)
    representatives = checked_clusters(frame, name, PYPSA_TIME)
    snapshots = _network_snapshots(n, frame)
    positions = pd.Index(frame["snapshot"]).get_indexer(representatives)
    snapshot_map = pd.Series(list(snapshots[positions]), index=snapshots)
    return n.cluster.temporal.from_snapshot_map(snapshot_map)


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
    meta: Mapping[str, object] | None = None,
) -> Revision:
    """Store the results of `n_c` at every snapshot of `rev`, as one child revision of it,
    with `meta` as its revision's meta.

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
    - A bus sheds load (`p_shed`) in step with its demand, `p_set` times minus `sign`
      summed over its active loads and clipped at 0. The shed is scaled by that demand
      over its unweighted cluster mean, the mean PyPSA clusters `p_set` by, so a bus sheds
      at most its own demand, and none where that mean is 0.
    - Any other series, flows and duals alike, is held over its cluster.
    - An asset in `left_out`, which the solve left out, draws no demand and starts each
      cluster empty, so it keeps the zero flows and states `n_c` gives it.

    Held flows and uncapped generation keep the weighted energy of each cluster. PyPSA
    averages `p_set` and `p_max_pu` unweighted. So only with uniform weightings within a
    cluster does the cap never bind, shed load keep the energy of each cluster, and the
    expanded dispatch balance per cluster. The expanded dispatch never balances at each
    snapshot.

    Raises `NotImplementedError` for a stochastic network. Raises `ValueError` if `rev`
    has no valid `snapshot.<name>`, or `n_c` is not clustered by it.
    """
    if n_c.has_scenarios:
        raise NotImplementedError("Expanding the results of a stochastic network")
    con = rev.store.workspace.con
    base = _with_period(rev)
    frame = _held_frame(n_c, base)
    checked_clusters(frame, name, PYPSA_TIME)
    leads = frame[cluster_starts(frame, name)]
    if not n_c.snapshots.equals(_network_snapshots(n_c, leads)):
        raise ValueError(f"The network is not clustered by snapshot.{name}")
    results = network_record(n_c, rev, rev.record, results_only=True)
    weightings = ("snapshot_weighting_generators", "snapshot_weighting_stores")
    snapshots = snapshot_frame(base)
    weight, progress = (_weighting(base, snapshots, attribute) for attribute in weightings)
    clusters = cluster_members(snapshots, name, weight, progress, PYPSA_TIME)
    members = snapshot_rows(base.schema, con, clusters, ["snapshot", "rep"])
    dropped = con.from_df(pd.DataFrame({"entity": list(left_out)}, dtype=str))
    demand = _series_of(base, "p_set", "Load").join(dropped, "entity", how="anti")
    profile = _series_of(base, "p_max_pu", "Generator")
    loads = n_c.loads.loc[n_c.loads["active"], ["bus", "sign"]].rename_axis("entity")
    by_bus = demand.join(con.from_df(loads.reset_index()), "entity")
    keys = "bus, snapshot, scenario"
    bus_demand = by_bus.aggregate(f"{keys}, greatest(sum(-sign * value), 0) AS value", keys)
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
            return interpolated(rel, members, starts, PYPSA_TIME)
        if attribute == "p":
            return shaped(rel, members, demand, profile, capacity, PYPSA_TIME)
        if attribute == P_SHED:
            return apportioned(rel, members, bus_demand, "bus", PYPSA_TIME)
        return held(rel, members, PYPSA_TIME)

    attributes = LazyRelations(tuple(results.attributes), expanded)
    return rev.store.commit(Overlay(results, attributes=attributes), parent=rev, meta=meta)
