# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Load shedding: demand a PyPSA network may leave unmet at each bus with a load, at a cost.

The shed load is the linopy variable `Bus-p_shed`, which PyPSA writes to the bus series
`p_shed`. PyPSA's datarecord converter only knows PyPSA's own attributes, so
`with_load_shed` declares `p_shed` on the record a network is written as.
"""

from collections.abc import Callable, Mapping, Sequence

import pandas as pd
import pypsa
import xarray as xr
from datarecord import Flags, LazyRelations, RecordLike, Revision
from datarecord.schema.schema import AttributeSpec
from duckdb import DuckDBPyRelation
from playbook.blocks.run import NarrowedRevision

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

P_SHED_FLAGS = Flags(varies=frozenset({"snapshot", "bus"}), broadcast=frozenset({"scenario"}))

SHED_ATOL = 1e-6
"""The most load, in MW, a merged bus without demand may shed and still count as shedding none."""


def _is_nodal_balance(constraint: str) -> bool:
    """Whether `constraint` is a nodal balance of buses, as PyPSA names those."""
    return constraint.startswith("Bus-") and constraint.endswith("nodal_balance")


def _objective_weightings(
    n: pypsa.Network, sns: pd.Index, multi_investment_periods: bool
) -> xr.DataArray:
    """Return the weight of each snapshot of `sns` in the objective, as PyPSA weighs operation.

    Solved over investment periods, it includes the weighting of each snapshot's period.
    """
    weightings = n.snapshot_weightings.objective.loc[sns]
    if multi_investment_periods:
        periods = n.investment_period_weightings.objective
        weightings = weightings * periods.loc[sns.get_level_values("period")].to_numpy()
    return xr.DataArray(weightings.to_numpy(), coords=[sns])


def bus_demand(n: pypsa.Network, loads: pd.Index) -> pd.DataFrame:
    """Return the demand of the active loads of `loads` of `n` at each of their buses, by snapshot.

    As in PyPSA's nodal balances, a load demands its `p_set` times minus its `sign`, so a
    load that generates demands less than nothing.
    """
    static = n.c.loads.static.loc[loads]
    static = static[static["active"]]
    p_set = n.get_switchable_as_dense("Load", "p_set", inds=static.index)
    return (-p_set * static["sign"]).T.groupby(static["bus"]).sum().T


def shed_load(
    marginal_cost: float, multi_investment_periods: bool
) -> Callable[[pypsa.Network, pd.Index], None]:
    """Return PyPSA extra functionality that lets each bus with demand shed load.

    It adds the variable `Bus-p_shed`, at least zero and at most the demand of the bus at
    each snapshot as `bus_demand` gives it, at each bus with demand at some snapshot of
    `sns`, to every nodal balance of those buses, and its cost of `marginal_cost` per MWh to
    the objective, weighted as PyPSA weighs operation. Solved over investment periods if
    `multi_investment_periods`. Raises `NotImplementedError` for a stochastic network.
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
            balance.update(lhs=balance.lhs + shed)
        weightings = _objective_weightings(n, sns, multi_investment_periods)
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
    """`source` with the attribute `p_shed`, whose rows are `rows`."""

    def __init__(self, source: RecordLike, rows: DuckDBPyRelation) -> None:
        schema = source.schema.model_copy(
            update={"attributes": {**source.schema.attributes, P_SHED: P_SHED_SPEC}}
        )
        attributes = LazyRelations(
            tuple(dict.fromkeys((*source.attributes, P_SHED))),
            lambda name: rows if name == P_SHED else source.attributes[name],
        )
        super().__init__(source, schema, attributes=attributes)

    def flags(self, **categories: str | Sequence[str]) -> dict[str, Flags]:
        if categories:
            raise NotImplementedError(f"Flags of {P_SHED} by category")
        return {**self.source.flags(), P_SHED: P_SHED_FLAGS}


def with_load_shed(source: RecordLike, rows: DuckDBPyRelation) -> RecordLike:
    """Return `source` with the attribute `p_shed`, whose `snapshot`, `bus` and `value` are `rows`.

    The snapshots of `rows` are as `source` stores them. A record over one with `p_shed`
    declares it too, and `rows` replace its own. Raises `ValueError` if `source` declares
    `p_shed` otherwise.
    """
    declared = source.schema.attributes.get(P_SHED, P_SHED_SPEC)
    if declared != P_SHED_SPEC:
        raise ValueError(f"The record declares {P_SHED} otherwise: {declared}")
    long = rows.project(
        "snapshot, NULL::VARCHAR AS scenario, bus, "
        f"'{P_SHED}' AS attribute, NULL::DOUBLE AS breakpoint, value::DOUBLE AS value"
    )
    return _WithLoadShed(source, long)


def commit_over(
    parent: Revision, source: RecordLike, meta: Mapping[str, object] | None
) -> Revision:
    """Commit `source` as a child revision of `parent`, materialised if it adds an attribute.

    The child has `meta` as its revision's meta.

    A revision whose layer adds an attribute that an ancestor layer's schema lacks, such as
    `p_shed`, cannot be read once reopened in another workspace: datarecord folds every
    layer with the attribute names of the last. Materialising the child right after its
    commit writes its owner map, so a read stops there. Works around the datarecord fold
    bug until datarecord filters attributes per layer in `_fold_onto`.
    """
    child = parent.store.commit(source, parent=parent, meta=meta)
    if not source.schema.attributes.keys() <= parent.record.schema.attributes.keys():
        (child.revision if isinstance(child, NarrowedRevision) else child).materialise()
    return child
