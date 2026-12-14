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
from datarecord import Revision, WorkingRecord
from linopy.persistent import ModelDiff
from playbook.blocks import Selection
from playbook.blocks.core import BlockDefinitionError, DataRecordError, SolveError
from playbook.blocks.run import narrowed, run_block
from pydantic import ValidationError

from playbook_library.myopic_capacity_expansion import MyopicCapacityExpansion
from playbook_library.overnight_capacity_expansion import OvernightCapacityExpansion
from playbook_library.perfect_capacity_expansion import PerfectCapacityExpansion
from playbook_library.pypsa_configs import (
    PyPSAOptimizeBlockConfig,
    PyPSAOptimizeRollingHorizonConfig,
)
from playbook_library.pypsa_helpers import (
    BUILT_COMPONENTS,
    PyPSABlock,
    apply_decided_capacities,
    fit_capacities,
    nominal_attr,
    prepare_network,
    remove_unbuilt_cohorts,
    to_network,
    write_network,
)
from playbook_library.pypsa_rolling_horizon import CARRIED_OVER, follow, optimize_rolling_horizon
from playbook_library.pypsa_spatial_aggregation import ENTITY_COMPONENTS
from playbook_library.pypsa_time_aggregation import series_frame, snapshot_frame
from playbook_library.rolling_horizon_dispatch import RollingHorizonDispatch
from playbook_library.tests.networks import ZONES_AND_CARRIERS, new_zoned_network, set_status
from playbook_library.time_partition import TimePartition
from playbook_library.water_value_calculation import WaterValueCalculation

pytestmark = pytest.mark.pypsa


def _run(block_cls, config: dict, base: Revision, selection: Selection | None = None) -> Revision:
    """Run a block on `base`, narrowed to `selection`, inside the test's own workspace."""
    return run_block(block_cls(config), base, selection or {})


def _in(period: int) -> Selection:
    """The selection of a step that selects `period`."""
    return {"period": str(period)}


CLUSTER = {"name": "agg_3h", "n_hours": 3}
WINDOW_12H = {"optimize_config": {"horizon_hours": 12, "overlap_hours": 0}}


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


def test_clustering_refuses_a_selected_period(multi_period):
    with pytest.raises(DataRecordError, match="run it on a step without a select"):
        _run(TimePartition, CLUSTER, multi_period, _in(2030))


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


DISPATCH = {"optimize_config": {"horizon_hours": 4, "overlap_hours": 0}}
AGGREGATED = [
    pytest.param(OvernightCapacityExpansion, {}, "single_period", {}, [0], id="overnight"),
    pytest.param(
        OvernightCapacityExpansion, {}, "multi_period", _in(2050), [2050], id="overnight-2050"
    ),
    pytest.param(
        OvernightCapacityExpansion, {}, "multi_period", _in(2030), [2030], id="overnight-2030"
    ),
    pytest.param(MyopicCapacityExpansion, {}, "multi_period", {}, [2030, 2040, 2050], id="myopic"),
    pytest.param(
        PerfectCapacityExpansion, {}, "multi_period", {}, [2030, 2040, 2050], id="perfect"
    ),
    pytest.param(RollingHorizonDispatch, DISPATCH, "fixed_single_period", {}, [0], id="dispatch"),
    pytest.param(
        RollingHorizonDispatch,
        DISPATCH,
        "fixed_multi_period",
        _in(2040),
        [2040],
        id="dispatch-2040",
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
@pytest.mark.parametrize(("block_cls", "config", "base_name", "selection", "solved"), AGGREGATED)
def test_a_block_solving_by_an_aggregation_writes_results_at_every_snapshot(
    block_cls, config, base_name, selection, solved, aggregation, twinned, request, store_revision
):
    """Merged by bus and asset, each generator merges with its twin, of no limit either, so
    they split their flows evenly. The flows of a line, at each of its ends, are left out."""
    base = request.getfixturevalue(base_name)
    if twinned:
        base = store_revision(_twinned(to_network(base)), "twinned")
    rev = _run(TimePartition, CLUSTER, base)

    result = _run(block_cls, {**config, "aggregation": aggregation}, rev, selection)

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


@pytest.mark.parametrize(("block_cls", "config", "base_name", "selection", "_"), AGGREGATED)
def test_a_block_needs_the_time_aggregation_it_is_given(
    block_cls, config, base_name, selection, _, request
):
    rev = request.getfixturevalue(base_name)
    with pytest.raises(ValueError, match="no time aggregation snapshot.agg_3h"):
        _run(block_cls, {**config, "aggregation": {"snapshot": "agg_3h"}}, rev, selection)


@pytest.mark.parametrize("name", ["p", "marginal_price"])
def test_expanding_one_period_leaves_the_others_as_solving_it_in_full_does(name, multi_period):
    rev = _run(TimePartition, CLUSTER, multi_period)
    solved = _run(PerfectCapacityExpansion, {}, rev)
    configs = [{}, {"aggregation": {"snapshot": "agg_3h"}}]
    full, aggregated = (_run(OvernightCapacityExpansion, c, solved, _in(2030)) for c in configs)

    frame = _snapshots(solved)
    elsewhere = frame["snapshot"][frame["period"] != 2030]
    rows = [_stored(r, name) for r in (full, aggregated)]
    rows = [r[r["snapshot"].isin(elsewhere)] for r in rows]
    keys = [c for c in ["entity", "bus", "snapshot"] if c in rows[0]]
    assert len(rows[0]) > 0
    pd.testing.assert_frame_equal(
        rows[1].sort_values(keys, ignore_index=True), rows[0].sort_values(keys, ignore_index=True)
    )


@pytest.mark.parametrize(
    "aggregation",
    [{"bus": "carrier", "entity": "ctype"}, {"snapshot": "agg_3h"}],
    ids=["buses-assets", "time"],
)
def test_myopic_expansion_by_an_aggregation_writes_every_bus_and_snapshot_as_one_revision(
    aggregation, multi_period, store_revision
):
    base = store_revision(_twinned(to_network(multi_period)), "twinned")
    rev = _run(TimePartition, CLUSTER, base)

    result = _run(MyopicCapacityExpansion, {"aggregation": aggregation}, rev)

    prices = _stored(result, "marginal_price")
    built = to_network(result).generators.p_nom_opt
    totals = built.groupby(built.index.str.removesuffix(TWIN)).sum().to_dict()
    assert result.ancestry() == [*rev.ancestry(), result.id]
    assert set(prices["bus"]) == {"bus", "bus2"}
    assert set(prices["snapshot"]) == set(_snapshots(rev)["snapshot"])
    assert totals == pytest.approx({"gen-2030": 50.0, "gen-2040": 0.0, "gen-2050": 50.0}, abs=1e-3)


def test_overnight_expansion_decides_what_to_build(single_period):
    result = _run(OvernightCapacityExpansion, {}, single_period)
    n = to_network(result)

    # Enough generation to meet a demand of 50 at every hour.
    assert n.generators.p_nom_opt["gen"] == pytest.approx(50.0, rel=1e-3)


def test_myopic_expansion_writes_every_period_as_one_revision(multi_period):
    result = _run(MyopicCapacityExpansion, {}, multi_period)
    dispatch = pd.DataFrame(
        {
            2030: {"gen-2030": 200.0, "gen-2040": 0.0, "gen-2050": 0.0},
            2040: {"gen-2030": 200.0, "gen-2040": 0.0, "gen-2050": 0.0},
            2050: {"gen-2030": 200.0, "gen-2040": 0.0, "gen-2050": 200.0},
        }
    ).T

    n = to_network(result)
    totals = n.generators_t.p.groupby(level="period").sum()[dispatch.columns]
    assert result.ancestry() == [multi_period.id, result.id]
    assert totals.to_numpy() == pytest.approx(dispatch.to_numpy(), abs=1e-3)
    built = to_network(result).generators.p_nom_opt.to_dict()
    assert built == pytest.approx({"gen-2030": 50.0, "gen-2040": 0.0, "gen-2050": 50.0}, abs=1e-3)


def test_myopic_expansion_by_a_time_aggregation_starts_storage_each_period_at_its_initial_state(
    multi_period, store_revision
):
    rev = _with_storage(multi_period, store_revision, "Store", e_nom=100.0, e_initial=60.0)

    result = _run(MyopicCapacityExpansion, {"aggregation": {"snapshot": "agg_3h"}}, rev)

    e, p = (_stored(result, name).query("entity == 'storage'") for name in ("e", "p"))
    states = _snapshots(rev).merge(e, on="snapshot").merge(p, on="snapshot", suffixes=("", "_p"))
    opening = states.sort_values("snapshot").groupby("period").first()
    assert (opening["value"] + opening["value_p"]).to_list() == pytest.approx([60.0] * 3)
    assert (opening["value"] < 60.0).all()


@pytest.mark.parametrize(
    ("period", "built"),
    [
        (2050, {"gen-2030": 0.0, "gen-2040": 0.0, "gen-2050": 100.0}),
        (2030, {"gen-2030": 50.0}),
    ],
)
def test_overnight_expansion_builds_the_selected_period_from_what_exists(
    period, built, multi_period
):
    result = _run(OvernightCapacityExpansion, {}, multi_period, _in(period))
    n = to_network(result, periods=[period])

    assert result.ancestry() == [multi_period.id, result.id]
    assert _periods(result) == [period]
    assert n.generators.p_nom_opt.to_dict() == pytest.approx(built, abs=1e-3)


def test_perfect_expansion_solves_as_pypsa_solves_every_period_at_once(
    multi_period_network, store_revision
):
    """Solar gets cheaper each period, and the periods are discounted as PyPSA-Eur does."""
    n = multi_period_network
    years = pd.Series(10.0, n.investment_periods)
    discount = (1 / 1.07) ** (years.index - years.index[0])
    n.investment_period_weightings = pd.DataFrame({"years": years, "objective": 10.0 * discount})
    sun = np.tile([0.0, 0.6, 1.0, 0.3], len(n.investment_periods))
    for period, capital_cost in zip(n.investment_periods, [60.0, 30.0, 15.0], strict=True):
        n.add(
            "Generator",
            f"solar-{period}",
            bus="bus",
            p_nom_extendable=True,
            build_year=period,
            lifetime=20,
            capital_cost=capital_cost,
            p_max_pu=pd.Series(sun, n.snapshots),
            asset_status="candidate",
        )
    rev = store_revision(n, "solar")
    objectives = []

    class Recorded(PerfectCapacityExpansion):
        def optimize(self, n: pypsa.Network) -> pypsa.Network:
            solved = super().optimize(n)
            objectives.append(solved.objective)
            return solved

    result = to_network(Recorded({}).run(rev))
    n.optimize(multi_investment_periods=True)

    assert objectives == pytest.approx([n.objective], rel=1e-6)
    built = result.generators.p_nom_opt
    assert built.to_dict() == pytest.approx(n.generators.p_nom_opt[built.index].to_dict(), abs=1e-3)
    assert built.filter(like="solar").sum() > 0


def test_overnight_expansion_refuses_a_model_with_investment_periods(multi_period):
    with pytest.raises(DataRecordError, match="select one member of each on its step"):
        _run(OvernightCapacityExpansion, {}, multi_period)


@pytest.mark.parametrize(
    ("selection", "match"),
    [(_in(2045), "names a label the axis lacks"), ({"weather_year": "2010"}, "no dimension")],
)
def test_a_selection_the_revision_lacks_is_refused(selection, match, multi_period):
    with pytest.raises(DataRecordError, match=match):
        _run(OvernightCapacityExpansion, {}, multi_period, selection)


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


@pytest.mark.parametrize("component", ["Generator", "Line", "Transformer"])
@pytest.mark.parametrize("nominal", [0.0, 7.0])
def test_myopic_expansion_keeps_the_capacity_of_an_asset_no_period_solves(
    nominal, component, store_revision, multi_period_network
):
    attr = nominal_attr(component)
    n = multi_period_network
    n.add("Bus", "bus2")
    buses = (
        {"bus": "bus"} if component == "Generator" else {"bus0": "bus", "bus1": "bus2", "x": 0.1}
    )
    cohort = {attr: nominal, attr + "_extendable": True, "build_year": 2020, "lifetime": 40}
    n.add(component, "unsolved", **buses, **cohort)
    rev = store_revision(n, "unsolved")

    result = _run(MyopicCapacityExpansion, {}, rev)

    assert to_network(result).c[component].static.at["unsolved", attr + "_opt"] == nominal


def test_myopic_expansion_refuses_a_network_without_investment_periods(single_period):
    with pytest.raises(ValueError, match="needs investment periods"):
        _run(MyopicCapacityExpansion, {}, single_period)


def test_myopic_expansion_drops_a_land_use_limit_a_period_leaves_unbound(
    store_revision, multi_period_network
):
    n = _twinned(multi_period_network)
    n.add("Carrier", "solar")
    n.generators.loc[["gen-2030", "gen-2040-bus2"], "carrier"] = "solar"
    limit = {"carrier_attribute": "solar", "sense": "<=", "bus": "bus2", "constant": 10.0}
    n.add("GlobalConstraint", "land_use solar bus2", type="tech_capacity_expansion_limit", **limit)
    rev = store_revision(n, "land-use")

    result = _run(MyopicCapacityExpansion, {}, rev)

    assert to_network(result).generators.at["gen-2040-bus2", "p_nom_opt"] <= 10.0


def test_myopic_expansion_by_a_time_aggregation_leaves_storage_no_period_solves_empty(
    multi_period, store_revision
):
    n = to_network(multi_period)
    n.add("Store", "solved", bus="bus", e_nom=100.0)
    rev = _with_storage(
        store_revision(n, "solved"),
        store_revision,
        "Store",
        e_nom_extendable=True,
        e_initial=60.0,
        build_year=2020,
        lifetime=40,
    )

    result = _run(MyopicCapacityExpansion, {"aggregation": {"snapshot": "agg_3h"}}, rev)

    assert set(_stored(result, "e")["entity"]) == {"solved"}
    assert (to_network(result).stores_t.e["storage"] == 0.0).all()


@pytest.mark.parametrize("component", ["Generator", "Line", "Transformer"])
@pytest.mark.parametrize("lifetime", [30.0, float("inf")])
def test_brownfield_fixes_what_the_previous_period_built(lifetime, component):
    attr = nominal_attr(component)
    n = _assets(2040, lifetime, component)
    n.c[component].static[attr + "_min"] = 40.0 + 1e-7
    previous = _assets(2030, lifetime, component)
    previous.c[component].static.loc["built", attr + "_opt"] = 40.0

    MyopicCapacityExpansion.add_brownfield(n, previous)

    static = n.c[component].static
    assert static[attr].to_dict() == {"built": 40.0, "new": 0.0}
    assert static[attr + "_min"].to_dict() == {"built": 40.0, "new": 40.0 + 1e-7}
    assert static.loc["built", attr + "_max"] == 40.0, "maximum pinned to what was built"
    assert static[attr + "_extendable"].to_dict() == {"built": False, "new": True}


@pytest.mark.parametrize(("lifetime", "kept"), [(30.0, ["new"]), (float("inf"), ["built", "new"])])
def test_cohorts_built_before_the_period_are_removed(lifetime, kept):
    n = _assets(2040, lifetime)
    remove_unbuilt_cohorts(n, 2040)
    assert n.generators.index.tolist() == kept
    assert n.generators.p_nom_extendable.all(), "what stays can still be built"


@pytest.fixture
def cohorts(store_revision) -> Revision:
    """Extendable generators of 30 years and an extendable line, narrowed to 2040.

    Earlier revisions decided 40 of `built`, 0 of `zero`, 10 of `current` and 5 of
    `line`, and none of `unbuilt`.
    """
    n = pypsa.Network()
    periods = [2030, 2040, 2050]
    n.set_snapshots(
        pd.MultiIndex.from_product(
            [periods, pd.date_range("2030-01-01", periods=1, freq="h")],
            names=["period", "timestep"],
        )
    )
    n.investment_periods = periods
    n.add("Bus", ["a", "b"])
    names = ["built", "zero", "unbuilt", "current", "later"]
    build_years = [2030, 2030, 2030, 2040, 2050]
    n.add("Generator", names, bus="a", p_nom_extendable=True, build_year=build_years, lifetime=30)
    n.add("Line", "line", bus0="a", bus1="b", x=0.1, s_nom_extendable=True, build_year=2030)
    n.generators.loc[["built", "current"], "p_nom_opt"] = [40.0, 10.0]
    n.lines.loc["line", "s_nom_opt"] = 5.0
    rev = store_revision(n, "cohorts")
    decided = WorkingRecord(rev.record)
    decided.set("p_nom_opt", 0.0, entity="zero")
    return narrowed(rev.store.commit(decided), {"period": "2040"})


@pytest.mark.parametrize(
    ("block_cls", "generators", "line"),
    [
        (OvernightCapacityExpansion, {"current": (0.0, True)}, (0.0, True)),
        (
            RollingHorizonDispatch,
            {"built": (40.0, False), "zero": (0.0, False), "current": (10.0, False)},
            (5.0, False),
        ),
    ],
)
def test_a_period_starts_from_the_capacities_its_block_takes(block_cls, generators, line, cohorts):
    n = to_network(cohorts)

    fit_capacities(block_cls({}), n, cohorts)

    fitted = n.generators[["p_nom", "p_nom_extendable"]].itertuples(name=None)
    assert {name: (p_nom, extendable) for name, p_nom, extendable in fitted} == generators
    assert tuple(n.lines.loc["line", ["s_nom", "s_nom_extendable"]]) == line


@pytest.mark.parametrize(
    ("block_cls", "selection", "kept"),
    [
        pytest.param(PerfectCapacityExpansion, {}, ["built", "new"], id="perfect-one-period"),
        pytest.param(OvernightCapacityExpansion, _in(2040), ["new"], id="overnight-selected"),
    ],
)
def test_only_a_selected_period_loses_its_unbuilt_cohorts(
    block_cls, selection, kept, store_revision
):
    n = _assets(2040, 30.0)
    n.set_snapshots(pd.MultiIndex.from_product([[2040], pd.date_range("2040-01-01", periods=1)]))
    rev = store_revision(n, "one-period")
    base = narrowed(rev, selection) if selection else rev
    n = to_network(base)

    fit_capacities(block_cls({}), n, base)

    assert n.generators.index.tolist() == kept


def test_a_block_declaring_no_capacities_is_refused():
    with pytest.raises(BlockDefinitionError, match="_Undeclared .* declares no `CAPACITIES`"):

        class _Undeclared(PyPSABlock[PyPSAOptimizeBlockConfig]):
            ENV = "pypsa"
            CONFIG = PyPSAOptimizeBlockConfig

            def run(self, base: Revision) -> Revision:
                return base


def test_myopic_expansion_never_builds_a_cohort_before_the_first_period(
    store_revision, multi_period_network
):
    n = multi_period_network
    n.add("Generator", "gen-2020", bus="bus", p_nom_extendable=True, build_year=2020, lifetime=40)
    rev = store_revision(n, "early-cohort")

    result = _run(MyopicCapacityExpansion, {}, rev)

    dispatch = to_network(result, periods=[2050]).generators_t.p.sum().to_dict()
    expected = {"gen-2020": 0.0, "gen-2030": 200.0, "gen-2040": 0.0, "gen-2050": 200.0}
    assert dispatch == pytest.approx(expected, abs=1e-3)


def test_dispatch_runs_against_the_capacities_the_expansion_before_it_chose(single_period):
    expanded = _run(OvernightCapacityExpansion, {}, single_period)

    result = _run(RollingHorizonDispatch, WINDOW_12H, expanded)
    n = to_network(result)

    assert n.generators.p_nom_opt["gen"] == pytest.approx(50.0, rel=1e-3)


@pytest.mark.parametrize("component", ["Generator", "Line", "Transformer"])
def test_dispatch_fixes_only_the_capacities_its_revision_decided(component):
    attr = nominal_attr(component)
    n = _assets(2030, 30.0, component)

    apply_decided_capacities(n, pd.Series({"built": 40.0}))

    static = n.c[component].static
    bounds = [attr, attr + "_min", attr + "_max"]
    assert static.loc["built", bounds].tolist() == [40.0] * 3, "bounds pinned to the decision"
    assert static[attr + "_extendable"].to_dict() == {"built": False, "new": True}


def _fixed(base: Revision, store_revision, committable: bool = False) -> Revision:
    """Store the network of `base` with every generator fixed at 100, so it dispatches alone."""
    n = to_network(base)
    n.generators["p_nom_extendable"] = False
    n.generators["p_nom"] = 100.0
    n.generators["committable"] = committable
    return store_revision(n, "fixed")


@pytest.fixture
def fixed_single_period(single_period, store_revision) -> Revision:
    return _fixed(single_period, store_revision)


@pytest.fixture
def fixed_multi_period(multi_period, store_revision) -> Revision:
    return _fixed(multi_period, store_revision)


@pytest.fixture
def committable_single_period(single_period, store_revision) -> Revision:
    return _fixed(single_period, store_revision, committable=True)


@pytest.mark.parametrize(
    "base_name", ["fixed_single_period", "fixed_multi_period", "committable_single_period"]
)
def test_dispatch_runs_on_its_own_on_fixed_capacities(base_name, request):
    result = _dispatch(request.getfixturevalue(base_name))
    assert to_network(result).generators.p_nom.eq(100.0).all()


@pytest.mark.parametrize("base_name", ["single_period", "multi_period"])
def test_dispatch_refuses_an_extendable_asset_no_revision_decided(base_name, request):
    with pytest.raises(ValueError, match="decided no capacity of {'Generator'"):
        _dispatch(request.getfixturevalue(base_name))


def _dispatch(rev: Revision, selection: Selection | None = None, **config) -> Revision:
    config = {"optimize_config": {"horizon_hours": 4, "overlap_hours": 0}, **config}
    return _run(RollingHorizonDispatch, config, rev, selection)


def _periods(rev: Revision) -> list[int]:
    frame = _snapshots(rev)
    solved = frame["snapshot"].isin(_stored(rev, "p")["snapshot"])
    return sorted(frame["period"][solved].unique())


@pytest.mark.parametrize(
    ("selection", "dispatched"),
    [({}, [2030, 2040, 2050]), (_in(2040), [2040]), (_in(2030), [2030])],
)
def test_dispatch_writes_the_periods_it_is_given_and_leaves_the_others(
    selection, dispatched, multi_period
):
    solved = _run(PerfectCapacityExpansion, {}, multi_period)

    again = _dispatch(solved, selection)

    frame = _snapshots(solved)
    elsewhere = frame["snapshot"][~frame["period"].isin(dispatched)]
    keys = ["entity", "snapshot"]
    rows = [_stored(r, "p") for r in (solved, again)]
    rows = [r[r["snapshot"].isin(elsewhere)].sort_values(keys, ignore_index=True) for r in rows]
    assert to_network(again).snapshots.equals(to_network(solved).snapshots)
    assert _periods(again) == [2030, 2040, 2050]
    pd.testing.assert_frame_equal(rows[1], rows[0])


@pytest.mark.parametrize(
    ("selection", "match"),
    [
        ({}, "no results of the periods \\[2030, 2040\\]"),
        (_in(2040), "no results of the periods \\[2040\\]"),
    ],
)
def test_dispatch_refuses_periods_its_results_lack(selection, match, multi_period):
    expanded = _run(OvernightCapacityExpansion, {}, multi_period, _in(2050))
    with pytest.raises(ValueError, match=match):
        _dispatch(expanded, selection)


@pytest.mark.parametrize("period", [2030, 2040, 2050])
def test_dispatch_runs_the_period_overnight_expansion_built_for(period, multi_period):
    expanded = _run(OvernightCapacityExpansion, {}, multi_period, _in(period))

    result = _dispatch(expanded, _in(period))

    n = to_network(result, periods=[period])
    assert _periods(result) == [period]
    assert n.generators_t.p.sum(axis=1).to_numpy() == pytest.approx(n.loads_t.p.sum(axis=1))


@pytest.mark.parametrize(
    ("block_cls", "selection"),
    [
        (OvernightCapacityExpansion, _in(2050)),
        (MyopicCapacityExpansion, {}),
        (PerfectCapacityExpansion, {}),
    ],
)
def test_dispatch_of_the_last_period_keeps_the_capacities_each_expansion_mode_optimised(
    block_cls, selection, multi_period
):
    expanded = _run(block_cls, {}, multi_period, selection)

    result = _dispatch(expanded, _in(2050))

    before, after = (to_network(r, periods=[2050]) for r in (expanded, result))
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
    expanded = _run(OvernightCapacityExpansion, {}, store_revision(n, "co2"), _in(2050))

    window = {"horizon_hours": horizon, "overlap_hours": 0}
    result = _dispatch(expanded, _in(2050), optimize_config=window)

    assert _periods(result) == [2050]
    assert ("global constraints ['CO2Limit-2050']" in caplog.text) == left_out


def test_dispatch_of_one_period_keeps_the_cohorts_myopic_expansion_built(
    store_revision, multi_period_network
):
    n = multi_period_network
    n.add("Generator", "gen-2020", bus="bus", p_nom_extendable=True, build_year=2020, lifetime=40)
    rev = store_revision(n, "early-cohort")
    expanded = _run(MyopicCapacityExpansion, {}, rev)

    result = _dispatch(expanded, _in(2050))

    frame = _snapshots(result)
    in_2050 = frame["snapshot"][frame["period"] == 2050]
    p = _stored(result, "p")
    dispatch = p[p["snapshot"].isin(in_2050)].groupby("entity")["value"].sum().to_dict()
    expected = {
        "gen-2020": 0.0,
        "gen-2030": 200.0,
        "gen-2040": 0.0,
        "gen-2050": 200.0,
        "load": 400.0,
    }
    assert dispatch == pytest.approx(expected, abs=1e-3)


def test_dispatch_refuses_an_asset_its_revision_decided_no_capacity_of(single_period):
    expanded = _run(OvernightCapacityExpansion, {}, single_period)
    n = to_network(expanded)
    n.add("Generator", "unplanned", bus="bus", p_nom_extendable=True)
    with pytest.raises(ValueError, match="decided no capacity of {'Generator': \\['unplanned'\\]}"):
        _dispatch(write_network(n, expanded))


TECHNOLOGY_GROUPS = {"entity": "technology_group", "ungrouped": "drop"}


@pytest.mark.parametrize(
    ("base_name", "config", "selection", "shed"),
    [
        ("single_period", {}, {}, 720.0),
        ("single_period", {"aggregation": {"snapshot": "agg_3h"}}, {}, 720.0),
        ("single_period", {"aggregation": TECHNOLOGY_GROUPS}, {}, 720.0),
        ("multi_period", {}, _in(2050), 320.0),
    ],
)
def test_load_shedding_meets_the_demand_fixed_capacities_cannot(
    base_name, config, selection, shed, store_revision, request
):
    n = to_network(request.getfixturevalue(base_name))
    n.generators["p_nom_extendable"] = False
    n.generators.loc[n.generators.index[0], "p_nom"] = 20.0
    n.generators["technology_group"] = "supply"
    n.loads["technology_group"] = "demand"
    rev = _run(TimePartition, CLUSTER, store_revision(n, "short"))
    with pytest.raises(SolveError, match="could not solve a window"):
        _dispatch(rev, selection, **config)

    result = _dispatch(rev, selection, preparation={"load_shedding": {}}, **config)

    p = _stored(result, "p").query("entity == 'bus load shedding'")
    assert p["value"].sum() * 1e-3 == pytest.approx(shed)


def test_load_shedding_refuses_a_revision_selected_to_a_scenario(
    new_single_period_network, store_revision
):
    n = new_single_period_network()
    n.generators.loc["gen", ["p_nom_extendable", "p_nom"]] = [False, 20.0]
    n.set_scenarios({"low": 0.5, "high": 0.5})
    rev = store_revision(n, "scenarios")

    with pytest.raises(DataRecordError, match=r"narrowed at \['scenario'\] cannot be built"):
        _dispatch(rev, {"scenario": "low"}, preparation={"load_shedding": {}})


def _with_storage(rev: Revision, store_revision, component: str, **storage) -> Revision:
    """Add `storage` of a `component` to the network of `rev`, and cluster it by `agg_3h`."""
    n = to_network(rev)
    n.add(component, "storage", bus="bus", **storage)
    return _run(TimePartition, CLUSTER, store_revision(n, "storage"))


def test_dispatch_by_a_time_aggregation_starts_its_storage_at_its_initial_state(
    fixed_single_period, store_revision
):
    rev = _with_storage(fixed_single_period, store_revision, "Store", e_nom=100.0, e_initial=60.0)

    result = _dispatch(rev, aggregation={"snapshot": "agg_3h"})

    first = _snapshots(rev)["snapshot"].min()
    e, p = (_stored(result, name).query("entity == 'storage'") for name in ("e", "p"))
    merged = e.merge(p, on="snapshot", suffixes=("", "_p"))
    frame = merged[merged["snapshot"] == first]
    assert (frame["value"] + frame["value_p"]).item() == pytest.approx(60.0)
    assert frame["value"].item() < 60.0


def test_dispatch_by_a_time_aggregation_not_over_investment_periods_carries_storage_across_them(
    fixed_multi_period, store_revision
):
    storage = {"e_nom": 100.0, "e_initial": 60.0, "e_initial_per_period": True}
    rev = _with_storage(fixed_multi_period, store_revision, "Store", **storage)
    config = {"optimize_config": {"horizon_hours": 2, "overlap_hours": 0}}

    result = _dispatch(rev, aggregation={"snapshot": "agg_3h"}, **config)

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
    component, storage, fixed_single_period, store_revision
):
    rev = _with_storage(fixed_single_period, store_revision, component, **storage)
    with pytest.raises(NotImplementedError, match="each window restarts"):
        _dispatch(rev, aggregation={"snapshot": "agg_3h"})


@pytest.mark.parametrize(
    ("optimize_config", "lossy"), [({}, False), ({"transmission_losses": {"segments": 5}}, True)]
)
def test_transmission_losses_take_power_from_the_lines_that_carry_it(
    optimize_config, lossy, store_revision
):
    rev = store_revision(new_zoned_network(), "zoned")
    result = _run(OvernightCapacityExpansion, {"optimize_config": optimize_config}, rev)

    lines = to_network(result).lines_t
    losses = (lines.p0 + lines.p1).to_numpy()
    assert losses.min() > -1e-6
    assert (losses.sum() > 1e-3) == lossy, "only a solve with losses loses power on lines"


def _rolling_network(periods: list[int] | None, **store) -> pypsa.Network:
    """Build a bus with wind, gas dearer by the hour, a peaker, a battery and a hydrogen store.

    Gas and the hydrogen links limit their ramps. Every way to move energy in time costs
    differently, so each window has one optimum.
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
    n.add(
        "Link",
        "electrolysis",
        bus0="bus",
        bus1="h2",
        p_nom=20.0,
        efficiency=electrolysis,
        ramp_limit_up=0.2,
        ramp_limit_down=0.2,
    )
    n.add(
        "Link",
        "fuel cell",
        bus0="h2",
        bus1="bus",
        p_nom=15.0,
        efficiency=0.5,
        marginal_cost=1.0,
        ramp_limit_up=0.2,
        ramp_limit_down=0.2,
    )
    n.add("Store", "h2 store", bus="h2", e_nom=100.0, standing_loss=0.005, **store)
    return n


WINDOW_8 = {"horizon": 8, "overlap": 2}


def _by_pypsa(
    n: pypsa.Network, config: PyPSAOptimizeRollingHorizonConfig, window: dict[str, int]
) -> None:
    """Solve `n` by PyPSA's own rolling horizon, over `window` in snapshots."""
    options = config.model_dump(exclude={"horizon_hours", "overlap_hours"})
    n.optimize.optimize_with_rolling_horizon(**options, **window)


ROLLING_CASES = {
    "one period": (None, {"e_initial": 20.0}),
    "cyclic store": (None, {"e_cyclic": True}),
    "investment periods": ([2030, 2040, 2050], {"e_initial": 20.0}),
}


@pytest.mark.parametrize(("horizon", "overlap"), [(8, 2), (6, 0), (12, 0)])
@pytest.mark.parametrize("case", ROLLING_CASES)
def test_rolling_horizon_matches_pypsa(case, horizon, overlap):
    periods, store = ROLLING_CASES[case]
    config = PyPSAOptimizeRollingHorizonConfig(solver_options={"solver": "simplex"})
    window = {"horizon": horizon, "overlap": overlap}
    expected = _rolling_network(periods, **store)
    _by_pypsa(expected, config, window)

    solved = optimize_rolling_horizon(_rolling_network(periods, **store), config, window)

    assert solved.objective == pytest.approx(expected.objective, rel=1e-7)
    for c in ("Generator", "Link", "StorageUnit", "Store"):
        attr = "p0" if c == "Link" else "p"
        pd.testing.assert_frame_equal(
            solved.components[c].dynamic[attr], expected.components[c].dynamic[attr], atol=1e-5
        )


@pytest.mark.parametrize(
    ("component", "name", "attr", "value"),
    [
        ("Generator", "gas", "committable", True),
        ("Link", "electrolysis", "delay", 1),
        ("Generator", "peak", "marginal_cost_quadratic", 0.5),
    ],
)
def test_rolling_horizon_solves_by_pypsa_what_a_reused_model_cannot(component, name, attr, value):
    config = PyPSAOptimizeRollingHorizonConfig()
    networks = [_rolling_network(None, e_initial=20.0) for _ in range(2)]
    for n in networks:
        n.components[component].static.loc[name, attr] = value
    expected, n = networks
    _by_pypsa(expected, config, WINDOW_8)

    solved = optimize_rolling_horizon(n, config, WINDOW_8)

    assert solved.objective == pytest.approx(expected.objective, rel=1e-7)


def test_rolling_horizon_builds_afresh_what_it_does_not_carry_over(monkeypatch):
    monkeypatch.delitem(CARRIED_OVER, "Generator-p-ramp_limit_up")
    config = PyPSAOptimizeRollingHorizonConfig()
    expected = _rolling_network(None, e_initial=20.0)
    _by_pypsa(expected, config, WINDOW_8)

    solved = optimize_rolling_horizon(_rolling_network(None, e_initial=20.0), config, WINDOW_8)

    assert solved.objective == pytest.approx(expected.objective, rel=1e-7)


REUSED_WINDOWS = {
    "storage the full model restarts": (
        [2030, 2040],
        {"e_initial": 20.0, "e_initial_per_period": True},
        {"state_of_charge_initial_per_period": True},
        12,
    ),
    "cyclic storage at other elapsed hours": (
        None,
        {"e_cyclic": True},
        {"cyclic_state_of_charge": True},
        7,
    ),
}


@pytest.mark.parametrize("case", REUSED_WINDOWS)
def test_a_reused_window_matches_a_fresh_build_of_it(case):
    periods, store, battery, start = REUSED_WINDOWS[case]
    n = _rolling_network(periods, **store)
    for attr, value in {**battery, "inflow": 2.0}.items():
        n.c.storage_units.static.loc["battery", attr] = value
    n.c.generators.static.loc["gas", ["ramp_limit_up", "ramp_limit_down"]] = np.nan
    n.c.links.static[["ramp_limit_up", "ramp_limit_down"]] = np.nan
    multi = periods is not None
    with pypsa.option_context("optimization.model_snapshot_index", "flat"):
        full = n.optimize.create_model(multi_investment_periods=multi)
        model = n.optimize.create_model(n.snapshots[:6], multi_investment_periods=multi)
        n.c.stores.static.e_initial = 5.0
        n.c.storage_units.static.state_of_charge_initial = 3.0
        assert follow(n, model, full, start, 6)
        window = n.snapshots[start : start + 6]
        fresh = n.optimize.create_model(window, multi_investment_periods=multi)

    diff = ModelDiff.from_models(fresh, model, ignore_dims=["snapshot"])
    assert diff.is_empty, f"a reused window differs from a fresh build of it: {diff}"


def test_a_rolling_horizon_must_move_forward():
    with pytest.raises(Exception, match="`overlap_hours` must be smaller than `horizon_hours`"):
        RollingHorizonDispatch({"optimize_config": {"horizon_hours": 4, "overlap_hours": 4}})


def _dispatch_block(
    hours: tuple[float, float], time_aggregation: str | None
) -> RollingHorizonDispatch:
    optimize_config = {"horizon_hours": hours[0], "overlap_hours": hours[1]}
    config = {"optimize_config": optimize_config, "aggregation": {"snapshot": time_aggregation}}
    return RollingHorizonDispatch(config)


def _window(hours, time_aggregation, weightings, network) -> dict[str, int]:
    network.snapshot_weightings.loc[:, "stores"] = weightings
    return _dispatch_block(hours, time_aggregation).window(network)


@pytest.mark.parametrize(
    ("hours", "time_aggregation", "weightings", "window"),
    [
        ((120, 96), None, [1.0] * 24, {"horizon": 120, "overlap": 96}),
        ((120, 96), None, [3.0] * 24, {"horizon": 40, "overlap": 32}),
        ((1.5, 0.5), None, [0.5] * 24, {"horizon": 3, "overlap": 1}),
        ((0.3, 0.1), None, [0.1] * 24, {"horizon": 3, "overlap": 1}),
        ((4, 1), "agg", [3.0] * 24, {"horizon": 4, "overlap": 1}),
        ((4, 1), "agg", [1.0] * 23 + [2.0], {"horizon": 4, "overlap": 1}),
    ],
)
def test_a_rolling_horizon_in_hours_spans_as_many_snapshots_or_as_many_clusters(
    hours, time_aggregation, weightings, window, new_single_period_network
):
    n = new_single_period_network()
    assert _window(hours, time_aggregation, weightings, n) == window


@pytest.mark.parametrize(("length", "kept"), [(24, False), (4, True), (2, True)])
def test_a_rolling_horizon_keeps_a_limit_over_time_only_where_its_snapshots_fit_one_window(
    length, kept, new_single_period_network
):
    n = new_single_period_network()
    n.set_snapshots(n.snapshots[:length])
    n.add("Carrier", "gas", co2_emissions=1.0)
    n.add("GlobalConstraint", "CO2Limit", carrier_attribute="co2_emissions", constant=1e6)
    block = _dispatch_block((4, 0), None)
    block.drop_split_global_constraints(n, block.window(n))
    assert ("CO2Limit" in n.c.global_constraints.static.index) == kept


@pytest.mark.parametrize(
    ("hours", "time_aggregation", "weightings", "match"),
    [
        ((120, 96), None, [1.0] * 23 + [2.0], "The snapshots last \\[1.0, 2.0\\] hours"),
        ((10, 0), None, [3.0] * 24, "`horizon_hours` is 10, .* whole number of snapshots"),
        ((12, 4), None, [3.0] * 24, "`overlap_hours` is 4, .* whole number of snapshots"),
        ((2.5, 0), "agg", [3.0] * 24, "`horizon_hours` is 2.5, .* whole number of clusters"),
    ],
)
def test_a_rolling_horizon_in_hours_refuses_snapshots_it_cannot_count(
    hours, time_aggregation, weightings, match, new_single_period_network
):
    n = new_single_period_network()
    with pytest.raises(ValueError, match=match):
        _window(hours, time_aggregation, weightings, n)


@pytest.mark.parametrize(
    ("setting", "value"),
    [
        ("optimize_config.solver_options.primal_feasibility_tolerance", 1e-12),
        ("optimize_config.solver_options.dual_feasibility_tolerance", 1e-12),
        ("optimize_config.solver_options.random_seed", -1),
        ("optimize_config.solver_options.random_seed", 2**31),
        ("optimize_config.solver_options.threads", -1),
        ("optimize_config.transmission_losses.segments", 0),
        ("optimize_config.transmission_losses.mode", "secants"),
        ("optimize_config.horizon_hours", 0),
        ("optimize_config.overlap_hours", -1),
        ("preparation.load_shedding.marginal_cost", -1.0),
        ("preparation.load_shedding.p_nom", -1.0),
        ("preparation.load_shedding.sign", 0.0),
        ("preparation.clip_p_max_pu", -0.01),
    ],
)
def test_a_setting_the_solve_would_refuse_is_refused_as_config(setting, value):
    config = value
    for key in reversed(setting.split(".")):
        config = {key: config}
    with pytest.raises(ValidationError, match=setting):
        RollingHorizonDispatch(config)


@pytest.mark.parametrize(
    ("block_cls", "setting"),
    [
        (OvernightCapacityExpansion, "period"),
        (RollingHorizonDispatch, "periods"),
        (WaterValueCalculation, "periods"),
    ],
)
def test_a_period_is_chosen_by_a_select_not_a_setting(block_cls, setting):
    with pytest.raises(Exception, match=setting):
        block_cls({setting: 2050})


def _clipped_network() -> pypsa.Network:
    """Give the zoned network a static `p_max_pu` of 0.1 at `hydro_a`, and the solar profile
    of `solar_a` as the inflow of `bat_a` and, negated, as the `p_min_pu` of link `dc`."""
    n = new_zoned_network()
    profile = n.generators_t.p_max_pu["solar_a"]
    n.generators.loc["hydro_a", "p_max_pu"] = 0.1
    n.storage_units_t.inflow["bat_a"] = profile
    n.links_t.p_min_pu["dc"] = -profile
    return n


@pytest.mark.parametrize("bus", [None, "zone"])
@pytest.mark.parametrize(
    ("threshold", "expected"),
    [
        pytest.param(None, [0.0, 0.5, 1.0, 0.5, 0.0, 0.2], id="unset"),
        pytest.param(0.2, [0.0, 0.5, 1.0, 0.5, 0.0, 0.0], id="at-threshold"),
        pytest.param(0.5, [0.0, 0.0, 1.0, 0.0, 0.0, 0.0], id="above-threshold"),
    ],
)
def test_clipping_sets_small_time_varying_limits_to_zero(bus, threshold, expected, store_revision):
    rev = store_revision(_clipped_network(), "clipped")
    n = to_network(rev)
    config = PyPSAOptimizeBlockConfig(
        aggregation={"bus": bus}, preparation={"clip_p_max_pu": threshold}
    )
    prepared = prepare_network(n, rev, config)

    np.testing.assert_allclose(prepared.generators_t.p_max_pu["solar_a"], expected)
    np.testing.assert_allclose(prepared.storage_units_t.inflow["bat_a"], expected)
    np.testing.assert_allclose(prepared.links_t.p_min_pu["dc"], np.negative(expected))
    assert prepared.generators.loc["hydro_a", "p_max_pu"] == 0.1
    np.testing.assert_allclose(n.generators_t.p_max_pu["solar_a"], [0.0, 0.5, 1.0, 0.5, 0.0, 0.2])


def test_clipping_applies_to_the_profiles_a_time_aggregation_averages(store_revision):
    """Averaged over 3 hours, the profile of `solar_a` is 0.5 and 0.23, below 0.3."""
    rev = _run(
        TimePartition, {"name": "agg", "n_hours": 3}, store_revision(_clipped_network(), "c")
    )
    config = PyPSAOptimizeBlockConfig(
        aggregation={"snapshot": "agg"}, preparation={"clip_p_max_pu": 0.3}
    )
    prepared = prepare_network(to_network(rev), rev, config)

    np.testing.assert_allclose(prepared.generators_t.p_max_pu["solar_a"], [0.5, 0.0])
    np.testing.assert_allclose(prepared.storage_units_t.inflow["bat_a"], [0.5, 0.0])
    np.testing.assert_allclose(prepared.links_t.p_min_pu["dc"], [-0.5, 0.0])


FIXED = {
    "solar_a": 100.0,
    "solar_b": 140.0,
    "gas_c": 80.0,
    "gas_d": 10.0,
    "st_c": 60.0,
    "st_d": 100.0,
    "bat_a": 1.0,
    "bat_b": 0.5,
}
SHORT = {**FIXED, "solar_a": 10.0, "solar_b": 30.0, "gas_c": 0.0, "gas_d": 0.0}
LOAD_SHEDDING = {"preparation": {"load_shedding": {}}}


def _fixed_zoned(store_revision, capacities: dict[str, float]) -> Revision:
    """Store the zoned network of `capacities`, partitioned into two-hour stretches `agg_2h`.

    Each asset has its carrier as its `group` too.
    """
    n = new_zoned_network()
    apply_decided_capacities(n, pd.Series(capacities))
    for c in n.components[ENTITY_COMPONENTS]:
        c.static["group"] = c.static.carrier
    rev = store_revision(set_status(n), "fixed")
    return _run(TimePartition, {"name": "agg_2h", "n_hours": 2}, rev)


@pytest.fixture
def fixed_zoned_record(store_revision) -> Revision:
    return _fixed_zoned(store_revision, FIXED)


def _water_value(rev: Revision, selection: Selection | None = None, **config) -> Revision:
    return _run(WaterValueCalculation, {"carriers": ["battery"], **config}, rev, selection)


def _foresight(rev: Revision, horizon: int) -> pypsa.Network:
    window = {"horizon_hours": horizon, "overlap_hours": 0}
    return to_network(_dispatch(rev, optimize_config=window))


def test_a_water_value_refuses_an_empty_list_of_carriers():
    with pytest.raises(ValidationError, match="at least 1 item"):
        WaterValueCalculation({"carriers": []})


def test_a_water_value_is_the_price_a_solve_of_the_whole_period_cycling_stores_finds_at_their_bus(
    fixed_zoned_record,
):
    n = to_network(_water_value(fixed_zoned_record))

    whole = to_network(fixed_zoned_record)
    whole.stores["e_cyclic"] = True
    whole.optimize()
    expected = whole.buses_t.marginal_price[["c", "d"]].set_axis(["st_c", "st_d"], axis=1)
    pd.testing.assert_frame_equal(
        n.stores_t.marginal_cost, expected, check_names=False, check_column_type=False
    )
    assert n.stores.marginal_cost.eq(0).all()


@pytest.mark.parametrize(
    ("aggregation", "preparation"),
    [({"snapshot": "agg_2h"}, {}), ({"snapshot": "agg_2h", **ZONES_AND_CARRIERS}, LOAD_SHEDDING)],
)
def test_a_water_value_solved_by_a_time_aggregation_holds_over_each_stretch(
    aggregation, preparation, fixed_zoned_record
):
    result = _water_value(fixed_zoned_record, aggregation=aggregation, **preparation)

    values = to_network(result).stores_t.marginal_cost
    assert values.notna().all().all()
    assert values.groupby(np.arange(len(values)) // 2).nunique().eq(1).all().all()


@pytest.mark.parametrize(
    ("carriers", "cyclic", "match"),
    [
        (["battery", "H2"], False, "no stores of the carriers \\['H2'\\]"),
        (["solar"], False, "no stores of the carriers \\['solar'\\]"),
        (["battery"], True, "\\['st_c'\\] restart: a rolling horizon dispatch restarts"),
    ],
)
def test_a_water_value_needs_stores_a_rolling_horizon_can_carry_energy_in(
    carriers, cyclic, match, store_revision
):
    n = new_zoned_network()
    apply_decided_capacities(n, pd.Series(FIXED))
    n.stores.loc["st_c", "e_cyclic"] = cyclic
    with pytest.raises(ValueError, match=match):
        _water_value(store_revision(n, "cyclic"), carriers=carriers)


@pytest.mark.parametrize("aggregation", [{}, ZONES_AND_CARRIERS])
def test_a_water_value_linearises_the_unit_commitment_of_committable_assets(
    aggregation, store_revision
):
    n = new_zoned_network()
    apply_decided_capacities(n, pd.Series(FIXED))
    n.generators.loc["gas_c", "committable"] = True
    rev = store_revision(n, "committable")

    result = _water_value(rev, aggregation=aggregation)

    assert to_network(result).stores_t.marginal_cost.notna().all().all()


def test_a_water_value_refuses_a_mixed_integer_solve_that_gives_no_prices():
    config = {"carriers": ["battery"], "optimize_config": {"linearized_unit_commitment": False}}
    with pytest.raises(ValidationError, match="Input should be True"):
        WaterValueCalculation(config)


def test_a_water_value_of_one_period_leaves_the_others_alone(store_revision, multi_period_network):
    multi_period_network.add(
        "Store", "tank", bus="bus", carrier="battery", e_nom=10.0, marginal_cost=7.0
    )
    expanded = _run(PerfectCapacityExpansion, {}, store_revision(multi_period_network, "one"))
    first = _water_value(expanded, _in(2040))

    values = to_network(_water_value(first, _in(2030))).stores_t.marginal_cost["tank"]

    first_values = to_network(first).stores_t.marginal_cost["tank"]
    pd.testing.assert_series_equal(values.loc[2040], first_values.loc[2040])
    assert values.drop(2050).gt(0).all()
    assert values.loc[2050].eq(7.0).all()


@pytest.mark.parametrize("selection", [{}, _in(2050)])
def test_a_water_value_leaves_the_capacities_of_its_input_alone(
    selection, store_revision, multi_period_network
):
    multi_period_network.add("Store", "tank", bus="bus", carrier="battery", e_nom=10.0)
    rev = store_revision(multi_period_network, "extendable")
    expanded = _run(PerfectCapacityExpansion, {}, rev)

    result = to_network(_water_value(expanded, selection, **LOAD_SHEDDING))

    n = to_network(expanded)
    for c in n.components[BUILT_COMPONENTS]:
        columns = [nominal_attr(c.name), nominal_attr(c.name) + "_extendable"]
        pd.testing.assert_frame_equal(result.components[c.name].static[columns], c.static[columns])


@pytest.mark.parametrize("aggregation", [{}, {"snapshot": "agg_2h"}])
def test_water_values_let_a_rolling_horizon_store_energy_for_a_later_window(
    aggregation, store_revision
):
    """Store `st_c` charges through a costly link while solar is spilt, for the evening."""
    n = new_zoned_network()
    apply_decided_capacities(n, pd.Series({**FIXED, "st_c": 100.0, "st_d": 0.0}))
    n.add("Bus", "h", carrier="battery")
    n.add(
        "Link",
        ["charge", "discharge"],
        bus0=["c", "h"],
        bus1=["h", "c"],
        carrier="battery",
        p_nom=30.0,
        efficiency=0.9,
        marginal_cost=[0.5, 0.0],
    )
    n.stores.loc["st_c", "bus"] = "h"
    rev = _run(
        TimePartition,
        {"name": "agg_2h", "n_hours": 2},
        store_revision(set_status(n), "behind_links"),
    )
    valued = _water_value(rev, aggregation=aggregation)

    perfect = _foresight(rev, 6).stores_t.e["st_c"]
    myopic, foresighted = (_foresight(r, 3).stores_t.e["st_c"] for r in (rev, valued))

    assert foresighted.iloc[:4].to_numpy() == pytest.approx(perfect.iloc[:4], abs=1e-3)
    assert perfect.iloc[2] > 0
    assert myopic.iloc[2] == pytest.approx(0.0, abs=1e-3)


@pytest.mark.parametrize(
    "aggregation",
    [
        {},
        ZONES_AND_CARRIERS,
        {"snapshot": "agg_2h", **ZONES_AND_CARRIERS},
        {"entity": "group", "ungrouped": "drop"},
    ],
)
def test_a_water_value_prices_the_load_fixed_capacities_cannot_meet_at_its_shedding_cost(
    aggregation, store_revision
):
    rev = _fixed_zoned(store_revision, SHORT)
    with pytest.raises(SolveError):
        _water_value(rev, aggregation=aggregation)

    result = _water_value(rev, aggregation=aggregation, **LOAD_SHEDDING)

    assert to_network(result).stores_t.marginal_cost.to_numpy() == pytest.approx(1e5)
