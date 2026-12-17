# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Load shed at buses: written as a declared attribute, and split over merged buses."""

from contextlib import closing

import pytest

pypsa = pytest.importorskip("pypsa", reason="the PyPSA blocks need PyPSA installed")

import pandas as pd
from datarecord import Revision, Workspace
from playbook.blocks.core import RevisionRef
from playbook.blocks.run import open_revision, run_block

from playbook_library.overnight_capacity_expansion import OvernightCapacityExpansion
from playbook_library.perfect_capacity_expansion import PerfectCapacityExpansion
from playbook_library.pypsa_configs import Aggregation
from playbook_library.pypsa_helpers import to_network, write_network
from playbook_library.pypsa_load_shedding import (
    MARGINAL_COST_SHED,
    MARGINAL_COST_SHED_SPEC,
    P_SHED,
    P_SHED_SPEC,
    bus_demand,
    shed_load,
    split_shed,
    with_load_shed,
)
from playbook_library.pypsa_spatial_aggregation import SpatialMaps, aggregate_network
from playbook_library.pypsa_time_aggregation import series_frame, snapshot_frame
from playbook_library.rolling_horizon_dispatch import RollingHorizonDispatch
from playbook_library.tests.networks import ASSETS, new_zoned_network
from playbook_library.time_partition import TimePartition

pytestmark = pytest.mark.pypsa

ZONES = Aggregation(bus="zone")
WINDOW = {"optimize_config": {"horizon_hours": 4, "overlap_hours": 0}}


def _shed(n: pypsa.Network) -> pd.DataFrame:
    """Return a load shed of `n` at its first bus that differs between snapshots."""
    values = [float(i % 5) for i in range(len(n.snapshots))]
    return pd.DataFrame({n.buses.index[0]: values}, index=n.snapshots)


@pytest.mark.parametrize(
    ("base_name", "periods", "results_only"),
    [
        ("single_period", None, False),
        ("single_period", None, True),
        ("multi_period", None, False),
        ("multi_period", None, True),
        ("multi_period", [2040], True),
    ],
)
def test_a_network_writes_its_load_shed_as_a_declared_attribute(
    base_name, periods, results_only, request
):
    rev = request.getfixturevalue(base_name)
    n = to_network(rev, periods)
    shed = _shed(n)
    n.c.buses.dynamic[P_SHED] = shed

    written = write_network(n, rev, results_only=results_only)
    again = write_network(to_network(written), written, results_only=True)

    rows = series_frame(written.record, P_SHED)
    assert set(rows["snapshot"]) == set(to_network(rev).snapshots), "a row at every snapshot"
    for record in (written.record, again.record):
        assert record.schema.attributes[P_SHED] == P_SHED_SPEC
        assert series_frame(record, P_SHED)["value"].sum() == pytest.approx(shed.to_numpy().sum())
    for revision in (written, again):
        with closing(Workspace()) as ws:
            built = to_network(open_revision(ws, RevisionRef.from_revision(revision)))
        built_shed = built.c.buses.dynamic[P_SHED].to_numpy().sum()
        assert built_shed == pytest.approx(shed.to_numpy().sum())


def _written_shed(rev: Revision, periods: list[int] | None, offset: float) -> Revision:
    """Write the load shed of `_shed`, plus `offset`, at the snapshots of `periods` of `rev`."""
    n = to_network(rev, periods)
    n.c.buses.dynamic[P_SHED] = _shed(n) + offset
    return write_network(n, rev, results_only=True)


def _shed_by_period(rev: Revision) -> pd.Series:
    """Return the load shed of `rev` summed over each investment period."""
    rows = series_frame(rev.record, P_SHED)
    return rows.groupby(rows["snapshot"].str[0])["value"].sum()


def test_writing_one_investment_period_keeps_the_load_shed_of_the_others(multi_period):
    first = _written_shed(multi_period, [2030], 1.0)

    both = _written_shed(first, [2040], 2.0)

    assert _shed_by_period(both).to_dict() == pytest.approx({2030: 10.0, 2040: 14.0, 2050: 0.0})
    built = to_network(both).c.buses.dynamic[P_SHED]
    assert built.notna().all().all(), "a shed at every snapshot of every period"


@pytest.mark.parametrize(
    ("expansion", "block", "base_name", "selection", "expected"),
    [
        (OvernightCapacityExpansion, RollingHorizonDispatch(WINDOW), "single_period", {}, None),
        (OvernightCapacityExpansion, OvernightCapacityExpansion({}), "single_period", {}, None),
        (
            PerfectCapacityExpansion,
            RollingHorizonDispatch(WINDOW),
            "multi_period",
            {"period": 2040},
            {2030: 10.0, 2040: 0.0, 2050: 12.0},
        ),
    ],
)
def test_a_solve_without_load_shedding_sheds_none(
    expansion, block, base_name, selection, expected, request
):
    solved = expansion({}).run(request.getfixturevalue(base_name))
    rev = _written_shed(solved, None, 1.0)

    result = run_block(block, rev, selection)

    rows = series_frame(result.record, P_SHED)
    assert len(rows) == len(series_frame(rev.record, P_SHED)), "a row at every bus and snapshot"
    if expected is None:
        assert (rows["value"] == 0).all(), "the shed of the base is not carried over"
    else:
        assert _shed_by_period(result).to_dict() == pytest.approx(expected)


def test_a_bus_sheds_at_most_its_own_active_demand():
    n = pypsa.Network()
    n.set_snapshots(range(3))
    n.add("Bus", ["a", "b", "c"])
    n.add("Link", ["ab", "bc"], bus0=["a", "b"], bus1=["b", "c"], p_nom=100.0, p_min_pu=-1.0)
    n.add("Load", "demand", bus="a", p_set=[5.0, 0.0, 2.0])
    n.add("Load", "supply", bus="b", p_set=[3.0, 0.0, 0.0], sign=1.0)
    n.add("Load", "off", bus="c", p_set=10.0, active=False)
    n.add("Generator", "idle", bus="c", p_nom=0.0, marginal_cost=1.0)

    n.optimize(extra_functionality=shed_load(1e5))

    shed = n.c.buses.dynamic[P_SHED].reindex(columns=n.buses.index, fill_value=0.0)
    assert shed["a"].to_numpy() == pytest.approx([2.0, 0.0, 2.0])
    assert (shed["b"] == 0).all(), "a bus of net supply sheds none"
    assert (shed["c"] == 0).all(), "a bus of inactive loads sheds none"
    bound = n.model.variables[f"Bus-{P_SHED}"].upper.to_pandas()
    expected = pd.DataFrame({"a": [5.0, 0.0, 2.0]}, index=n.snapshots)
    pd.testing.assert_frame_equal(bound, expected, check_names=False, check_index_type=False)


@pytest.mark.parametrize("buses", [["z", "a"], ["a", "z"]])
def test_load_is_shed_at_the_bus_whose_demand_is_unmet(buses):
    n = pypsa.Network()
    n.set_snapshots(range(2))
    n.add("Bus", buses)
    n.add("Load", ["lz", "la"], bus=["z", "a"], p_set=[10.0, 1.0])
    n.add("Generator", ["gz", "ga"], bus=["z", "a"], p_nom=[100.0, 0.0], marginal_cost=1.0)

    n.optimize(extra_functionality=shed_load(1e5))

    shed = n.c.buses.dynamic[P_SHED]
    assert shed["a"].to_numpy() == pytest.approx([1.0, 1.0]), "a has no generation"
    assert (shed["z"] == 0).all(), "z generates its demand"


@pytest.mark.parametrize(
    ("shed", "demand", "expected"),
    [
        ({"m": [6.0, 3.0]}, {"a": [1.0, 0.0], "b": [2.0, 3.0]}, {"a": [2.0, 0.0], "b": [4.0, 3.0]}),
        ({"m": [6.0, 0.0]}, {"a": [3.0, 0.0]}, {"a": [6.0, 0.0], "b": [0.0, 0.0]}),
    ],
)
def test_merged_buses_split_their_shed_by_demand_and_keep_its_total(shed, demand, expected):
    buses = pd.Series({"a": "m", "b": "m"})

    split = split_shed(pd.DataFrame(shed, dtype=float), buses, pd.DataFrame(demand))

    pd.testing.assert_frame_equal(split, pd.DataFrame(expected), check_index_type=False)
    assert split.sum(axis=1).to_numpy() == pytest.approx(shed["m"]), "the merged total is kept"


def test_a_merged_bus_without_demand_sheds_no_load():
    buses = pd.Series({"a": "m", "b": "m"})
    with pytest.raises(ValueError, match=r"Merged buses \['m'\] shed load without demand"):
        split_shed(pd.DataFrame({"m": [1.0]}), buses, pd.DataFrame({"a": [0.0]}))


def _short_zoned_network() -> pypsa.Network:
    """Return the zoned network with every capacity fixed, too little to meet its demand."""
    n = new_zoned_network()
    for c in n.components[ASSETS]:
        c.static[c.static.columns[c.static.columns.str.endswith("_extendable")]] = False
    return n


@pytest.fixture
def short_zoned(store_revision) -> Revision:
    """Store the zoned network with every capacity fixed, too little to meet its demand."""
    return store_revision(_short_zoned_network(), "short")


def test_dispatch_over_merged_buses_writes_the_shed_of_each_bus_by_its_demand(short_zoned):
    block = RollingHorizonDispatch(
        {
            "optimize_config": {"horizon_hours": 3, "overlap_hours": 0},
            "preparation": {"load_shedding": {}},
            "aggregation": {"bus": "zone"},
        }
    )
    n = to_network(short_zoned)
    merged = block.optimize(aggregate_network(n, short_zoned, ZONES)).c.buses.dynamic[P_SHED]
    zones = SpatialMaps.from_network(n, short_zoned, ZONES).buses

    rows = series_frame(block.run(short_zoned).record, P_SHED)

    shed = rows.pivot(index="snapshot", columns="bus", values="value")
    assert merged.to_numpy().sum() > 0, "the merged buses shed load"
    pd.testing.assert_frame_equal(
        shed.T.groupby(zones).sum().T[merged.columns],
        merged,
        check_names=False,
        check_index_type=False,
        check_column_type=False,
    )
    assert "c" not in shed, "a bus without a load has no rows"
    assert shed["b"].to_numpy() == pytest.approx(2 * shed["a"].to_numpy()), "a:b demand is 1:2"


@pytest.mark.parametrize("aggregation", [{}, {"bus": "zone"}])
def test_dispatch_writes_load_shed_only_at_buses_with_a_load(short_zoned, aggregation):
    block = RollingHorizonDispatch(
        {
            "optimize_config": {"horizon_hours": 3, "overlap_hours": 0},
            "preparation": {"load_shedding": {}},
            "aggregation": aggregation,
        }
    )

    rows = series_frame(block.run(short_zoned).record, P_SHED)

    assert rows.groupby("bus").size().to_dict() == {"a": 6, "b": 6, "d": 6}


def _dispatch_at(marginal_cost: float, *, on: bool = True, **config) -> RollingHorizonDispatch:
    """Return a dispatch that sheds load at `marginal_cost` per MWh, if load shedding is `on`."""
    preparation = {"add_load_shedding": on, "load_shedding": {"marginal_cost": marginal_cost}}
    return RollingHorizonDispatch({**WINDOW, "preparation": preparation, **config})


@pytest.mark.parametrize("aggregation", [{}, {"bus": "zone"}])
def test_dispatch_writes_the_shedding_cost_at_buses_with_a_load(short_zoned, aggregation):
    window = {"optimize_config": {"horizon_hours": 3, "overlap_hours": 0}}
    written = _dispatch_at(5000.0, aggregation=aggregation, **window).run(short_zoned)
    again = write_network(to_network(written), written, results_only=True)

    for record in (written.record, again.record):
        assert record.schema.attributes[MARGINAL_COST_SHED] == MARGINAL_COST_SHED_SPEC
        rows = series_frame(record, MARGINAL_COST_SHED)
        assert rows["period"].isna().all(), "the cost holds without investment periods"
        assert dict(zip(rows["bus"], rows["value"], strict=True)) == dict.fromkeys("abd", 5000.0)


def test_a_dispatch_with_shedding_switched_off_keeps_the_stored_cost(multi_period):
    expanded = PerfectCapacityExpansion({}).run(multi_period)
    priced = run_block(_dispatch_at(5000.0), expanded, {"period": 2050})

    result = run_block(_dispatch_at(42.0, on=False), priced, {"period": 2050})

    assert set(series_frame(result.record, MARGINAL_COST_SHED)["value"]) == {5000.0}


@pytest.mark.parametrize("shared", [False, True])
def test_a_dispatch_sets_the_shedding_cost_of_its_own_periods_only(multi_period, shared):
    base = PerfectCapacityExpansion({}).run(multi_period)
    if shared:
        bus = to_network(base).loads["bus"].iloc[0]
        row = pd.DataFrame({"period": [None], "bus": [bus], "value": [5000.0]})
        added = {MARGINAL_COST_SHED: base.store.workspace.con.from_df(row)}
        base = base.store.commit(with_load_shed(base.record, added), parent=base)
    else:
        base = run_block(_dispatch_at(5000.0), base, {"period": 2040})

    result = run_block(_dispatch_at(1e5), base, {"period": 2050})

    rows = series_frame(result.record, MARGINAL_COST_SHED)
    assert not rows.duplicated(["period", "bus"]).any(), "shed load is charged once"
    kept = {2030: 5000.0, 2040: 5000.0} if shared else {2040: 5000.0}
    assert rows.groupby("period")["value"].first().to_dict() == {**kept, 2050: 1e5}
    assert MARGINAL_COST_SHED not in to_network(result).buses, "networks are built without it"


@pytest.mark.parametrize("aggregation", [{}, {"bus": "zone"}])
def test_dispatch_by_a_time_aggregation_sheds_at_most_the_demand_of_each_snapshot(
    store_revision, aggregation
):
    n = _short_zoned_network()
    n.c.loads.dynamic["p_set"] = pd.DataFrame(
        {
            "load_a": [0.0, 30.0, 60.0, 60.0, 30.0, 0.0],
            "load_b": [80.0, 0.0, 40.0, 0.0, 40.0, 80.0],
            "load_d": [60.0, 120.0, 0.0, 120.0, 0.0, 60.0],
        },
        index=n.snapshots,
    )
    n.c.storage_units.static["cyclic_state_of_charge"] = False
    rev = TimePartition({"name": "agg_3h", "n_hours": 3}).run(store_revision(n, "varying"))
    config = {**aggregation, "snapshot": "agg_3h"}
    block = RollingHorizonDispatch(
        {
            "optimize_config": {"horizon_hours": 6, "overlap_hours": 0},
            "preparation": {"load_shedding": {}},
            "aggregation": config,
        }
    )
    n_c = block.optimize(aggregate_network(to_network(rev), rev, Aggregation(**config)))

    rows = series_frame(block.run(rev).record, P_SHED)

    shed = rows.pivot(index="snapshot", columns="bus", values="value")
    demand = bus_demand(n, n.loads.index).clip(lower=0.0).set_axis(shed.index)[shed.columns]
    assert (shed <= demand + 1e-6).all().all(), "a bus sheds at most its own demand"
    clusters = snapshot_frame(rev.record).set_index("snapshot")["agg_3h"]
    energy = n_c.c.buses.dynamic[P_SHED].sum(axis=1) * n_c.snapshot_weightings.generators
    assert energy.sum() > 0, "the clusters shed load"
    expanded = shed.sum(axis=1).groupby(clusters).sum()
    assert expanded.to_numpy() == pytest.approx(energy.to_numpy()), "each cluster keeps its shed"
