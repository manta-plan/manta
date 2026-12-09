# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The blocks that ship with Manta, run against a real but tiny network.

Each test builds a network small enough to solve in a moment, stores it as the root
revision of a datarecord store, and runs a block on it. A block reads one revision and
writes a new one into the same store, so what is checked is that a usable network
comes out as a descendant of the revision it read.

Networks are stored once a module, and a block run that tests only read is shared by
them, so each block run left is one a test needs of its own.
"""

import json
from collections.abc import Callable, Iterator
from contextlib import closing
from uuid import UUID

import pytest

pypsa = pytest.importorskip("pypsa", reason="the PyPSA blocks need PyPSA installed")

import numpy as np
import pandas as pd
from datarecord import Revision, Workspace
from playbook.blocks.core import SolveError
from pydantic import ValidationError

from playbook_library.myopic_capacity_expansion import MyopicCapacityExpansion
from playbook_library.overnight_capacity_expansion import OvernightCapacityExpansion
from playbook_library.perfect_capacity_expansion import PerfectCapacityExpansion
from playbook_library.pypsa_configs import PyPSAOptimizeBlockConfig
from playbook_library.pypsa_helpers import (
    nominal_attr,
    prepare_network,
    remove_unbuilt_cohorts,
    to_network,
    write_network,
)
from playbook_library.pypsa_time_aggregation import series_frame, snapshot_frame
from playbook_library.rolling_horizon_dispatch import RollingHorizonDispatch
from playbook_library.tests.networks import new_zoned_network
from playbook_library.time_partition import TimePartition

pytestmark = pytest.mark.pypsa


Store = Callable[[pypsa.Network, str], Revision]
Run = Callable[[type, dict, Revision], Revision]


def _run(block_cls, config: dict, base: Revision) -> Revision:
    """Run a block on `base`, inside the workspace `base` was opened on."""
    return block_cls(config).run(base)


CLUSTER = {"name": "agg_3h", "n_hours": 3}


@pytest.fixture(scope="module")
def module_store(tmp_path_factory, store_network) -> Iterator[Store]:
    """Return a function that stores a network as `name`, in a workspace of this module's own."""
    with closing(Workspace()) as ws:
        yield lambda n, name: store_network(n, ws.store(str(tmp_path_factory.mktemp(name))))


@pytest.fixture(scope="module")
def run_once() -> Run:
    """Return a function that runs a block on a revision once a module.

    Tests only read the revision it returns, or run blocks on it.
    """
    runs: dict[tuple[type, str, UUID], Revision] = {}

    def run(block_cls: type, config: dict, base: Revision) -> Revision:
        key = (block_cls, json.dumps(config, sort_keys=True), base.id)
        if key not in runs:
            runs[key] = _run(block_cls, config, base)
        return runs[key]

    return run


@pytest.fixture(scope="module")
def built() -> Callable[[Revision], pypsa.Network]:
    """Return a function that builds the network stored in a revision, once a module.

    Tests only read the network it returns, or copy it.
    """
    networks: dict[UUID, pypsa.Network] = {}

    def build(rev: Revision) -> pypsa.Network:
        if rev.id not in networks:
            networks[rev.id] = to_network(rev)
        return networks[rev.id]

    return build


@pytest.fixture(scope="module")
def builders(
    new_single_period_network, new_multi_period_network
) -> dict[str, Callable[[], pypsa.Network]]:
    return {"single_period": new_single_period_network, "multi_period": new_multi_period_network}


@pytest.fixture(scope="module")
def record(module_store, builders) -> Callable[..., Revision]:
    """Return a function that stores, once a module, the network of `single_period` or
    `multi_period`, with a twin of each generator at a second bus if `twinned`."""
    stored: dict[tuple[str, bool], Revision] = {}

    def store(name: str, twinned: bool = False) -> Revision:
        if (name, twinned) not in stored:
            n = builders[name]()
            stored[name, twinned] = module_store(_twinned(n) if twinned else n, name)
        return stored[name, twinned]

    return store


def _snapshots(rev: Revision) -> pd.DataFrame:
    return snapshot_frame(rev.record)


def _stored(rev: Revision, name: str) -> pd.DataFrame:
    """Return an attribute of `rev`, with each row's entity."""
    frame = series_frame(rev.record, name)
    if "connection" in frame:
        frame["entity"] = frame.pop("connection").str.get("entity")
    return frame


def test_a_block_writes_a_new_revision_into_the_store_it_read(record):
    single_period = record("single_period")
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
    config, base_name, stretches, record, built
):
    rev = record(base_name)
    result = _run(TimePartition, {"name": "agg", **config}, rev)
    frame = _snapshots(result)

    assert to_network(result).snapshots.equals(built(rev).snapshots)
    assert frame["agg"].nunique() == stretches


def test_a_record_can_be_clustered_again_by_a_name_its_store_holds(record, run_once):
    single_period = record("single_period")
    first = run_once(TimePartition, CLUSTER, single_period)
    again = _run(TimePartition, {"name": "agg_3h", "n_hours": 6}, single_period)

    frames = [_snapshots(r) for r in (first, again)]
    assert [f["agg_3h"].nunique() for f in frames] == [8, 4]


def test_clustering_leaves_the_network_it_read_alone(record):
    single_period = record("single_period")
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
    block_cls, config, base_name, solved, aggregation, twinned, record, run_once, built
):
    """Merged by bus and asset, each generator merges with its twin, of no limit either, so
    they split their flows evenly. The flows of a line, at each of its ends, are left out."""
    rev = run_once(TimePartition, CLUSTER, record(base_name, twinned))

    result = _run(block_cls, {**config, "aggregation": aggregation}, rev)

    frame = _snapshots(result)
    snapshots = frame["snapshot"][frame["period"].isin(solved)]
    p = _stored(result, "p").query("entity != 'line'")
    assert to_network(result).snapshots.equals(built(rev).snapshots)
    assert not p.duplicated(["entity", "snapshot"]).any()
    assert set(p["snapshot"]) == set(snapshots)
    assert sorted(p.query("entity == 'load'")["snapshot"]) == sorted(snapshots)
    if twinned:
        flows = p.pivot(index="snapshot", columns="entity", values="value")
        twins = flows.columns[flows.columns.str.endswith(TWIN)]
        assert np.nanmax(flows[twins].abs().to_numpy()) > 1
        np.testing.assert_allclose(flows[twins], flows[twins.str.removesuffix(TWIN)])


@pytest.mark.parametrize(("block_cls", "config", "base_name", "_"), AGGREGATED)
def test_a_block_needs_the_time_aggregation_it_is_given(block_cls, config, base_name, _, record):
    rev = record(base_name)
    with pytest.raises(ValueError, match="no time aggregation snapshot.agg_3h"):
        _run(block_cls, {**config, "aggregation": {"snapshot": "agg_3h"}}, rev)


@pytest.mark.parametrize("name", ["p", "marginal_price"])
def test_expanding_one_period_leaves_the_others_as_solving_it_in_full_does(name, record, run_once):
    rev = run_once(TimePartition, CLUSTER, record("multi_period"))
    solved = run_once(PerfectCapacityExpansion, {}, rev)
    configs = [{"period": 2030}, {"period": 2030, "aggregation": {"snapshot": "agg_3h"}}]
    full, aggregated = (run_once(OvernightCapacityExpansion, c, solved) for c in configs)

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
    aggregation, record, run_once
):
    rev = run_once(TimePartition, CLUSTER, record("multi_period", twinned=True))

    result = _run(MyopicCapacityExpansion, {"aggregation": aggregation}, rev)

    prices = _stored(result, "marginal_price")
    built = to_network(result).generators.p_nom_opt
    totals = built.groupby(built.index.str.removesuffix(TWIN)).sum().to_dict()
    assert result.ancestry() == [*rev.ancestry(), result.id]
    assert set(prices["bus"]) == {"bus", "bus2"}
    assert set(prices["snapshot"]) == set(_snapshots(rev)["snapshot"])
    assert totals == pytest.approx({"gen-2030": 50.0, "gen-2040": 0.0, "gen-2050": 50.0}, abs=1e-3)


def test_overnight_expansion_decides_what_to_build(record, run_once):
    result = run_once(OvernightCapacityExpansion, {}, record("single_period"))
    n = to_network(result)

    assert n.generators.p_nom_opt["gen"] == pytest.approx(50.0, rel=1e-3), (
        "enough generation to meet a demand of 50 at every hour"
    )


def test_myopic_expansion_writes_every_period_as_one_revision(record, run_once):
    multi_period = record("multi_period")
    result = run_once(MyopicCapacityExpansion, {}, multi_period)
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
    module_store, new_multi_period_network
):
    n = new_multi_period_network()
    rev = _with_storage(n, module_store, "Store", e_nom=100.0, e_initial=60.0)

    result = _run(MyopicCapacityExpansion, {"aggregation": {"snapshot": "agg_3h"}}, rev)

    e, p = (_stored(result, name).query("entity == 'storage'") for name in ("e", "p"))
    states = _snapshots(rev).merge(e, on="snapshot").merge(p, on="snapshot", suffixes=("", "_p"))
    opening = states.sort_values("snapshot").groupby("period").first()
    assert (opening["value"] + opening["value_p"]).to_list() == pytest.approx([60.0] * 3)
    assert (opening["value"] < 60.0).all()


@pytest.mark.parametrize(
    ("config", "solved", "expected"),
    [
        ({}, 2050, {"gen-2030": 0.0, "gen-2040": 0.0, "gen-2050": 100.0}),
        ({"period": 2030}, 2030, {"gen-2030": 50.0}),
    ],
)
def test_overnight_expansion_builds_one_period_from_what_exists(
    config, solved, expected, record, run_once
):
    multi_period = record("multi_period")
    result = run_once(OvernightCapacityExpansion, config, multi_period)
    n = to_network(result, select={"period": [solved]})

    assert result.ancestry() == [multi_period.id, result.id]
    assert n.generators.p_nom_opt.to_dict() == pytest.approx(expected, abs=1e-3)


def test_perfect_expansion_solves_as_pypsa_solves_every_period_at_once(
    multi_period_network, module_store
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
    rev = module_store(n, "solar")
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


def test_overnight_expansion_needs_the_period_it_is_given(record):
    with pytest.raises(ValueError, match="no investment period 2045"):
        _run(OvernightCapacityExpansion, {"period": 2045}, record("multi_period"))


def test_a_failed_solve_raises_a_solve_error(module_store, new_single_period_network):
    n = new_single_period_network()
    n.generators.p_nom_max = 0.0
    with pytest.raises(SolveError, match="infeasible"):
        _run(OvernightCapacityExpansion, {}, module_store(n, "infeasible"))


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


UNSOLVED_COMPONENTS = ["Generator", "Line", "Transformer"]
UNSOLVED_NOMINALS = [0.0, 7.0]


@pytest.fixture(scope="module")
def unsolved(module_store, new_multi_period_network, built) -> pypsa.Network:
    """Expand myopically the network of three periods with, of each component and nominal
    capacity, an extendable cohort `unsolved-<component>-<nominal>` that no period solves,
    and build it."""
    n = new_multi_period_network()
    n.add("Bus", "bus2")
    for component in UNSOLVED_COMPONENTS:
        attr = nominal_attr(component)
        buses = (
            {"bus": "bus"}
            if component == "Generator"
            else {"bus0": "bus", "bus1": "bus2", "x": 0.1}
        )
        for nominal in UNSOLVED_NOMINALS:
            cohort = {attr: nominal, attr + "_extendable": True, "build_year": 2020, "lifetime": 40}
            n.add(component, f"unsolved-{component}-{nominal}", **buses, **cohort)
    return built(_run(MyopicCapacityExpansion, {}, module_store(n, "unsolved")))


@pytest.mark.parametrize("component", UNSOLVED_COMPONENTS)
@pytest.mark.parametrize("nominal", UNSOLVED_NOMINALS)
def test_myopic_expansion_keeps_the_capacity_of_an_asset_no_period_solves(
    nominal, component, unsolved
):
    static = unsolved.c[component].static
    assert static.at[f"unsolved-{component}-{nominal}", nominal_attr(component) + "_opt"] == nominal


def test_myopic_expansion_refuses_a_network_without_investment_periods(record):
    with pytest.raises(ValueError, match="needs investment periods"):
        _run(MyopicCapacityExpansion, {}, record("single_period"))


def test_myopic_expansion_drops_a_land_use_limit_a_period_leaves_unbound(
    module_store, multi_period_network
):
    n = _twinned(multi_period_network)
    n.add("Carrier", "solar")
    n.generators.loc[["gen-2030", "gen-2040-bus2"], "carrier"] = "solar"
    limit = {"carrier_attribute": "solar", "sense": "<=", "bus": "bus2", "constant": 10.0}
    n.add("GlobalConstraint", "land_use solar bus2", type="tech_capacity_expansion_limit", **limit)
    rev = module_store(n, "land-use")

    result = _run(MyopicCapacityExpansion, {}, rev)

    assert to_network(result).generators.at["gen-2040-bus2", "p_nom_opt"] <= 10.0


def test_myopic_expansion_by_a_time_aggregation_leaves_storage_no_period_solves_empty(
    module_store, new_multi_period_network
):
    n = new_multi_period_network()
    n.add("Store", "solved", bus="bus", e_nom=100.0)
    rev = _with_storage(
        n,
        module_store,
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
    assert static[attr + "_extendable"].to_dict() == {"built": False, "new": True}


@pytest.mark.parametrize(("lifetime", "kept"), [(30.0, ["new"]), (float("inf"), ["built", "new"])])
def test_cohorts_built_before_the_period_are_removed(lifetime, kept):
    n = _assets(2040, lifetime)
    remove_unbuilt_cohorts(n)
    assert n.generators.index.tolist() == kept


@pytest.fixture(scope="module")
def early_cohort(module_store, new_multi_period_network) -> Revision:
    """Expand myopically the network of three periods with a cohort built in 2020, before them."""
    n = new_multi_period_network()
    n.add("Generator", "gen-2020", bus="bus", p_nom_extendable=True, build_year=2020, lifetime=40)
    return _run(MyopicCapacityExpansion, {}, module_store(n, "early-cohort"))


def test_myopic_expansion_never_builds_a_cohort_before_the_first_period(early_cohort):
    dispatch = to_network(early_cohort, select={"period": [2050]}).generators_t.p.sum().to_dict()
    expected = {"gen-2020": 0.0, "gen-2030": 200.0, "gen-2040": 0.0, "gen-2050": 200.0}
    assert dispatch == pytest.approx(expected, abs=1e-3)


def test_dispatch_runs_against_the_capacities_the_expansion_before_it_chose(record, run_once):
    expanded = run_once(OvernightCapacityExpansion, {}, record("single_period"))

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


def test_dispatch_can_run_on_its_own(module_store, new_single_period_network):
    n = new_single_period_network()
    n.generators.loc["gen", "p_nom_extendable"] = False
    n.generators.loc["gen", "p_nom"] = 100.0
    rev = module_store(n, "fixed")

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
def test_dispatch_writes_the_periods_it_is_given_and_leaves_the_others(periods, record, run_once):
    solved = run_once(PerfectCapacityExpansion, {}, record("multi_period"))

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
def test_dispatch_refuses_periods_its_model_or_results_lack(periods, match, record, run_once):
    expanded = run_once(OvernightCapacityExpansion, {}, record("multi_period"))
    with pytest.raises(ValueError, match=match):
        _dispatch(expanded, periods=periods)


def test_dispatch_refuses_periods_of_a_model_without_them(record):
    with pytest.raises(ValueError, match="no investment periods to dispatch"):
        _dispatch(record("single_period"), periods=[2030])


@pytest.mark.parametrize(("config", "period"), [({"period": 2030}, 2030), ({}, 2050)])
def test_dispatch_runs_the_period_overnight_expansion_built_for(config, period, record, run_once):
    expanded = run_once(OvernightCapacityExpansion, config, record("multi_period"))

    result = _dispatch(expanded, periods=[period])

    n = to_network(result, select={"period": [period]})
    assert _periods(result) == [period]
    assert n.generators_t.p.sum(axis=1).to_numpy() == pytest.approx(n.loads_t.p.sum(axis=1))


@pytest.mark.parametrize(
    "block_cls",
    [OvernightCapacityExpansion, MyopicCapacityExpansion, PerfectCapacityExpansion],
)
def test_dispatch_of_the_last_period_keeps_the_capacities_each_expansion_mode_optimised(
    block_cls, record, run_once
):
    expanded = run_once(block_cls, {}, record("multi_period"))

    result = _dispatch(expanded, periods=[2050])

    before, after = (to_network(r, select={"period": [2050]}) for r in (expanded, result))
    assert after.generators.p_nom_opt.to_dict() == pytest.approx(
        before.generators.p_nom_opt.to_dict()
    )
    assert after.generators_t.p.sum(axis=1).to_numpy() == pytest.approx(after.loads_t.p.sum(axis=1))


@pytest.fixture(scope="module")
def co2_expanded(module_store, new_multi_period_network) -> Revision:
    """Expand for 2050 the network of three periods, of gas generators under a CO2 limit in
    2030 and 2050."""
    n = new_multi_period_network()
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
    return _run(OvernightCapacityExpansion, {"period": 2050}, module_store(n, "co2"))


@pytest.mark.parametrize(("horizon", "left_out"), [(2, True), (4, False)])
def test_dispatch_of_one_period_leaves_out_a_limit_over_time_only_over_several_windows(
    co2_expanded, caplog, horizon, left_out
):
    result = _run(
        RollingHorizonDispatch,
        {"optimize_config": {"horizon": horizon}, "periods": [2050]},
        co2_expanded,
    )

    assert _periods(result) == [2050]
    assert ("global constraints ['CO2Limit-2050']" in caplog.text) == left_out


def test_dispatch_of_one_period_keeps_the_cohorts_myopic_expansion_built(early_cohort):
    result = _dispatch(early_cohort, periods=[2050])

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


def test_dispatch_refuses_an_asset_its_revision_decided_no_capacity_of(record, run_once):
    expanded = run_once(OvernightCapacityExpansion, {}, record("single_period"))
    n = to_network(expanded)
    n.add("Generator", "unplanned", bus="bus", p_nom_extendable=True)
    with pytest.raises(ValueError, match="decided no capacity of {'Generator': \\['unplanned'\\]}"):
        _dispatch(write_network(n, expanded))


TECHNOLOGY_GROUPS = {"entity": "technology_group", "ungrouped": "drop"}


@pytest.fixture(scope="module")
def short(module_store, builders) -> Callable[[str], Revision]:
    """Return a function that stores, once a module, the network of `single_period` or
    `multi_period` with fixed capacities, of 20 at its first generator alone, clustered by
    `agg_3h`."""
    stored: dict[str, Revision] = {}

    def store(name: str) -> Revision:
        if name not in stored:
            n = builders[name]()
            n.generators["p_nom_extendable"] = False
            n.generators.loc[n.generators.index[0], "p_nom"] = 20.0
            n.generators["technology_group"] = "supply"
            n.loads["technology_group"] = "demand"
            stored[name] = _run(TimePartition, CLUSTER, module_store(n, "short"))
        return stored[name]

    return store


@pytest.mark.parametrize(
    ("base_name", "config", "shed"),
    [
        ("single_period", {}, 720.0),
        ("single_period", {"aggregation": {"snapshot": "agg_3h"}}, 720.0),
        ("single_period", {"aggregation": TECHNOLOGY_GROUPS}, 720.0),
        ("multi_period", {"periods": [2050]}, 320.0),
    ],
)
def test_load_shedding_meets_the_demand_fixed_capacities_cannot(base_name, config, shed, short):
    rev = short(base_name)
    with pytest.raises(SolveError, match="could not solve a window"):
        _dispatch(rev, **config)

    result = _dispatch(rev, preparation={"load_shedding": {}}, **config)

    p = _stored(result, "p").query("entity == 'bus load shedding'")
    assert p["value"].sum() * 1e-3 == pytest.approx(shed)


def _with_storage(n: pypsa.Network, store: Store, component: str, **storage) -> Revision:
    """Add `storage` of a `component` to `n`, store it, and cluster it by `agg_3h`."""
    n.add(component, "storage", bus="bus", **storage)
    return _run(TimePartition, CLUSTER, store(n, "storage"))


def test_dispatch_by_a_time_aggregation_starts_its_storage_at_its_initial_state(
    module_store, new_single_period_network
):
    n = new_single_period_network()
    rev = _with_storage(n, module_store, "Store", e_nom=100.0, e_initial=60.0)
    config = {"optimize_config": {"horizon": 4}, "aggregation": {"snapshot": "agg_3h"}}

    result = _run(RollingHorizonDispatch, config, rev)

    first = _snapshots(rev)["snapshot"].min()
    e, p = (_stored(result, name).query("entity == 'storage'") for name in ("e", "p"))
    merged = e.merge(p, on="snapshot", suffixes=("", "_p"))
    frame = merged[merged["snapshot"] == first]
    assert (frame["value"] + frame["value_p"]).item() == pytest.approx(60.0)
    assert frame["value"].item() < 60.0


def test_dispatch_by_a_time_aggregation_not_over_investment_periods_carries_storage_across_them(
    module_store, new_multi_period_network
):
    storage = {"e_nom": 100.0, "e_initial": 60.0, "e_initial_per_period": True}
    rev = _with_storage(new_multi_period_network(), module_store, "Store", **storage)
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
    component, storage, module_store, new_single_period_network
):
    rev = _with_storage(new_single_period_network(), module_store, component, **storage)
    config = {"optimize_config": {"horizon": 4}, "aggregation": {"snapshot": "agg_3h"}}
    with pytest.raises(NotImplementedError, match="each window restarts"):
        _run(RollingHorizonDispatch, config, rev)


@pytest.fixture(scope="module")
def zoned_record(module_store) -> Revision:
    return module_store(new_zoned_network(), "zoned")


@pytest.mark.parametrize(
    ("optimize_config", "lossy"), [({}, False), ({"transmission_losses": {"segments": 5}}, True)]
)
def test_transmission_losses_take_power_from_the_lines_that_carry_it(
    optimize_config, lossy, zoned_record
):
    result = _run(OvernightCapacityExpansion, {"optimize_config": optimize_config}, zoned_record)

    lines = to_network(result).lines_t
    losses = (lines.p0 + lines.p1).to_numpy()
    assert losses.min() > -1e-6
    assert (losses.sum() > 1e-3) == lossy, "only a solve with losses loses power on lines"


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
        ("optimize_config.transmission_losses.segments", 0),
        ("optimize_config.transmission_losses.mode", "secants"),
        ("optimize_config.horizon", 0),
        ("optimize_config.overlap", -1),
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


def test_dispatch_refuses_an_empty_list_of_periods():
    with pytest.raises(Exception, match="periods"):
        RollingHorizonDispatch({"periods": []})


def _clipped_network() -> pypsa.Network:
    """Give the zoned network a static `p_max_pu` of 0.1 at `hydro_a`, and the solar profile
    of `solar_a` as the inflow of `bat_a` and, negated, as the `p_min_pu` of link `dc`."""
    n = new_zoned_network()
    profile = n.generators_t.p_max_pu["solar_a"]
    n.generators.loc["hydro_a", "p_max_pu"] = 0.1
    n.storage_units_t.inflow["bat_a"] = profile
    n.links_t.p_min_pu["dc"] = -profile
    return n


@pytest.fixture(scope="module")
def clipped_record(module_store) -> Revision:
    return module_store(_clipped_network(), "clipped")


@pytest.mark.parametrize("bus", [None, "zone"])
@pytest.mark.parametrize(
    ("threshold", "expected"),
    [
        pytest.param(None, [0.0, 0.5, 1.0, 0.5, 0.0, 0.2], id="unset"),
        pytest.param(0.2, [0.0, 0.5, 1.0, 0.5, 0.0, 0.0], id="at-threshold"),
        pytest.param(0.5, [0.0, 0.0, 1.0, 0.0, 0.0, 0.0], id="above-threshold"),
    ],
)
def test_clipping_sets_small_time_varying_limits_to_zero(
    bus, threshold, expected, clipped_record, built
):
    rev = clipped_record
    n = built(rev).copy()
    config = PyPSAOptimizeBlockConfig(
        aggregation={"bus": bus}, preparation={"clip_p_max_pu": threshold}
    )
    prepared = prepare_network(n, rev, config)

    np.testing.assert_allclose(prepared.generators_t.p_max_pu["solar_a"], expected)
    np.testing.assert_allclose(prepared.storage_units_t.inflow["bat_a"], expected)
    np.testing.assert_allclose(prepared.links_t.p_min_pu["dc"], np.negative(expected))
    assert prepared.generators.loc["hydro_a", "p_max_pu"] == 0.1
    np.testing.assert_allclose(n.generators_t.p_max_pu["solar_a"], [0.0, 0.5, 1.0, 0.5, 0.0, 0.2])


def test_clipping_applies_to_the_profiles_a_time_aggregation_averages(clipped_record):
    """Averaged over 3 hours, the profile of `solar_a` is 0.5 and 0.23, below 0.3."""
    rev = _run(TimePartition, {"name": "agg", "n_hours": 3}, clipped_record)
    config = PyPSAOptimizeBlockConfig(
        aggregation={"snapshot": "agg"}, preparation={"clip_p_max_pu": 0.3}
    )
    prepared = prepare_network(to_network(rev), rev, config)

    np.testing.assert_allclose(prepared.generators_t.p_max_pu["solar_a"], [0.5, 0.0])
    np.testing.assert_allclose(prepared.storage_units_t.inflow["bat_a"], [0.5, 0.0])
    np.testing.assert_allclose(prepared.links_t.p_min_pu["dc"], [-0.5, 0.0])
