# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""A whole playbook of real blocks, run against a real but tiny network.

This is the end-to-end check: a network revision goes in, each block writes a new
revision into the same store, and the last revision holds the finished result. The
shipped playbooks fix an aggregation that only a real model fits, so the tiny networks
run a playbook of the same blocks whose settings are left free.
"""

from pathlib import Path

import pytest

pypsa = pytest.importorskip("pypsa", reason="the PyPSA blocks need PyPSA installed")

from datarecord import Revision
from playbook.blocks.core import RevisionRef
from playbook.blocks.run import open_revision
from playbook.playbooks import Playbook, apply_settings, parse_doc, playbook_from_doc

from playbook_library import library_catalogue
from playbook_library.myopic_capacity_expansion import MyopicCapacityExpansion
from playbook_library.overnight_capacity_expansion import OvernightCapacityExpansion
from playbook_library.perfect_capacity_expansion import PerfectCapacityExpansion
from playbook_library.pypsa_helpers import BUILT_COMPONENTS, nominal_attr, to_network
from playbook_library.tests.networks import new_zoned_network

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
TINY_NETWORK_SETTINGS = {
    "cluster": {"name": "agg_3h", "n_hours": 3},
    "expansion": {"aggregation": {"snapshot": "agg_3h"}},
    "dispatch": {"preparation": {"load_shedding": {}}, "optimize_config": {"horizon": 4}},
}
ZONES_AND_CARRIERS = {"bus": "zone", "entity": "carrier"}
ZONED_TINY_NETWORK_SETTINGS = {
    **TINY_NETWORK_SETTINGS,
    "expansion": {"aggregation": {"snapshot": "agg_3h", **ZONES_AND_CARRIERS}},
    "dispatch": {
        "aggregation": ZONES_AND_CARRIERS,
        "preparation": {"load_shedding": {}},
        "optimize_config": {"horizon": 4},
    },
}


def chained_blocks(settings: dict[str, dict]) -> Playbook:
    playbook = playbook_from_doc(parse_doc(CHAINED_BLOCKS), catalogue=library_catalogue())
    return apply_settings(playbook, settings)


def test_the_capacity_expansion_playbook_optimises_a_real_network_by_country_and_technology_group(
    hrv_svn_aggregated, workspace, tuned_playbook
):
    start = hrv_svn_aggregated
    ref = tuned_playbook("capacity-expansion").run(RevisionRef.from_revision(start), {})
    result = open_revision(workspace, ref)

    assert result.store is start.store
    root, _cluster, expansion = result.ancestry()
    assert (root, expansion) == (start.id, result.id)
    n = to_network(result, select={"period": [2050]})
    assert len(n.snapshots) == 730, "results are spread back over every snapshot of the period"
    assert n.generators.p_nom_opt[n.generators.p_nom_extendable].notna().all()
    assert n.generators_t.p.notna().all().all()


def test_a_playbook_of_chained_blocks_runs_from_one_network_to_another(network, workspace):
    ref = chained_blocks(TINY_NETWORK_SETTINGS).run(RevisionRef.from_revision(network), {})
    result = open_revision(workspace, ref)

    assert result.store is network.store
    lineage = result.ancestry()
    assert len(lineage) == 5, "cluster, expansion, load shedding and dispatch each write a revision"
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


BUILT_CARRIERS = [
    "Generator CCGT",
    "Generator biomass",
    "Generator OCGT",
    "Generator offwind-ac",
    "Generator offwind-dc",
    "Generator offwind-float",
    "Generator oil",
    "Generator onwind",
    "Generator solar",
    "Generator solar-hsat",
    "Generator waste",
    "Link H2 Electrolysis",
    "Link H2 Fuel Cell",
    "StorageUnit battery",
    "Store H2",
    "Line AC",
]
PYPSA_EUR_BUILT: dict[tuple[str, int | None], list[float]] = {
    ("perfect", None): [
        7406.1, 113.0, 1818.4, 871.0, 1565.0, 21.3, 130.2, 15287.4, 103508.8, 7017.2, 293.8,
        8537.2, 21852.5, 13644.7, 13191293.9, 25409.0,
    ],
    ("overnight2050", 2050): [
        0.0, 0.0, 0.0, 174.2, 0.0, 21.3, 0.0, 12890.4, 103288.4, 0.0, 0.0,
        6139.5, 14591.2, 17694.7, 13046611.8, 23773.4,
    ],
    ("myopic", 2030): [
        6634.2, 113.0, 876.6, 871.0, 1565.0, 0.0, 130.2, 15287.4, 49690.6, 0.0, 293.8,
        0.0, 0.0, 11084.1, 0.1, 25642.3,
    ],
    ("myopic", 2040): [
        3088.5, 0.0, 1342.6, 984.6, 1429.0, 0.0, 0.0, 21825.5, 54054.7, 0.0, 0.0,
        4186.6, 6526.1, 11084.1, 5075397.6, 25642.3,
    ],
    ("myopic", 2050): [
        2213.5, 0.0, 1342.6, 522.5, 0.0, 0.0, 0.0, 24515.2, 61247.2, 0.0, 0.0,
        6227.3, 15107.7, 11084.1, 9157711.1, 25642.3,
    ],
}  # fmt: skip
PYPSA_EUR_OBJECTIVE: dict[tuple[str, int | None], float] = {
    ("perfect", None): 2.0088690824e11,
    ("overnight2050", 2050): 6.8943088274e10,
    ("myopic", 2030): 5.2184445142e10,
    ("myopic", 2040): 2.9012039811e10,
    ("myopic", 2050): 1.9758761984e10,
}


def _built(n: pypsa.Network) -> dict[str, float]:
    totals = {}
    for c in n.components[BUILT_COMPONENTS]:
        if c.empty:
            continue
        active = c.static[c.get_active_assets(n.investment_periods)]
        built = active.groupby("carrier")[nominal_attr(c.name) + "_opt"].sum()
        totals |= built.add_prefix(f"{c.name} ").to_dict()
    return {carrier: totals.pop(carrier, 0.0) for carrier in BUILT_CARRIERS} | totals


@pytest.mark.slow
@pytest.mark.parametrize(
    ("block_cls", "mode", "periods", "dispatched", "config"),
    [
        pytest.param(
            PerfectCapacityExpansion,
            "perfect",
            [None],
            [2030, 2040, 2050],
            {},
            id="pypsa-eur-test-elec-preaggregated-perfect-datarecords-perfect",
        ),
        pytest.param(
            OvernightCapacityExpansion,
            "overnight2050",
            [2050],
            [2050],
            {},
            id="pypsa-eur-test-elec-preaggregated-perfect-datarecords-overnight2050",
        ),
        pytest.param(
            MyopicCapacityExpansion,
            "myopic",
            [2030, 2040, 2050],
            [2030, 2040, 2050],
            {"optimize_config": {"solver_options": {"run_crossover": "on"}}},
            id="pypsa-eur-test-elec-preaggregated-perfect-datarecords-myopic",
        ),
    ],
)
def test_expansion_of_a_real_network_matches_the_pypsa_eur_reference(
    block_cls, mode, periods, dispatched, config, bel
):
    objectives = []

    class Recorded(block_cls):
        def optimize(self, n: pypsa.Network, solver_dir: Path | None) -> pypsa.Network:
            solved = super().optimize(n, solver_dir)
            objectives.append(solved.objective)
            return solved

    result = Recorded(config).run(bel)
    root, *revisions = result.ancestry()

    assert result.store is bel.store
    assert root == bel.id
    assert revisions[-1] == result.id
    expected = [PYPSA_EUR_OBJECTIVE[mode, period] for period in periods]
    assert objectives == pytest.approx(expected, rel=1e-5)
    for revision_id, period in zip(revisions, periods, strict=True):
        select = None if period is None else {"period": [period]}
        n = to_network(result.store.revision(revision_id), select=select)
        built = dict(zip(BUILT_CARRIERS, PYPSA_EUR_BUILT[mode, period], strict=True))
        assert _built(n) == pytest.approx(built, rel=1e-3, abs=1.0)

    n = to_network(result)
    assert list(n.investment_periods) == [2030, 2040, 2050]
    dispatch = n.c.generators.dynamic.p.sum(axis=1).groupby(level="period").sum()
    assert list(dispatch.index[dispatch > 0]) == dispatched
