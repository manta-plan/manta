# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The blocks that ship with Manta, run against a real but tiny network.

Each test builds a network small enough to solve in a moment, stores it as the root
revision of a datarecord store, and runs a block on it. A block reads one revision and
writes a new one into the same store, so what is checked is that a usable network
comes out as a descendant of the revision it read.
"""

import pytest

pypsa = pytest.importorskip("pypsa", reason="the PyPSA blocks need PyPSA installed")

import numpy as np
import pandas as pd
from datarecord import Revision
from playbook.blocks.core import SolveError
from pydantic import ValidationError

from playbook_library.myopic_capacity_expansion import MyopicCapacityExpansion
from playbook_library.overnight_capacity_expansion import OvernightCapacityExpansion
from playbook_library.perfect_capacity_expansion import PerfectCapacityExpansion
from playbook_library.pypsa_configs import PyPSAOptimizeRollingHorizonConfig
from playbook_library.pypsa_helpers import (
    nominal_attr,
    remove_unbuilt_cohorts,
    to_network,
    write_network,
)
from playbook_library.pypsa_rolling_horizon import optimize_rolling_horizon
from playbook_library.pypsa_time_aggregation import series_frame, snapshot_frame
from playbook_library.rolling_horizon_dispatch import RollingHorizonDispatch
from playbook_library.time_partition import TimePartition

pytestmark = pytest.mark.pypsa


def _run(block_cls, config: dict, base: Revision) -> Revision:
    """Run a block on `base`, inside the test's own workspace."""
    return block_cls(config).run(base)


CLUSTER = {"name": "agg_3h", "n_hours": 3}


def _snapshots(rev: Revision) -> pd.DataFrame:
    return snapshot_frame(rev.record)


def _stored(rev: Revision, name: str) -> pd.DataFrame:
    """Return an attribute of `rev`, with each row's entity."""
    frame = series_frame(rev.record, name)
    if "connection" in frame:
        frame["entity"] = frame.pop("connection").str.get("entity")
    return frame


def test_a_block_writes_a_new_revision_into_the_store_it_read(single_period):
    result = _run(TimePartition, CLUSTER, single_period)

    assert result.store is single_period.store
    assert result.ancestry() == [single_period.id, result.id]
    to_network(result)


@pytest.mark.parametrize(
    ("config", "base_name", "stretches"),
    [
        ({"n_hours": 3}, "single_period", 8),
        ({"n_hours": 24}, "single_period", 1),
        ({"n_hours": 2}, "multi_period", 6),
    ],
)
def test_clustering_names_stretches_of_time_and_keeps_every_snapshot(
    config, base_name, stretches, request
):
    rev = request.getfixturevalue(base_name)
    result = _run(TimePartition, {"name": "agg", **config}, rev)
    frame = _snapshots(result)

    assert to_network(result).snapshots.equals(to_network(rev).snapshots)
    assert frame["agg"].nunique() == stretches


def test_a_record_can_be_clustered_again_by_a_name_its_store_holds(single_period):
    first = _run(TimePartition, CLUSTER, single_period)
    again = _run(TimePartition, {"name": "agg_3h", "n_hours": 6}, single_period)

    frames = [_snapshots(r) for r in (first, again)]
    assert [f["agg_3h"].nunique() for f in frames] == [8, 4]


def test_clustering_leaves_the_network_it_read_alone(single_period):
    before = _snapshots(single_period)
    _run(TimePartition, CLUSTER, single_period)
    after = _snapshots(single_period)

    pd.testing.assert_frame_equal(after, before)


@pytest.mark.parametrize(
    ("config", "match"),
    [
        ({"name": "period", "n_hours": 3}, "cannot be named 'period'"),
        ({"name": "timestep", "n_hours": 3}, "cannot be named 'timestep'"),
        ({"name": "agg", "n_hours": 3, "segments": 2}, "Exactly one"),
        ({"name": "agg"}, "Exactly one"),
        ({"n_hours": 3}, "name"),
    ],
)
def test_a_time_aggregation_is_named_and_made_one_way(config, match):
    with pytest.raises(Exception, match=match):
        TimePartition(config)


AGGREGATED = [
    pytest.param(OvernightCapacityExpansion, {}, "single_period", [0], id="overnight"),
    pytest.param(OvernightCapacityExpansion, {}, "multi_period", [2050], id="overnight-last"),
    pytest.param(
        OvernightCapacityExpansion,
        {"period": 2030},
        "multi_period",
        [2030],
        id="overnight-2030",
    ),
    pytest.param(MyopicCapacityExpansion, {}, "multi_period", [2030, 2040, 2050], id="myopic"),
    pytest.param(PerfectCapacityExpansion, {}, "multi_period", [2030, 2040, 2050], id="perfect"),
    pytest.param(
        RollingHorizonDispatch,
        {"optimize_config": {"horizon": 4}},
        "single_period",
        [0],
        id="dispatch",
    ),
]


TWIN = "-bus2"
"""The suffix of the twin, at a second bus, of each generator of a network."""


def _twinned(n: pypsa.Network) -> pypsa.Network:
    """Add to `n` a second bus, joined to its bus by a line, with a twin of each generator."""
    n.add("Bus", "bus2")
    n.add("Line", "line", bus0="bus", bus1="bus2", x=0.1, s_nom=1000.0)
    twins = n.generators.drop(columns="bus").rename(index=lambda name: name + TWIN)
    n.add("Generator", twins.index, bus="bus2", **twins)
    return n


@pytest.mark.parametrize(
    ("aggregation", "twinned"),
    [
        ({"snapshot": "agg_3h"}, False),
        ({"snapshot": "agg_3h", "bus": "carrier", "entity": "ctype"}, True),
    ],
    ids=["time", "time-buses-assets"],
)
@pytest.mark.parametrize(("block_cls", "config", "base_name", "solved"), AGGREGATED)
def test_a_block_solving_by_an_aggregation_writes_results_at_every_snapshot(
    block_cls, config, base_name, solved, aggregation, twinned, request, store_revision
):
    """Merged by bus and asset, each generator merges with its twin, of no limit either, so
    they split their flows evenly. The flows of a line, at each of its ends, are left out."""
    base = request.getfixturevalue(base_name)
    if twinned:
        base = store_revision(_twinned(to_network(base)), "twinned")
    rev = _run(TimePartition, CLUSTER, base)

    result = _run(block_cls, {**config, "aggregation": aggregation}, rev)

    frame = _snapshots(result)
    snapshots = frame["snapshot"][frame["period"].isin(solved)]
    p = _stored(result, "p").query("entity != 'line'")
    assert to_network(result).snapshots.equals(to_network(rev).snapshots)
    assert not p.duplicated(["entity", "snapshot"]).any()
    assert set(p["snapshot"]) == set(snapshots)
    assert sorted(p.query("entity == 'load'")["snapshot"]) == sorted(snapshots)
    if twinned:
        flows = p.pivot(index="snapshot", columns="entity", values="value")
        twins = flows.columns[flows.columns.str.endswith(TWIN)]
        assert np.nanmax(flows[twins].abs().to_numpy()) > 1
        np.testing.assert_allclose(flows[twins], flows[twins.str.removesuffix(TWIN)])


@pytest.mark.parametrize(("block_cls", "config", "base_name", "_"), AGGREGATED)
def test_a_block_needs_the_time_aggregation_it_is_given(block_cls, config, base_name, _, request):
    rev = request.getfixturevalue(base_name)
    with pytest.raises(ValueError, match="no time aggregation snapshot.agg_3h"):
        _run(block_cls, {**config, "aggregation": {"snapshot": "agg_3h"}}, rev)


@pytest.mark.parametrize("name", ["p", "marginal_price"])
def test_expanding_one_period_leaves_the_others_as_solving_it_in_full_does(name, multi_period):
    rev = _run(TimePartition, CLUSTER, multi_period)
    solved = _run(PerfectCapacityExpansion, {}, rev)
    configs = [{"period": 2030}, {"period": 2030, "aggregation": {"snapshot": "agg_3h"}}]
    full, aggregated = (_run(OvernightCapacityExpansion, c, solved) for c in configs)

    frame = _snapshots(solved)
    elsewhere = frame["snapshot"][frame["period"] != 2030]
    rows = [_stored(r, name) for r in (full, aggregated)]
    rows = [r[r["snapshot"].isin(elsewhere)] for r in rows]
    keys = [c for c in ["entity", "bus", "snapshot"] if c in rows[0]]
    assert len(rows[0]) > 0
    pd.testing.assert_frame_equal(
        rows[1].sort_values(keys, ignore_index=True), rows[0].sort_values(keys, ignore_index=True)
    )


def test_myopic_expansion_by_a_time_aggregation_keeps_each_period_it_expanded(multi_period):
    rev = _run(TimePartition, CLUSTER, multi_period)
    result = _run(MyopicCapacityExpansion, {"aggregation": {"snapshot": "agg_3h"}}, rev)
    *_, first, _, last = result.ancestry()

    expanded = [_stored(result.store.revision(u), "p") for u in (first, last)]
    in_2030 = [p[p["snapshot"].isin(expanded[0]["snapshot"])] for p in expanded]
    keys = ["entity", "snapshot"]
    assert result.ancestry()[:-3] == rev.ancestry()
    pd.testing.assert_frame_equal(
        in_2030[1].sort_values(keys, ignore_index=True),
        in_2030[0].sort_values(keys, ignore_index=True),
    )


def test_overnight_expansion_decides_what_to_build(single_period):
    result = _run(OvernightCapacityExpansion, {}, single_period)
    n = to_network(result)

    # Enough generation to meet a demand of 50 at every hour.
    assert n.generators.p_nom_opt["gen"] == pytest.approx(50.0, rel=1e-3)


def test_myopic_expansion_writes_each_period_as_a_revision_of_its_own(multi_period):
    result = _run(MyopicCapacityExpansion, {}, multi_period)
    root, *revisions = result.ancestry()
    dispatch = pd.DataFrame(
        {
            2030: {"gen-2030": 200.0, "gen-2040": 0.0, "gen-2050": 0.0},
            2040: {"gen-2030": 200.0, "gen-2040": 0.0, "gen-2050": 0.0},
            2050: {"gen-2030": 200.0, "gen-2040": 0.0, "gen-2050": 200.0},
        }
    ).T

    assert root == multi_period.id
    assert revisions[-1] == result.id
    for solved, uuid in enumerate(revisions, start=1):
        p = to_network(result.store.revision(uuid)).generators_t.p
        expected = dispatch.iloc[:solved]
        totals = p.groupby(level="period").sum().loc[expected.index, expected.columns]
        assert totals.to_numpy() == pytest.approx(expected.to_numpy(), abs=1e-3)
    built = to_network(result).generators.p_nom_opt.to_dict()
    assert built == pytest.approx({"gen-2030": 50.0, "gen-2040": 0.0, "gen-2050": 50.0}, abs=1e-3)


@pytest.mark.parametrize(
    ("period", "built"),
    [
        (None, {"gen-2030": 0.0, "gen-2040": 0.0, "gen-2050": 100.0}),
        (2030, {"gen-2030": 50.0}),
    ],
)
def test_overnight_expansion_builds_one_period_from_what_exists(period, built, multi_period):
    result = _run(OvernightCapacityExpansion, {"period": period}, multi_period)
    solved = 2050 if period is None else period
    n = to_network(result, select={"period": [solved]})

    assert result.ancestry() == [multi_period.id, result.id]
    assert n.generators.p_nom_opt.to_dict() == pytest.approx(built, abs=1e-3)


def test_overnight_expansion_needs_the_period_it_is_given(multi_period):
    with pytest.raises(ValueError, match="no investment period 2045"):
        _run(OvernightCapacityExpansion, {"period": 2045}, multi_period)


def test_a_failed_solve_raises_a_solve_error(store_revision, new_single_period_network):
    n = new_single_period_network()
    n.generators.p_nom_max = 0.0
    with pytest.raises(SolveError, match="infeasible"):
        _run(OvernightCapacityExpansion, {}, store_revision(n, "infeasible"))


def _assets(period: int, lifetime: float, component: str = "Generator") -> pypsa.Network:
    n = pypsa.Network()
    n.investment_periods = [period]
    n.add("Bus", ["a", "b"])
    buses = {"bus": "a"} if component == "Generator" else {"bus0": "a", "bus1": "b", "x": 0.1}
    extendable = {nominal_attr(component) + "_extendable": True}
    n.add(
        component,
        ["built", "new"],
        **buses,
        **extendable,
        build_year=[2030, 2040],
        lifetime=lifetime,
    )
    return n


@pytest.mark.parametrize("component", ["Generator", "Transformer"])
@pytest.mark.parametrize("lifetime", [30.0, float("inf")])
def test_brownfield_fixes_what_the_previous_period_built(lifetime, component):
    attr = nominal_attr(component)
    n = _assets(2040, lifetime, component)
    previous = _assets(2030, lifetime, component)
    previous.c[component].static.loc["built", attr + "_opt"] = 40.0

    MyopicCapacityExpansion.add_brownfield(n, previous)

    static = n.c[component].static
    assert static[attr].to_dict() == {"built": 40.0, "new": 0.0}
    assert static[attr + "_extendable"].to_dict() == {"built": False, "new": True}


@pytest.mark.parametrize(("lifetime", "kept"), [(30.0, ["new"]), (float("inf"), ["built", "new"])])
def test_cohorts_built_before_the_period_are_removed(lifetime, kept):
    n = _assets(2040, lifetime)
    remove_unbuilt_cohorts(n)
    assert n.generators.index.tolist() == kept


def test_myopic_expansion_never_builds_a_cohort_before_the_first_period(
    store_revision, multi_period_network
):
    n = multi_period_network
    n.add("Generator", "gen-2020", bus="bus", p_nom_extendable=True, build_year=2020, lifetime=40)
    rev = store_revision(n, "early-cohort")

    result = _run(MyopicCapacityExpansion, {}, rev)

    dispatch = to_network(result, select={"period": [2050]}).generators_t.p.sum().to_dict()
    expected = {"gen-2020": 0.0, "gen-2030": 200.0, "gen-2040": 0.0, "gen-2050": 200.0}
    assert dispatch == pytest.approx(expected, abs=1e-3)


def test_dispatch_runs_against_the_capacities_the_expansion_before_it_chose(single_period):
    expanded = _run(OvernightCapacityExpansion, {}, single_period)

    result = _run(RollingHorizonDispatch, {"optimize_config": {"horizon": 12}}, expanded)
    n = to_network(result)

    assert n.generators.p_nom_opt["gen"] == pytest.approx(50.0, rel=1e-3)


@pytest.mark.parametrize("component", ["Generator", "Line", "Transformer"])
def test_dispatch_fixes_only_the_capacities_its_revision_decided(component):
    attr = nominal_attr(component)
    n = _assets(2030, 30.0, component)

    RollingHorizonDispatch.apply_decided_capacities(n, pd.Series({"built": 40.0}))

    static = n.c[component].static
    assert static.loc["built", attr] == 40.0
    assert static[attr + "_extendable"].to_dict() == {"built": False, "new": True}


def test_dispatch_can_run_on_its_own(single_period, store_revision):
    n = to_network(single_period)
    n.generators.loc["gen", "p_nom_extendable"] = False
    n.generators.loc["gen", "p_nom"] = 100.0
    rev = store_revision(n, "fixed")

    result = _run(
        RollingHorizonDispatch,
        {"optimize_config": {"horizon": 12}},
        rev,
    )
    assert to_network(result).generators.p_nom["gen"] == pytest.approx(100.0)


def _dispatch(rev: Revision, **config) -> Revision:
    return _run(RollingHorizonDispatch, {"optimize_config": {"horizon": 4}, **config}, rev)


def _periods(rev: Revision) -> list[int]:
    frame = _snapshots(rev)
    solved = frame["snapshot"].isin(_stored(rev, "p")["snapshot"])
    return sorted(frame["period"][solved].unique())


@pytest.mark.parametrize("periods", [[2040], [2030, 2050]])
def test_dispatch_writes_the_periods_it_is_given_and_leaves_the_others(periods, multi_period):
    solved = _run(PerfectCapacityExpansion, {}, multi_period)

    again = _dispatch(solved, periods=periods)

    frame = _snapshots(solved)
    elsewhere = frame["snapshot"][~frame["period"].isin(periods)]
    keys = ["entity", "snapshot"]
    rows = [_stored(r, "p") for r in (solved, again)]
    rows = [r[r["snapshot"].isin(elsewhere)].sort_values(keys, ignore_index=True) for r in rows]
    assert to_network(again).snapshots.equals(to_network(solved).snapshots)
    pd.testing.assert_frame_equal(rows[1], rows[0])


@pytest.mark.parametrize(
    ("periods", "match"),
    [
        ([2045], "no investment periods \\[2045\\]"),
        (None, "no results of the periods \\[2030, 2040\\]"),
    ],
)
def test_dispatch_refuses_periods_its_model_or_results_lack(periods, match, multi_period):
    expanded = _run(OvernightCapacityExpansion, {}, multi_period)
    with pytest.raises(ValueError, match=match):
        _dispatch(expanded, periods=periods)


def test_dispatch_refuses_periods_of_a_model_without_them(single_period):
    with pytest.raises(ValueError, match="no investment periods to dispatch"):
        _dispatch(single_period, periods=[2030])


@pytest.mark.parametrize("period", [2030, 2050])
def test_dispatch_runs_the_period_overnight_expansion_built_for(period, multi_period):
    expanded = _run(OvernightCapacityExpansion, {"period": period}, multi_period)

    result = _dispatch(expanded, periods=[period])

    n = to_network(result, select={"period": [period]})
    assert _periods(result) == [period]
    assert n.generators_t.p.sum(axis=1).to_numpy() == pytest.approx(n.loads_t.p.sum(axis=1))


@pytest.mark.parametrize(
    "block_cls",
    [OvernightCapacityExpansion, MyopicCapacityExpansion, PerfectCapacityExpansion],
)
def test_dispatch_of_the_last_period_keeps_the_capacities_each_expansion_mode_optimised(
    block_cls, multi_period
):
    expanded = _run(block_cls, {}, multi_period)

    result = _dispatch(expanded, periods=[2050])

    before, after = (to_network(r, select={"period": [2050]}) for r in (expanded, result))
    assert after.generators.p_nom_opt.to_dict() == pytest.approx(
        before.generators.p_nom_opt.to_dict()
    )
    assert after.generators_t.p.sum(axis=1).to_numpy() == pytest.approx(after.loads_t.p.sum(axis=1))


@pytest.mark.parametrize(("horizon", "left_out"), [(2, True), (4, False)])
def test_dispatch_of_one_period_leaves_out_a_limit_over_time_only_over_several_windows(
    store_revision, multi_period_network, caplog, horizon, left_out
):
    n = multi_period_network
    n.add("Carrier", "gas", co2_emissions=1.0)
    n.generators["carrier"] = "gas"
    for period in (2030, 2050):
        n.add(
            "GlobalConstraint",
            f"CO2Limit-{period}",
            carrier_attribute="co2_emissions",
            sense="<=",
            constant=1e6,
            investment_period=period,
        )
    expanded = _run(OvernightCapacityExpansion, {"period": 2050}, store_revision(n, "co2"))

    result = _run(
        RollingHorizonDispatch,
        {"optimize_config": {"horizon": horizon}, "periods": [2050]},
        expanded,
    )

    assert _periods(result) == [2050]
    assert ("global constraints ['CO2Limit-2050']" in caplog.text) == left_out


def test_dispatch_of_one_period_keeps_the_cohorts_myopic_expansion_built(
    store_revision, multi_period_network
):
    n = multi_period_network
    n.add("Generator", "gen-2020", bus="bus", p_nom_extendable=True, build_year=2020, lifetime=40)
    rev = store_revision(n, "early-cohort")
    expanded = _run(MyopicCapacityExpansion, {}, rev)

    result = _dispatch(expanded, periods=[2050])

    frame = _snapshots(result)
    in_2050 = frame["snapshot"][frame["period"] == 2050]
    p = _stored(result, "p")
    dispatch = p[p["snapshot"].isin(in_2050)].groupby("entity")["value"].sum().to_dict()
    expected = {"gen-2030": 200.0, "gen-2040": 0.0, "gen-2050": 200.0, "load": 400.0}
    assert dispatch == pytest.approx(expected, abs=1e-3)


def test_dispatch_refuses_an_asset_its_revision_decided_no_capacity_of(single_period):
    expanded = _run(OvernightCapacityExpansion, {}, single_period)
    n = to_network(expanded)
    n.add("Generator", "unplanned", bus="bus", p_nom_extendable=True)
    with pytest.raises(ValueError, match="decided no capacity of {'Generator': \\['unplanned'\\]}"):
        _dispatch(write_network(n, expanded))


TECHNOLOGY_GROUPS = {"entity": "technology_group", "ungrouped": "drop"}


@pytest.mark.parametrize(
    ("base_name", "config", "shed"),
    [
        ("single_period", {}, 720.0),
        ("single_period", {"aggregation": {"snapshot": "agg_3h"}}, 720.0),
        ("single_period", {"aggregation": TECHNOLOGY_GROUPS}, 720.0),
        ("multi_period", {"periods": [2050]}, 320.0),
    ],
)
def test_load_shedding_meets_the_demand_fixed_capacities_cannot(
    base_name, config, shed, store_revision, request
):
    n = to_network(request.getfixturevalue(base_name))
    n.generators["p_nom_extendable"] = False
    n.generators.loc[n.generators.index[0], "p_nom"] = 20.0
    n.generators["technology_group"] = "supply"
    n.loads["technology_group"] = "demand"
    rev = _run(TimePartition, CLUSTER, store_revision(n, "short"))
    with pytest.raises(SolveError, match="could not solve a window"):
        _dispatch(rev, **config)

    result = _dispatch(rev, load_shedding={}, **config)

    p = _stored(result, "p").query("entity == 'bus load shedding'")
    assert p["value"].sum() * 1e-3 == pytest.approx(shed)


def _with_storage(rev: Revision, store_revision, component: str, **storage) -> Revision:
    """Add `storage` of a `component` to the network of `rev`, and cluster it by `agg_3h`."""
    n = to_network(rev)
    n.add(component, "storage", bus="bus", **storage)
    return _run(TimePartition, CLUSTER, store_revision(n, "storage"))


def test_dispatch_by_a_time_aggregation_starts_its_storage_at_its_initial_state(
    single_period, store_revision
):
    rev = _with_storage(single_period, store_revision, "Store", e_nom=100.0, e_initial=60.0)
    config = {"optimize_config": {"horizon": 4}, "aggregation": {"snapshot": "agg_3h"}}

    result = _run(RollingHorizonDispatch, config, rev)

    first = _snapshots(rev)["snapshot"].min()
    e, p = (_stored(result, name).query("entity == 'storage'") for name in ("e", "p"))
    merged = e.merge(p, on="snapshot", suffixes=("", "_p"))
    frame = merged[merged["snapshot"] == first]
    assert (frame["value"] + frame["value_p"]).item() == pytest.approx(60.0)
    assert frame["value"].item() < 60.0


def test_dispatch_by_a_time_aggregation_not_over_investment_periods_carries_storage_across_them(
    multi_period, store_revision
):
    storage = {"e_nom": 100.0, "e_initial": 60.0, "e_initial_per_period": True}
    rev = _with_storage(multi_period, store_revision, "Store", **storage)
    config = {"optimize_config": {"horizon": 2}, "aggregation": {"snapshot": "agg_3h"}}

    result = _run(RollingHorizonDispatch, config, rev)

    frame = _snapshots(rev)
    e, p = (_stored(result, name).query("entity == 'storage'") for name in ("e", "p"))
    states = frame.merge(e, on="snapshot").merge(p, on="snapshot", suffixes=("", "_p"))
    opening = states[states["period"] == 2040].iloc[0]
    ending = states[states["period"] == 2030].iloc[-1]
    assert opening["value"] + opening["value_p"] == pytest.approx(ending["value"], abs=1e-6)


@pytest.mark.parametrize(
    ("component", "storage"),
    [
        ("Store", {"e_nom": 100.0, "e_cyclic": True}),
        ("StorageUnit", {"p_nom": 50.0, "cyclic_state_of_charge": True}),
    ],
)
def test_dispatch_by_a_time_aggregation_refuses_storage_each_window_cycles(
    component, storage, single_period, store_revision
):
    rev = _with_storage(single_period, store_revision, component, **storage)
    config = {"optimize_config": {"horizon": 4}, "aggregation": {"snapshot": "agg_3h"}}
    with pytest.raises(NotImplementedError, match="each window restarts"):
        _run(RollingHorizonDispatch, config, rev)


def _rolling_network(periods: list[int] | None, **store) -> pypsa.Network:
    """Build a bus with wind, gas dearer by the hour, a peaker, a battery and a hydrogen store.

    Every way to move energy in time costs differently, so each window has one optimum.
    """
    n = pypsa.Network()
    hours = pd.date_range("2030-01-01", periods=30 if periods is None else 12, freq="h")
    if periods is None:
        n.set_snapshots(hours)
    else:
        n.set_snapshots(pd.MultiIndex.from_product([periods, hours], names=["period", "timestep"]))
        n.investment_periods = periods
    t = np.arange(len(n.snapshots))
    for weighting in n.snapshot_weightings.columns:
        n.snapshot_weightings[weighting] = np.where(t % 3 == 0, 2.0, 1.0)
    n.add("Bus", ["bus", "h2"])
    n.add("Load", "load", bus="bus", p_set=pd.Series(60 + 30 * np.cos(t / 3), n.snapshots))
    wind = pd.Series((np.sin(t / 2) + 1) / 2, n.snapshots)
    n.add("Generator", "wind", bus="bus", p_nom=60.0, p_max_pu=wind)
    gas_cost = pd.Series(50 + 0.1 * t, n.snapshots)
    n.add(
        "Generator",
        "gas",
        bus="bus",
        p_nom=70.0,
        marginal_cost=gas_cost,
        ramp_limit_up=0.3,
        ramp_limit_down=0.3,
    )
    n.add("Generator", "peak", bus="bus", p_nom=200.0, marginal_cost=200.0)
    n.add(
        "StorageUnit",
        "battery",
        bus="bus",
        p_nom=20.0,
        max_hours=3,
        efficiency_store=0.9,
        efficiency_dispatch=0.9,
        standing_loss=0.01,
        state_of_charge_initial=10.0,
        marginal_cost=0.1,
    )
    electrolysis = pd.Series(0.7 - 0.002 * t, n.snapshots)
    n.add("Link", "electrolysis", bus0="bus", bus1="h2", p_nom=20.0, efficiency=electrolysis)
    n.add("Link", "fuel cell", bus0="h2", bus1="bus", p_nom=15.0, efficiency=0.5, marginal_cost=1.0)
    n.add("Store", "h2 store", bus="h2", e_nom=100.0, standing_loss=0.005, **store)
    return n


ROLLING_CASES = {
    "one period": (None, False, {"e_initial": 20.0}),
    "cyclic store": (None, False, {"e_cyclic": True}),
    "periods solved apart": ([2030, 2040, 2050], False, {"e_initial": 20.0}),
    "periods solved together": ([2030, 2040, 2050], True, {"e_initial": 20.0}),
}


@pytest.mark.parametrize(("horizon", "overlap"), [(8, 2), (6, 0)])
@pytest.mark.parametrize("case", ROLLING_CASES)
def test_rolling_horizon_matches_pypsa(case, horizon, overlap):
    periods, together, store = ROLLING_CASES[case]
    config = PyPSAOptimizeRollingHorizonConfig(
        horizon=horizon,
        overlap=overlap,
        multi_investment_periods=together,
        solver_options={"solver": "simplex"},
    )
    expected = _rolling_network(periods, **store)
    expected.optimize.optimize_with_rolling_horizon(**config.model_dump())

    solved = optimize_rolling_horizon(_rolling_network(periods, **store), config)

    assert solved.objective == pytest.approx(expected.objective, rel=1e-7)
    for c in ("Generator", "Link", "StorageUnit", "Store"):
        attr = "p0" if c == "Link" else "p"
        pd.testing.assert_frame_equal(
            solved.components[c].dynamic[attr], expected.components[c].dynamic[attr], atol=1e-5
        )


@pytest.mark.parametrize(
    ("component", "name", "attr", "value"),
    [("Generator", "gas", "committable", True), ("Link", "electrolysis", "delay", 1)],
)
def test_rolling_horizon_refuses_assets_whose_state_reaches_back_further(
    component, name, attr, value
):
    n = _rolling_network(None, e_initial=20.0)
    n.components[component].static.loc[name, attr] = value
    with pytest.raises(
        NotImplementedError,
        match=f"committable or delayed assets {{'{component}': \\['{name}'\\]}}",
    ):
        optimize_rolling_horizon(n, PyPSAOptimizeRollingHorizonConfig(horizon=8))


def test_rolling_horizon_refuses_frozen_constraints():
    config = PyPSAOptimizeRollingHorizonConfig(horizon=8, model_kwargs={"freeze_constraints": True})
    with pytest.raises(NotImplementedError, match="frozen constraints"):
        optimize_rolling_horizon(_rolling_network(None, e_initial=20.0), config)


def test_a_rolling_horizon_must_move_forward():
    with pytest.raises(Exception, match="overlap"):
        RollingHorizonDispatch({"optimize_config": {"horizon": 4, "overlap": 4}})


@pytest.mark.parametrize(
    ("setting", "value"),
    [
        ("optimize_config.solver_options.primal_feasibility_tolerance", 1e-12),
        ("optimize_config.solver_options.dual_feasibility_tolerance", 1e-12),
        ("optimize_config.solver_options.random_seed", -1),
        ("optimize_config.solver_options.random_seed", 2**31),
        ("optimize_config.transmission_losses.atol", 0.0),
        ("optimize_config.transmission_losses.rtol", -0.1),
        ("optimize_config.transmission_losses.max_segments", 0),
        ("optimize_config.transmission_losses.segments", 0),
        ("optimize_config.committable_big_m", 0.0),
        ("optimize_config.horizon", 0),
        ("optimize_config.overlap", -1),
        ("load_shedding.marginal_cost", -1.0),
        ("load_shedding.p_nom", -1.0),
        ("load_shedding.sign", 0.0),
    ],
)
def test_a_setting_the_solve_would_refuse_is_refused_as_config(setting, value):
    config = value
    for key in reversed(setting.split(".")):
        config = {key: config}
    with pytest.raises(ValidationError, match=setting):
        RollingHorizonDispatch(config)


@pytest.mark.parametrize(
    "block_cls",
    [
        OvernightCapacityExpansion,
        MyopicCapacityExpansion,
        PerfectCapacityExpansion,
        RollingHorizonDispatch,
    ],
)
def test_a_time_aggregation_is_not_combined_with_chosen_snapshots(block_cls):
    config = {"aggregation": {"snapshot": "agg"}, "optimize_config": {"snapshots": [0]}}
    with pytest.raises(Exception, match="snapshots"):
        block_cls(config)


def test_dispatch_refuses_an_empty_list_of_periods():
    with pytest.raises(Exception, match="periods"):
        RollingHorizonDispatch({"periods": []})
