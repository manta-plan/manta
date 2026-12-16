# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Load shedding: demand a PyPSA network may leave unmet at each bus with a load, at a cost.

The shed load is the linopy variable `Bus-p_shed`, which PyPSA writes to the bus series
`p_shed`, and its cost is the bus column `marginal_cost_shed`. PyPSA's datarecord converter
only knows PyPSA's own attributes, so `with_load_shed` declares both on the record a network
is written as.
"""

from collections.abc import Callable, Mapping, Sequence

import pandas as pd
import pypsa
import xarray as xr
from datarecord import Flags, LazyRelations, RecordLike, Selection, select
from datarecord.schema.schema import AttributeSpec
from duckdb import DuckDBPyRelation

from playbook_library.time_aggregation import Overlay

P_SHED = "p_shed"
"""The bus series of shed load, in MW."""

P_SHED_SPEC = AttributeSpec(
    dtype="float",
    dims=frozenset({"snapshot", "bus", "scenario"}),
    default=0.0,
    unit="MW",
    description="Load shed at a bus",
)

MARGINAL_COST_SHED = "marginal_cost_shed"
"""The bus attribute of the cost of shedding load, per MWh, in each investment period."""

MARGINAL_COST_SHED_SPEC = AttributeSpec(
    dtype="float",
    dims=frozenset({"period", "bus", "scenario"}),
    default=0.0,
    unit="currency/MWh",
    description="Marginal cost of shedding load at a bus",
)

SHEDDING = {P_SHED: P_SHED_SPEC, MARGINAL_COST_SHED: MARGINAL_COST_SHED_SPEC}
"""The attributes `with_load_shed` declares."""

SHED_ATOL = 1e-6
"""The most load, in MW, a merged bus without demand may shed and still count as shedding none."""


def _is_nodal_balance(constraint: str) -> bool:
    """Whether `constraint` is a nodal balance of buses, as PyPSA names those."""
    return constraint.startswith("Bus-") and constraint.endswith("nodal_balance")


def load_buses(n: pypsa.Network) -> pd.Index:
    """Return the buses of `n` with a load, the only buses that `p_shed` holds rows at."""
    return pd.Index(n.c.loads.static["bus"].unique(), name="bus")


def price_shed_load(n: pypsa.Network, marginal_cost: float) -> None:
    """Set the cost of shedding load at each bus of `n` with a load to `marginal_cost` per MWh."""
    n.c.buses.static.loc[load_buses(n), MARGINAL_COST_SHED] = marginal_cost


def bus_demand(n: pypsa.Network, loads: pd.Index) -> pd.DataFrame:
    """Return the demand of the active loads of `loads` of `n` at each of their buses, by snapshot.

    As in PyPSA's nodal balances, a load demands its `p_set` times minus its `sign`, so a
    load that generates demands less than nothing.
    """
    static = n.c.loads.static.loc[loads]
    static = static[static["active"]]
    p_set = n.get_switchable_as_dense("Load", "p_set", inds=static.index)
    return (-p_set * static["sign"]).T.groupby(static["bus"]).sum().T


def shed_load(marginal_cost: float) -> Callable[[pypsa.Network, pd.Index], None]:
    """Return PyPSA extra functionality that lets each bus with demand shed load.

    It adds the variable `Bus-p_shed`, at least zero and at most the demand of the bus at
    each snapshot as `bus_demand` gives it, at each bus with demand at some snapshot of
    `sns`, to every nodal balance of those buses, and its cost of `marginal_cost` per MWh to
    the objective, weighted as PyPSA weighs operation of a solve without investment periods.
    Raises `NotImplementedError` for a stochastic network.
    """

    def add(n: pypsa.Network, sns: pd.Index) -> None:
        if n.has_scenarios:
            raise NotImplementedError("Load shedding in a stochastic network")
        m = n.model
        demand = bus_demand(n, n.c.loads.static.index).loc[sns].clip(lower=0.0)
        demand = demand.loc[:, (demand > 0).any()]
        upper = xr.DataArray(demand.to_numpy(), coords=[sns, demand.columns.rename("name")])
        shed = m.add_variables(lower=0, upper=upper, name=f"Bus-{P_SHED}")
        for name in filter(_is_nodal_balance, list(m.constraints)):
            balance = m.constraints[name]
            balance.update(lhs=balance.lhs.add(shed, join="left"))
        weightings = xr.DataArray(n.snapshot_weightings.objective.loc[sns].to_numpy(), coords=[sns])
        m.objective = m.objective + (shed * weightings * marginal_cost).sum()

    return add


def split_shed(shed: pd.DataFrame, buses: pd.Series, demand: pd.DataFrame) -> pd.DataFrame:
    """Return the load shed at each bus of `buses`, split from the bus it merged into.

    `shed` is the load shed at each merged bus by snapshot, `buses` maps each bus to the bus
    it merged into, and `demand` is the demand of each bus by snapshot. Each bus sheds its
    share of its merged bus's demand, so a bus without demand sheds none, and the shed of
    each merged bus is kept at each snapshot. Raises `ValueError` where a merged bus
    without demand sheds load.
    """
    own = demand.reindex(columns=buses.index, fill_value=0.0)
    merged = own.T.groupby(buses).sum().T
    unmet = shed.reindex(columns=merged.columns, fill_value=0.0)
    stray = unmet.where(merged == 0, 0.0).abs() > SHED_ATOL
    if stray.any().any():
        raise ValueError(
            f"Merged buses {stray.columns[stray.any()].tolist()} shed load without demand"
        )
    shares = own / merged[buses.to_numpy()].set_axis(buses.index, axis=1)
    held = unmet[buses.to_numpy()].set_axis(buses.index, axis=1)
    return (held * shares).fillna(0.0)


class _WithLoadShed(Overlay):
    """`source` with the attributes of `SHEDDING` in `added`, each with its rows."""

    def __init__(self, source: RecordLike, added: Mapping[str, DuckDBPyRelation]) -> None:
        specs = {name: SHEDDING[name] for name in added}
        schema = source.schema.model_copy(
            update={"attributes": {**source.schema.attributes, **specs}}
        )
        attributes = LazyRelations(
            tuple(dict.fromkeys((*source.attributes, *added))),
            lambda name: added[name] if name in added else source.attributes[name],
        )
        super().__init__(source, schema, attributes=attributes)
        self.added = added

    def flags(self, **categories: str | Sequence[str]) -> dict[str, Flags]:
        if categories:
            raise NotImplementedError(f"Flags of {list(self.added)} by category")
        broadcast = {"scenario"}
        if "period" not in self.source.schema.over("snapshot"):
            broadcast.add("period")
        added = {
            name: Flags(varies=dims - broadcast, broadcast=dims & broadcast)
            for name, dims in ((name, SHEDDING[name].dims) for name in self.added)
        }
        return {**self.source.flags(), **added}


def with_load_shed(source: RecordLike, added: Mapping[str, DuckDBPyRelation]) -> RecordLike:
    """Return `source` with the attributes of `SHEDDING` in `added`, whose rows are its values.

    Rows have the column `value` after their labels: `snapshot`, as `source` stores it, and
    `bus` for `p_shed`, `period` and `bus` for `marginal_cost_shed`. A `period` is NULL only
    without investment periods. A record over one with either attribute declares it too, and
    the rows replace its own. Raises `ValueError` if `source` declares one otherwise.
    """
    for name in added:
        declared = source.schema.attributes.get(name, SHEDDING[name])
        if declared != SHEDDING[name]:
            raise ValueError(f"The record declares {name} otherwise: {declared}")
    return _WithLoadShed(source, {name: _long(name, rows) for name, rows in added.items()})


def _long(name: str, rows: DuckDBPyRelation) -> DuckDBPyRelation:
    """Return `rows` of `name`, a time label, `bus` and `value`, in the column order of a record."""
    [time] = set(rows.columns) - {"bus", "value"}
    return rows.project(
        f"{time}, NULL::VARCHAR AS scenario, bus, "
        f"'{name}' AS attribute, NULL::DOUBLE AS breakpoint, value::DOUBLE AS value"
    )


def without_shed_cost(record: RecordLike) -> RecordLike:
    """Return `record` without `marginal_cost_shed`, which PyPSA cannot build if periods differ."""
    if isinstance(record, Selection):
        return select(without_shed_cost(record.base), **record.labels)
    if MARGINAL_COST_SHED not in record.schema.attributes:
        return record
    specs = {k: v for k, v in record.schema.attributes.items() if k != MARGINAL_COST_SHED}
    names = tuple(name for name in record.attributes if name != MARGINAL_COST_SHED)
    attributes = LazyRelations(names, lambda name: record.attributes[name])
    schema = record.schema.model_copy(update={"attributes": specs})
    return Overlay(record, schema, attributes=attributes)
