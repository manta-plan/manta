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

import gzip
import re
from pathlib import Path

import highspy
import numpy as np
import pandas as pd
from datarecord import Revision
from playbook.blocks import DEBUG_FILES_META
from playbook.blocks.core import SolveError
from pydantic import ValidationError

from playbook_library.debug_files import DebugFolder
from playbook_library.myopic_capacity_expansion import MyopicCapacityExpansion
from playbook_library.overnight_capacity_expansion import OvernightCapacityExpansion
from playbook_library.perfect_capacity_expansion import PerfectCapacityExpansion
from playbook_library.pypsa_configs import PyPSAOptimizeBlockConfig
from playbook_library.pypsa_helpers import (
    lp_safe,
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


def _run(block_cls, config: dict, base: Revision, debug: bool = False) -> Revision:
    """Run a block on `base` as the step `steps/block`, inside the test's own workspace."""
    return block_cls(config, step="steps/block", debug=debug).run(base)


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


def _debug_folder(rev: Revision) -> Path:
    """The folder that the `meta` of `rev` names for the files a block in debug kept."""
    return Path(rev.store.uri, rev.meta[DEBUG_FILES_META])


def _names(folder: Path) -> list[str]:
    return sorted(path.name for path in folder.iterdir())


def _text(path: Path) -> str:
    return gzip.decompress(path.read_bytes()).decode()


def test_a_solve_in_debug_that_raises_anything_keeps_its_files_and_raises_a_solve_error(
    single_period,
):
    debug = DebugFolder("debug/step/run/")
    with (
        pytest.raises(SolveError, match="ValueError") as raised,
        debug.solver_dir(single_period, "model") as solver_dir,
    ):
        (solver_dir / "model.lp").write_text("min: x;")
        raise ValueError("linopy failed")

    folder = _debug_folder(raised.value.debug_revision)
    assert _names(folder) == ["model.lp.gz"]
    assert _text(folder / "model.lp.gz") == "min: x;"


@pytest.mark.parametrize(
    ("name", "safe"),
    [
        ("2030-01-01 00:00:00", "2030_01_01_00_00_00"),
        ("Zürich", "Z_rich"),
        ("Øresund[AC]", "_resund_AC_"),
        ("gen_1.(a,b)", "gen_1.(a,b)"),
    ],
)
def test_an_lp_safe_name_keeps_only_ascii_letters_digits_and_punctuation_highs_reads(name, safe):
    assert lp_safe(name) == safe


@pytest.mark.parametrize("debug", [False, True], ids=["plain", "debug"])
@pytest.mark.parametrize(
    ("block_cls", "config", "base_name", "kept"),
    [
        (OvernightCapacityExpansion, {}, "single_period", ["model"]),
        (PerfectCapacityExpansion, {}, "multi_period", ["model"]),
        (MyopicCapacityExpansion, {}, "multi_period", [f"period_{p}" for p in (2030, 2040, 2050)]),
        (RollingHorizonDispatch, {"optimize_config": {"horizon": 12}}, "single_period", []),
    ],
    ids=["overnight", "perfect", "myopic", "dispatch"],
)
def test_only_a_block_in_debug_keeps_its_lp_files_and_solver_logs(
    block_cls, config, base_name, kept, debug, request
):
    base = request.getfixturevalue(base_name)
    result = _run(block_cls, config, base, debug=debug)

    debug_dir = Path(base.store.layer_dir(base.id), "debug")
    written = [result.store.revision(id) for id in result.ancestry()[1:]]
    if not debug:
        assert not debug_dir.exists(), "a block not in debug keeps no files"
        assert all(DEBUG_FILES_META not in rev.meta for rev in written), "nor names any"
        return
    folder = _debug_folder(result)
    assert folder.parent == debug_dir / "steps" / "block", "one folder per run, by step"
    assert all(_debug_folder(rev) == folder for rev in written), "each revision names it"
    lp_files = [f"{label}.lp.gz" for label in kept]
    logs = [f"{label}.log.gz" for label in kept or ["model"]]
    assert _names(folder) == sorted(lp_files + logs), "a dispatch keeps no LP file that solved"
    for log in logs:
        assert "Model status        : Optimal" in _text(folder / log), "the full log"
    for lp_file in lp_files:
        assert " Generator_p(" in _text(folder / lp_file), "each LP file names its columns"


def _peak_at_noon(n: pypsa.Network) -> pypsa.Network:
    """Make `n` unable to meet its demand from noon to 6 pm alone."""
    n.generators["p_nom_extendable"] = False
    n.generators["p_nom"] = 60.0
    n.loads_t.p_set["load"] = pd.Series(50.0, index=n.snapshots).where(
        ~n.snapshots.hour.isin(range(12, 18)), 80.0
    )
    return n


def _solved(lp_file: Path) -> highspy.Highs:
    """HiGHS after it read the LP file alone and solved it."""
    h = highspy.Highs()
    h.setOptionValue("output_flag", False)
    assert h.readModel(str(lp_file)) == highspy.HighsStatus.kOk, "HiGHS reads the LP file"
    h.run()
    return h


AWKWARD = ["gen 1-a", "gen:1+a", "gen/1=a", "gen<1>a"]
"""Generators whose names an LP file does not allow, and that differ in nothing else."""


def test_a_block_in_debug_solves_from_an_lp_file_that_names_what_it_solves(
    store_revision, new_single_period_network
):
    n = new_single_period_network()
    for cost, name in enumerate(AWKWARD):
        n.add("Generator", name, bus="bus", p_nom=10.0, marginal_cost=float(cost))
    n.add("Carrier", "gas", co2_emissions=1.0)
    n.generators["carrier"] = "gas"
    n.add("GlobalConstraint", "co2: cap", sense="<=", constant=1e6)
    base = store_revision(n, "awkward")

    plain, debug = (_run(OvernightCapacityExpansion, {}, base, debug=d) for d in (False, True))

    h = _solved(_debug_folder(debug) / "model.lp.gz")
    lp = h.getLp()
    names = [*lp.col_names_, *lp.row_names_]
    dispatch = "Generator_p(2030_01_01_00_00_00,gen_1_a)#"
    assert len(set(names)) == len(names), "no two names are the same"
    assert sum(name.startswith(dispatch) for name in names) == len(AWKWARD), "one name each"
    assert any(name.startswith("GlobalConstraint_co2__cap#") for name in names), "nor a row's"
    assert not any(re.fullmatch(r"[xc]\d+", name) for name in names), "no name is a number alone"
    solved, expected = to_network(debug), to_network(plain)
    generators = expected.generators
    cost = (expected.generators_t.p @ generators.marginal_cost).sum()
    cost += (generators.p_nom_opt * generators.capital_cost).sum()
    assert h.getInfo().objective_function_value == pytest.approx(cost), "the LP file costs the same"
    pd.testing.assert_frame_equal(solved.generators_t.p, expected.generators_t.p)
    pd.testing.assert_series_equal(solved.generators.p_nom_opt, generators.p_nom_opt)


@pytest.mark.parametrize(
    ("block_cls", "config", "solves"),
    [
        (OvernightCapacityExpansion, {}, 1),
        (RollingHorizonDispatch, {"optimize_config": {"horizon": 6}}, 3),
    ],
    ids=["overnight", "dispatch"],
)
def test_a_failed_solve_in_debug_keeps_its_lp_file_and_log_in_an_unchanged_child(
    block_cls, config, solves, store_revision, new_single_period_network
):
    base = store_revision(_peak_at_noon(new_single_period_network()), "peak")

    with pytest.raises(SolveError, match="infeasible") as raised:
        _run(block_cls, config, base, debug=True)

    failed = raised.value.debug_revision
    folder = _debug_folder(failed)
    lp_file = folder / "model.lp.gz"
    assert base.store.uri not in str(raised.value), "the error names no place in the store"
    assert failed.ancestry() == [base.id, failed.id], "the failed revision is a child of base"
    p_set = to_network(failed).loads_t.p_set
    assert p_set.equals(to_network(base).loads_t.p_set), "the failed revision changes no data"
    assert _names(folder) == ["model.log.gz", "model.lp.gz"], "only the failed LP file is kept"
    h = _solved(lp_file)
    status = h.modelStatusToString(h.getModelStatus())
    assert status == "Infeasible", "the LP file reproduces the failure"
    assert "\nBus_nodal_balance(" in _text(lp_file), "and names its rows"
    log = _text(folder / "model.log.gz")
    assert log.count("Model status") == solves, "the log holds every solve of the run"
    assert "Model status        : Infeasible" in log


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

    result = _dispatch(rev, preparation={"load_shedding": {}}, **config)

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
