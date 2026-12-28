# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""A whole playbook of real blocks, run against a real but tiny network.

This is the end-to-end check: a network revision goes in, each block writes a new
revision into the same store, and the last revision holds the finished result. The
shipped playbooks fix an aggregation that only a real model fits, so the tiny networks
run a playbook of the same blocks whose settings are left free.
"""

import json
from uuid import UUID

import pytest

pypsa = pytest.importorskip("pypsa", reason="the PyPSA blocks need PyPSA installed")

import pandas as pd
from datarecord import Revision
from playbook.blocks.core import RevisionRef
from playbook.blocks.run import open_revision, run_block
from playbook.playbooks import Playbook, apply_settings, parse_doc, playbook_from_doc

from playbook_library import library_catalogue
from playbook_library.myopic_capacity_expansion import MyopicCapacityExpansion
from playbook_library.overnight_capacity_expansion import OvernightCapacityExpansion
from playbook_library.perfect_capacity_expansion import PerfectCapacityExpansion
from playbook_library.pypsa_helpers import BUILT_COMPONENTS, nominal_attr, to_network
from playbook_library.tests.networks import new_zoned_network
from playbook_library.time_partition import TimePartition

pytestmark = pytest.mark.pypsa


@pytest.fixture
def network(store_revision, new_single_period_network) -> Revision:
    return store_revision(new_single_period_network(), "start")


CHAINED_BLOCKS = {
    "name": "chained-blocks",
    "initial_data": {"dims": ["snapshot"]},
    "steps": [
        {"id": "cluster", "block": "time_partition"},
        {"id": "expansion", "block": "overnight_capacity_expansion"},
        {"id": "dispatch", "block": "rolling_horizon_dispatch"},
    ],
}
PERIOD_SELECTED = {"period": "${{ inputs.period }}"}
CHAINED_BLOCKS_OF_A_PERIOD = {
    "name": "chained-blocks-of-a-period",
    "initial_data": {"dims": ["period", "snapshot"]},
    "inputs": {"period": {"type": "number", "default": 2050}},
    "steps": [
        {"id": "cluster", "block": "time_partition"},
        {"id": "expansion", "block": "overnight_capacity_expansion", "select": PERIOD_SELECTED},
        {"id": "dispatch", "block": "rolling_horizon_dispatch", "select": PERIOD_SELECTED},
    ],
}
TINY_NETWORK_SETTINGS = {
    "cluster": {"name": "agg_3h", "n_hours": 3},
    "expansion": {"aggregation": {"snapshot": "agg_3h"}},
    "dispatch": {
        "preparation": {"load_shedding": {}},
        "optimize_config": {"horizon_hours": 4, "overlap_hours": 0},
    },
}
ZONES_AND_CARRIERS = {"bus": "zone", "entity": "carrier"}
ZONED_TINY_NETWORK_SETTINGS = {
    **TINY_NETWORK_SETTINGS,
    "expansion": {"aggregation": {"snapshot": "agg_3h", **ZONES_AND_CARRIERS}},
    "dispatch": {
        "aggregation": ZONES_AND_CARRIERS,
        "preparation": {"load_shedding": {}},
        "optimize_config": {"horizon_hours": 4, "overlap_hours": 0},
    },
}


def chained_blocks(settings: dict[str, dict], doc: dict = CHAINED_BLOCKS) -> Playbook:
    playbook = playbook_from_doc(parse_doc(doc), catalogue=library_catalogue())
    applied, issues = apply_settings(playbook, settings)
    assert issues == []
    return applied


def test_the_capacity_expansion_playbook_optimises_a_real_network_by_country_and_technology_group(
    hrv_svn_aggregated, workspace, tuned_playbook
):
    start = hrv_svn_aggregated
    ref = tuned_playbook("capacity-expansion").run(RevisionRef.from_revision(start), {})
    result = open_revision(workspace, ref)

    assert result.store is start.store
    root, _cluster, expansion = result.ancestry()
    assert (root, expansion) == (start.id, result.id)
    n = to_network(result, periods=[2050])
    assert len(n.snapshots) == 730, "results are spread back over every snapshot of the period"
    assert n.generators.p_nom_opt[n.generators.p_nom_extendable].notna().all()
    assert n.generators_t.p.notna().all().all()


def test_a_playbook_of_chained_blocks_runs_from_one_network_to_another(network, workspace):
    ref = chained_blocks(TINY_NETWORK_SETTINGS).run(RevisionRef.from_revision(network), {})
    result = open_revision(workspace, ref)

    assert result.store is network.store
    lineage = result.ancestry()
    assert len(lineage) == 4, "cluster, expansion and dispatch each write a revision"
    assert lineage[0] == network.id

    n = to_network(result)
    assert len(n.snapshots) == 24
    assert n.generators.p_nom_opt["gen"] == pytest.approx(50.0, rel=1e-3)


def test_a_playbook_of_chained_blocks_solves_merged_buses_and_assets(store_revision, workspace):
    rev = store_revision(new_zoned_network(), "zoned")
    ref = chained_blocks(ZONED_TINY_NETWORK_SETTINGS).run(RevisionRef.from_revision(rev), {})

    n = to_network(open_revision(workspace, ref))
    assert list(n.buses.index) == ["a", "b", "c", "d"]
    assert n.generators_t.p.shape == (6, len(n.generators))
    assert n.generators_t.p.notna().all().all()


def test_the_network_the_playbook_started_from_is_left_alone(network):
    chained_blocks(TINY_NETWORK_SETTINGS).run(RevisionRef.from_revision(network), {})
    n = to_network(network)
    assert len(n.snapshots) == 24
    assert n.generators.p_nom_extendable["gen"]


def test_a_playbook_expands_and_dispatches_the_period_it_is_given(multi_period, workspace):
    settings = {
        "cluster": {"name": "agg_2h", "n_hours": 2},
        "expansion": {"aggregation": {"snapshot": "agg_2h"}},
        "dispatch": {"optimize_config": {"horizon_hours": 4, "overlap_hours": 0}},
    }
    playbook = chained_blocks(settings, CHAINED_BLOCKS_OF_A_PERIOD)
    ref = playbook.run(RevisionRef.from_revision(multi_period), {"period": 2040})
    result = open_revision(workspace, ref)

    n = to_network(result)
    dispatched = n.generators_t.p.sum(axis=1).groupby(level="period").sum()
    assert len(result.ancestry()) == 4
    assert list(dispatched.index[dispatched > 0]) == [2040]
    assert n.generators.p_nom_opt["gen-2040"] == pytest.approx(50.0, rel=1e-3)


def _built(n: pypsa.Network) -> pd.Series:
    """Sum the optimal capacity of each component and carrier of `n`."""
    totals = []
    for c in n.components[BUILT_COMPONENTS]:
        if not c.empty:
            built = c.static.groupby("carrier")[nominal_attr(c.name) + "_opt"].sum()
            totals.append(built.rename(lambda carrier, c=c: f"{c.name} {carrier}"))
    return pd.concat(totals).sort_index()


def _period_weighting(rev: Revision, selection: dict[str, str]) -> float:
    """The objective weighting of the period `selection` cuts `rev` to, or 1 without one.

    A network cut to one period has no investment periods, so its objective lacks the
    weighting a multi-period solve applies.
    """
    if "period" not in selection:
        return 1.0
    return to_network(rev).investment_period_weightings.objective[int(selection["period"])]


@pytest.mark.slow
@pytest.mark.parametrize(
    ("block_cls", "selection", "dispatched", "objectives", "published"),
    [
        pytest.param(
            PerfectCapacityExpansion,
            {},
            [2030, 2040, 2050],
            [1.266126985e10],
            "base/perfect_seg_73",
            id="perfect",
        ),
        pytest.param(
            OvernightCapacityExpansion,
            {"period": 2050},
            [2050],
            [5.102234044e9],
            None,
            id="overnight2050",
        ),
        pytest.param(
            MyopicCapacityExpansion,
            {},
            [2030, 2040, 2050],
            [3.834071930e9, 1.508292105e9, 3.671956983e9],
            None,
            id="myopic",
        ),
    ],
)
def test_expansion_of_a_real_network_solves_to_the_objectives_it_solved_to_before(
    block_cls,
    selection,
    dispatched,
    objectives,
    published,
    hrv_svn_aggregated,
    public_store,
    workspace,
):
    """The objectives were recorded on 9 December 2026 from the `base` revision of
    `HRV-SVN-aggregated`, segmented again into 73 stretches of each period. Where a
    reference is `published`, it holds the capacities the same solve built."""
    segmented = TimePartition({"name": "seg_73", "segments": 73}).run(hrv_svn_aggregated)
    solved = []
    weighting = _period_weighting(hrv_svn_aggregated, selection)

    class Recorded(block_cls):
        def optimize(self, n: pypsa.Network) -> pypsa.Network:
            result = super().optimize(n)
            solved.append(result.objective * weighting)
            return result

    result = run_block(Recorded({"aggregation": {"snapshot": "seg_73"}}), segmented, selection)

    assert result.store is hrv_svn_aggregated.store
    assert result.ancestry() == [hrv_svn_aggregated.id, segmented.id, result.id]
    assert solved == pytest.approx(objectives, rel=1e-5)
    n = to_network(result)
    assert list(n.investment_periods) == [2030, 2040, 2050]
    dispatch = n.c.generators.dynamic.p.sum(axis=1).groupby(level="period").sum()
    assert list(dispatch.index[dispatch > 0]) == dispatched
    if published is not None:
        store_dir = public_store("HRV-SVN-aggregated")
        references = json.loads((store_dir / "store.json").read_text())["references"]
        ref = RevisionRef(store=str(store_dir), id=UUID(references[published]["revision"]))
        expected = _built(to_network(open_revision(workspace, ref)))
        pd.testing.assert_series_equal(_built(n), expected, rtol=1e-3, atol=1.0)
