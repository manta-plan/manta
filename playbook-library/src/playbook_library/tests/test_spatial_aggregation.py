# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Tests of bus and entity aggregation, by properties a rev already has.

Buses merge by a bus property, and assets by an entity property, at the same buses.
Candidates merge within one cohort, and existing assets by the first and last investment
periods they are active in. A network merged
so is solved, and its results expanded back to every bus and asset of the rev.

Each stage is tested on its own: merge rules on networks built from records stored once
a module, the expansion of results on networks merged and solved once a module, and the
writing of results into a revision by a few runs of the real blocks.
"""

from collections.abc import Callable, Iterator
from contextlib import AbstractContextManager, closing, nullcontext

import pytest

pypsa = pytest.importorskip("pypsa", reason="the PyPSA blocks need PyPSA installed")

import numpy as np
import pandas as pd
from datarecord import Revision, Workspace
from playbook.blocks.run import run_block
from pypsa.clustering.spatial import aggregateoneport
from pypsa.geo import haversine_pts

from playbook_library.overnight_capacity_expansion import OvernightCapacityExpansion
from playbook_library.pypsa_configs import Aggregation, PyPSAOptimizeSchema
from playbook_library.pypsa_helpers import (
    apply_decided_capacities,
    optimize_network,
    to_network,
    write_aggregated_results,
)
from playbook_library.pypsa_spatial_aggregation import (
    HELD,
    SpatialMaps,
    aggregate_network,
    expand_network,
)
from playbook_library.pypsa_time_aggregation import series_frame, snapshot_frame
from playbook_library.tests.networks import (
    ASSETS,
    BATTERIES,
    GAS,
    HYDRO,
    LOADS,
    SOLAR,
    new_zoned_network,
    set_status,
)
from playbook_library.time_partition import TimePartition

pytestmark = pytest.mark.pypsa

SPATIAL = Aggregation(bus="zone", entity="carrier")
ZONES = Aggregation(bus="zone")
CARRIERS = Aggregation(entity="carrier")
BY_CARRIER = Aggregation(bus="carrier", entity="carrier")
UNTYPED = {"check_names": False, "check_index_type": False, "check_column_type": False}
"""Compare frames by their labels and values, whatever type of index holds the labels."""

Build = Callable[[Revision], pypsa.Network]
Merge = Callable[[Revision, Aggregation], pypsa.Network]


@pytest.fixture(scope="module")
def module_store(
    tmp_path_factory, store_network
) -> Iterator[Callable[[pypsa.Network, str], Revision]]:
    """Return a function that stores a network as `name`, in a workspace of this module's own."""
    with closing(Workspace()) as ws:
        yield lambda n, name: store_network(n, ws.store(str(tmp_path_factory.mktemp(name))))


@pytest.fixture(scope="module")
def build() -> Build:
    """Return a function that builds the network stored in a revision, as a copy of its own.

    Each revision is read once a module. The merge rules read only the bus and entity
    properties of a revision, so a test may change any other attribute of its copy.
    """
    built: dict[object, pypsa.Network] = {}

    def copy(rev: Revision) -> pypsa.Network:
        if rev.id not in built:
            built[rev.id] = to_network(rev)
        return built[rev.id].copy()

    return copy


@pytest.fixture(scope="module")
def merge(build) -> Merge:
    """Return a function that merges the network stored in a revision, once a module.

    Tests only read the merged network it returns.
    """
    merged: dict[tuple, pypsa.Network] = {}

    def merge_once(rev: Revision, aggregation: Aggregation) -> pypsa.Network:
        key = (rev.id, aggregation.model_dump_json())
        if key not in merged:
            merged[key] = aggregate_network(build(rev), rev, aggregation)
        return merged[key]

    return merge_once


def _solve_expanded(
    n: pypsa.Network, rev: Revision, aggregation: Aggregation
) -> tuple[pypsa.Network, pypsa.Network]:
    """Return `n`, built from `rev`, merged by `aggregation` and solved, and `n` with the
    results expanded to every bus and asset, without writing them."""
    n_c = optimize_network(aggregate_network(n, rev, aggregation), PyPSAOptimizeSchema())
    return n_c, expand_network(n_c, n, rev, aggregation)


@pytest.fixture(scope="module")
def zoned_record(module_store) -> Revision:
    return module_store(new_zoned_network(), "zoned")


def _run(block_cls, config: dict, rev: Revision) -> Revision:
    return block_cls(config).run(rev)


@pytest.mark.parametrize("ctype", ["Generator", "Load", "StorageUnit", "Store"])
def test_merging_by_carrier_matches_pypsa_one_port_aggregation(ctype, zoned_record, build, merge):
    """PyPSA weighs averages by `p_nom`, here in proportion to the largest capacity."""
    n = build(zoned_record)
    expected, series = aggregateoneport(
        n, SpatialMaps.from_network(n, zoned_record, SPATIAL).buses, ctype
    )
    merged = merge(zoned_record, SPATIAL)

    static = merged.components[ctype].static
    labels = static["bus"] + " " + static["carrier"]
    defaults = merged.components[ctype].defaults.index
    columns = expected.columns.intersection(defaults).difference(["control"])
    actual = static.set_axis(labels).loc[expected.index, columns]
    pd.testing.assert_frame_equal(actual, expected[columns], check_dtype=False, **UNTYPED)
    for attr, frame in series.items():
        dense = merged.get_switchable_as_dense(ctype, attr).set_axis(labels, axis=1)
        pd.testing.assert_frame_equal(dense[frame.columns], frame, **UNTYPED)


def test_merging_buses_leaves_out_the_flows_of_an_earlier_solve(solved_record, build):
    _, result = solved_record
    n = build(result)
    assert not n.lines_t.p0.empty, "the earlier solve wrote flows of the lines"

    merged = aggregate_network(n, result, ZONES)
    assert all(frame.empty for frame in merged.c.lines.dynamic.values())


def test_merged_averages_weigh_by_largest_capacity_not_by_capacity(zoned_record, build):
    """`p_nom` runs against `p_nom_max`, where PyPSA would weigh averages the other way."""
    n = build(zoned_record)
    n.generators.loc[SOLAR, "p_nom"] = [30.0, 10.0]
    merged = aggregate_network(n, zoned_record, SPATIAL)
    shares = np.r_[0.25, 0.75]

    assert merged.generators.loc["solar_a", "capital_cost"] == pytest.approx(11.5)
    np.testing.assert_allclose(
        merged.generators_t.p_max_pu["solar_a"], n.generators_t.p_max_pu[SOLAR] @ shares
    )


def new_parallel_network() -> pypsa.Network:
    """Add to the zoned network a line parallel to `ab`, a link without a carrier beside
    `dc` and a link with its carrier."""
    n = new_zoned_network()
    n.add("Line", "ab2", bus0="a", bus1="b", s_nom=300.0, x=0.1, r=0.01, carrier="AC")
    n.add("Link", ["dc_bare", "dc2"], bus0="a", bus1="d", carrier=["", "DC"], p_nom=20.0)
    return set_status(n)


@pytest.fixture(scope="module")
def parallel_record(module_store) -> Revision:
    return module_store(new_parallel_network(), "parallel")


@pytest.mark.parametrize(
    ("lengths", "length"),
    [pytest.param([100.0, 300.0], 150.0, id="lengths"), pytest.param([0.0, 0.0], 0.0, id="none")],
)
def test_merging_by_entity_merges_parallel_lines_exactly_and_leaves_bare_links(
    lengths, length, parallel_record, build
):
    """Untyped, `ab` and `ab2` of 100 and 300 MW keep their buses, so they combine their
    impedances in parallel, their cost by `s_nom` and their lengths as their parallels."""
    n = build(parallel_record)
    n.lines.loc[["ab", "ab2"], "length"] = lengths
    n.lines.loc[["ab", "ab2"], "capital_cost"] = [10.0, 20.0]
    merged = aggregate_network(n, parallel_record, CARRIERS)
    expected = {"s_nom": 400.0, "x": 0.05, "r": 0.005, "capital_cost": 17.5, "length": length}

    assert set(merged.links.index) == {"dc", "loop", "dc_bare"}
    assert merged.links.loc["dc", "p_nom"] == 40.0
    assert set(merged.lines.index) == {"ab", "ac", "db", "cd"}
    assert merged.lines.loc["ab", list(expected)].to_dict() == pytest.approx(expected)


LINE_TYPE = "Al/St 240/40 4-bundle 380.0"
"""A standard line type of PyPSA, of 0.03 ohm/km resistance and 0.246 ohm/km reactance."""

OTHER_TYPE = "Al/St 240/40 2-bundle 220.0"
"""Another standard line type of PyPSA."""

DETOURS = {"ab": 1.0, "ab2": 1.4, "ac": 1.0, "db": 1.4, "cd": 1.0, "ce": 1.0}
"""How many times the distance between its buses each line runs."""


def _span(n: pypsa.Network, lines: pd.Index) -> np.ndarray:
    """Return the distance between the buses of each line of `lines` in `n`."""
    ends = [n.buses.loc[n.lines.loc[lines, end], ["x", "y"]] for end in ["bus0", "bus1"]]
    return haversine_pts(*ends)


def _typed_network() -> pypsa.Network:
    """Build the parallel network with lines of `LINE_TYPE` and attributes to merge, which
    members agree or differ on.

    Bus `e`, alone in zone east, joins `c` by line `ce`. Line `db` merges with `ac` by zone,
    and `ab2` with `ab` by carrier. Each line runs `DETOURS` times the distance between its
    buses.
    """
    n = new_parallel_network()
    n.add("Bus", "e", x=2, y=0, carrier="AC")
    n.buses.loc["e", "zone"] = "east"
    n.add("Line", "ce", bus0="c", bus1="e", s_nom=100.0, carrier="AC")
    n.lines["type"] = LINE_TYPE
    n.lines["num_parallel"] = 2.0
    n.lines["length"] = _span(n, n.lines.index) * pd.Series(DETOURS)[n.lines.index]
    n.lines["tags"] = "line " + n.lines.index
    n.lines["underground"] = True
    n.lines["owner"] = "TSO"
    n.buses["symbol"] = "bus " + n.buses.index
    n.buses["country"] = "XX"
    n.buses["location"] = "site " + n.buses.index
    n.buses["elevation"] = np.arange(len(n.buses), dtype=float)
    n.generators["fleet"] = "utility"
    n.generators["technology"] = "tech " + n.generators.index
    n.generators["rating"] = np.arange(len(n.generators), dtype=float)
    return set_status(n)


@pytest.fixture(scope="module")
def typed_record(module_store) -> Revision:
    return module_store(_typed_network(), "typed")


@pytest.mark.parametrize(
    ("aggregation", "ctype", "attr", "label", "expected"),
    [
        pytest.param(ZONES, "Bus", "symbol", "north AC", None, id="bus-text-differs"),
        pytest.param(ZONES, "Bus", "country", "north AC", "XX", id="bus-text-agrees"),
        pytest.param(ZONES, "Bus", "location", "north AC", "", id="bus-pypsa-text-differs"),
        pytest.param(ZONES, "Bus", "elevation", "north AC", None, id="bus-number-differs"),
        pytest.param(ZONES, "Bus", "symbol", "e", "bus e", id="lone-bus"),
        pytest.param(ZONES, "Line", "tags", "ac", None, id="line-text-differs-by-zone"),
        pytest.param(ZONES, "Line", "owner", "ac", "TSO", id="line-text-agrees-by-zone"),
        pytest.param(ZONES, "Line", "underground", "ac", True, id="line-flag-agrees-by-zone"),
        pytest.param(ZONES, "Line", "tags", "ce", "line ce", id="lone-line-by-zone"),
        pytest.param(CARRIERS, "Line", "tags", "ab", None, id="line-text-differs-by-carrier"),
        pytest.param(CARRIERS, "Line", "owner", "ab", "TSO", id="line-text-agrees-by-carrier"),
        pytest.param(CARRIERS, "Line", "tags", "ac", "line ac", id="lone-line-by-carrier"),
        pytest.param(SPATIAL, "Generator", "technology", "solar_a", None, id="asset-text-differs"),
        pytest.param(SPATIAL, "Generator", "fleet", "solar_a", "utility", id="asset-text-agrees"),
        pytest.param(SPATIAL, "Generator", "rating", "solar_a", None, id="asset-number-differs"),
    ],
)
def test_merged_attributes_keep_only_the_value_all_members_agree_on(
    aggregation, ctype, attr, label, expected, typed_record, merge
):
    merged = merge(typed_record, aggregation)
    value = merged.components[ctype].static.loc[label, attr]

    assert pd.isna(value) if expected is None else value == expected


@pytest.mark.parametrize(
    ("aggregation", "ctype", "member", "attr", "value", "merged"),
    [
        pytest.param(ZONES, "Line", "db", "carrier", "hydro", "ac", id="line-carrier-by-zone"),
        pytest.param(ZONES, "Line", "db", "type", OTHER_TYPE, "ac", id="line-type-by-zone"),
        pytest.param(CARRIERS, "Line", "ab2", "type", OTHER_TYPE, "ab", id="line-type-by-carrier"),
    ],
)
def test_merging_members_that_differ_in_what_pypsa_needs_raises(
    aggregation, ctype, member, attr, value, merged, typed_record, build
):
    n = build(typed_record)
    n.components[ctype].static.loc[member, attr] = value
    match = rf"{ctype} \{{'{merged}': \['{attr}'\]\}}"

    with pytest.raises(ValueError, match=match):
        aggregate_network(n, typed_record, aggregation)


def test_merging_keeps_assets_of_different_carriers_apart(store_revision):
    n = _typed_network()
    n.generators.loc["solar_b", "carrier"] = "hydro"
    rev = store_revision(n, "mixed_carriers")
    merged = aggregate_network(to_network(rev), rev, Aggregation(bus="zone", entity="fleet"))

    assert merged.generators.loc[["solar_a", "solar_b"], "carrier"].tolist() == ["solar", "hydro"]


@pytest.mark.parametrize(
    ("aggregation", "line", "ends", "detour"),
    [
        pytest.param(ZONES, "ac", [[0.5, 1.0], [0.5, 0.0]], 0.25 * 1.0 + 0.75 * 1.4, id="by-zone"),
        pytest.param(
            CARRIERS, "ab", [[0.0, 1.0], [1.0, 1.0]], 4 / (2 / 1.0 + 2 / 1.4), id="by-carrier"
        ),
    ],
)
def test_merged_lines_keep_their_type_and_run_as_their_members(
    aggregation, line, ends, detour, typed_record, merge
):
    """Merged by zone, `ac` and `db` of 100 and 300 MW run between the centres of north and
    south, as much longer as they are on average. Merged by carrier, `ab` and `ab2` keep
    their buses and run as their parallels."""
    merged = merge(typed_record, aggregation)
    length = detour * haversine_pts([ends[0]], [ends[1]])[0]
    expected = {
        "num_parallel": 4.0,
        "s_nom": 400.0,
        "length": length,
        "r": 0.03 * length / 4,
        "x": 0.246 * length / 4,
    }

    assert merged.lines.loc[line, "type"] == LINE_TYPE
    assert merged.lines.loc[line, list(expected)].to_dict() == pytest.approx(expected)


def test_merged_untyped_lines_scale_their_impedances_and_cost_with_their_length(
    zoned_record, build
):
    """`ac` and `db`, of 100 and 300 MW, run 1 and 1.4 times the distance between their
    buses, as far apart as the centres of north and south, so the merged line runs 1.3."""
    n = build(zoned_record)
    n.lines.loc[["ac", "db"], "length"] = _span(n, pd.Index(["ac", "db"])) * [1.0, 1.4]
    n.lines.loc[["ac", "db"], "capital_cost"] = [10.0, 20.0]
    merged = aggregate_network(n, zoned_record, ZONES)
    expected = {
        "length": 1.3 * _span(n, pd.Index(["ac"]))[0],
        "x": 1.3 * 0.1 / 2.4,
        "capital_cost": 1.3 * (0.25 * 10.0 + 0.75 * 20.0 / 1.4),
    }

    assert merged.lines.loc["ac", list(expected)].to_dict() == pytest.approx(expected)


@pytest.mark.parametrize(
    ("aggregation", "members"),
    [
        pytest.param(ZONES, ["ac", "db"], id="by-zone"),
        pytest.param(CARRIERS, ["ab", "ab2"], id="by-carrier"),
    ],
)
@pytest.mark.parametrize(
    ("s_nom_max", "extendable", "expected"),
    [
        pytest.param([150.0, 400.0], [True, True], 500.0, id="largest-extension"),
        pytest.param([150.0, np.inf], [True, True], np.inf, id="no-limit"),
        pytest.param([150.0, np.inf], [True, False], 450.0, id="one-fixed"),
        pytest.param([np.inf, np.inf], [False, False], 400.0, id="all-fixed"),
    ],
)
def test_merged_lines_extend_by_the_largest_extension_of_their_members(
    aggregation, members, s_nom_max, extendable, expected, parallel_record, build
):
    """Merged lines of 100 and 300 MW extend once, as PyPSA-Eur extends merged lines."""
    n = build(parallel_record)
    n.lines.loc[members, "s_nom"] = [100.0, 300.0]
    n.lines.loc[members, "s_nom_max"] = s_nom_max
    n.lines.loc[members, "s_nom_extendable"] = extendable
    merged = aggregate_network(set_status(n), parallel_record, aggregation)

    assert merged.lines.loc[members[0], "s_nom_max"] == expected


@pytest.mark.parametrize(
    ("aggregation", "members"),
    [
        pytest.param(ZONES, ["ac", "db"], id="by-zone"),
        pytest.param(CARRIERS, ["ab", "ab2"], id="by-carrier"),
    ],
)
def test_merging_lines_above_their_s_nom_max_raises(aggregation, members, parallel_record, build):
    n = build(parallel_record)
    limits = [[100.0, 120.0, 150.0], [300.0, 390.0, 400.0]]
    n.lines.loc[members, ["s_nom", "s_nom_min", "s_nom_max"]] = limits
    n.lines.loc[members, "s_nom_extendable"] = True

    with pytest.raises(ValueError, match=rf"`s_nom_max` into \['{members[0]}'\]"):
        aggregate_network(set_status(n), parallel_record, aggregation)


@pytest.mark.parametrize(
    ("aggregation", "members"),
    [
        pytest.param(ZONES, ["ac", "db"], id="by-zone"),
        pytest.param(CARRIERS, ["ab", "ab2"], id="by-carrier"),
    ],
)
def test_lines_decided_a_hair_below_their_s_nom_min_merge(aggregation, members, store_revision):
    """Lines a solve kept at their minimum, read back a rounding error below it, still merge."""
    n = new_parallel_network()
    n.lines.loc[members, ["s_nom_min", "s_nom_max"]] = [[100.0, 150.0], [300.0, 400.0]]
    n.lines.loc[members, "s_nom_extendable"] = True
    apply_decided_capacities(n, pd.Series([100.0 - 1e-12, 300.0 - 1e-12], index=members))
    rev = store_revision(set_status(n), "decided")
    merged = aggregate_network(to_network(rev), rev, aggregation)

    assert merged.lines.loc[members[0], "s_nom_max"] == pytest.approx(400.0)


@pytest.mark.parametrize(
    ("ctype", "members", "attr"),
    [
        ("Store", ["st_c", "st_d"], "e_initial"),
        ("StorageUnit", BATTERIES, "state_of_charge_initial"),
    ],
)
def test_merged_storage_starts_with_the_energy_of_its_members(
    ctype, members, attr, zoned_record, build
):
    n = build(zoned_record)
    n.components[ctype].static.loc[members, attr] = [5.0, 10.0]
    merged = aggregate_network(n, zoned_record, SPATIAL)

    assert merged.components[ctype].static.loc[members[0], attr] == 15.0


@pytest.mark.parametrize("attr", ["e_max_pu", "e_min_pu", "standing_loss"])
@pytest.mark.parametrize(
    ("other", "outcome"),
    [
        pytest.param(1.0, nullcontext(), id="alike"),
        pytest.param(
            0.5, pytest.raises(ValueError, match=r"\['st_c'\], the time series of"), id="unlike"
        ),
    ],
)
def test_merged_time_series_without_a_rule_must_agree(attr, other, outcome, zoned_record, build):
    """`st_c` and `st_d` merge by zone and carrier, with a series of `attr` each."""
    n = build(zoned_record)
    profile = pd.Series([0.0, 0.1, 0.2, 0.1, 0.0, 0.1], n.snapshots)
    n.stores_t[attr] = pd.DataFrame({"st_c": profile, "st_d": profile * other})
    with outcome:
        merged = aggregate_network(n, zoned_record, SPATIAL)

        np.testing.assert_allclose(merged.stores_t[attr]["st_c"], profile)


def test_merged_buses_add_up_their_limits_per_carrier(zoned_record, build):
    n = build(zoned_record)
    n.buses["nom_max_solar"] = pd.Series({"a": 100.0, "b": 300.0})
    n.buses["nom_min_solar"] = pd.Series({"a": 1.0, "b": 2.0, "d": 5.0})
    merged = aggregate_network(n, zoned_record, ZONES)
    expected = pd.DataFrame(
        {"nom_max_solar": [400.0, np.nan], "nom_min_solar": [3.0, 5.0]},
        index=["north AC", "south AC"],
    )

    pd.testing.assert_frame_equal(merged.buses[expected.columns], expected, **UNTYPED)


@pytest.fixture(scope="module")
def transformer_record(module_store) -> Callable[[str, str], Revision]:
    """Return a function that stores, once, the zoned network with transformer `t` of
    `carrier` from `a` to a bus `e` of `zone`."""
    stored: dict[tuple[str, str], Revision] = {}

    def store(carrier: str, zone: str = "north") -> Revision:
        if (carrier, zone) not in stored:
            n = new_zoned_network()
            n.add("Bus", "e", carrier="AC")
            n.buses.loc["e", "zone"] = zone
            n.add("Transformer", "t", bus0="a", bus1="e", s_nom=100.0, x=0.1, carrier=carrier)
            stored[carrier, zone] = module_store(n, "transformer")
        return stored[carrier, zone]

    return store


def test_merging_by_entity_refuses_transformers_with_a_value(transformer_record, build):
    rev = transformer_record("AC")
    with pytest.raises(NotImplementedError, match="Entity aggregation of transformers"):
        aggregate_network(build(rev), rev, CARRIERS)


def test_merging_by_entity_keeps_transformers_without_a_value(transformer_record, merge):
    merged = merge(transformer_record(""), CARRIERS)

    assert list(merged.transformers.index) == ["t"]


@pytest.mark.parametrize(
    ("zone", "outcome"),
    [
        pytest.param("north", nullcontext(), id="within"),
        pytest.param(
            "east",
            pytest.raises(NotImplementedError, match=r"between merged buses: \['t'\]"),
            id="between",
        ),
    ],
)
def test_merging_by_bus_drops_transformers_within_a_merged_bus(
    zone: str, outcome: AbstractContextManager, transformer_record, build
):
    rev = transformer_record("AC", zone)
    with outcome:
        n_c, expanded = _solve_expanded(build(rev), rev, SPATIAL)

        assert n_c.transformers.empty
        assert expanded.transformers.loc["t", "s_nom_opt"] == 100.0
        assert (expanded.transformers_t.p0["t"] == 0).all()
        assert (expanded.transformers_t.p1["t"] == 0).all()


def test_merging_by_bus_needs_every_bus_value(store_revision):
    n = new_zoned_network()
    n.buses.loc["d", "zone"] = None
    rev = store_revision(n, "unzoned")
    with pytest.raises(ValueError, match=r"bus.zone is not set for \['d'\]"):
        aggregate_network(to_network(rev), rev, SPATIAL)


UNTYPED_MEMBERS = {
    "Generator": ["solar_b"],
    "Load": ["load_b"],
    "StorageUnit": ["bat_b"],
    "Store": ["st_c", "st_d"],
}
"""The one-ports left without a carrier, beside the link `dc_bare`: every store among them."""

UNTYPED_RESULTS = {
    "Generator": ["p", "p_nom_opt"],
    "Load": ["p"],
    "StorageUnit": ["p", "state_of_charge", "p_nom_opt"],
    "Store": ["p", "e", "e_nom_opt"],
}


def _untyped_network() -> pypsa.Network:
    """Build the parallel network with `UNTYPED_MEMBERS` left without a carrier."""
    n = new_parallel_network()
    for ctype, members in UNTYPED_MEMBERS.items():
        n.components[ctype].static.loc[members, "carrier"] = ""
    return n


@pytest.fixture(scope="module")
def untyped_record(module_store) -> Revision:
    return module_store(_untyped_network(), "untyped")


@pytest.mark.parametrize("ungrouped", ["keep", "drop"])
def test_one_ports_without_a_value_are_kept_apart_or_dropped(ungrouped, untyped_record, build):
    """Kept, each stays apart at its merged bus. Dropped, each keeps its capacity and carries
    no flow, `load_b` draws no demand and the storage holds no energy. Links without a value
    are always kept."""
    n = build(untyped_record)
    aggregation = Aggregation(bus="zone", entity="carrier", ungrouped=ungrouped)
    n_c, expanded = _solve_expanded(n, untyped_record, aggregation)
    kept = ungrouped == "keep"

    assert "dc_bare" in n_c.links.index
    assert n_c.generators.loc["solar_a", "p_nom"] == 10.0
    for ctype, members in UNTYPED_MEMBERS.items():
        solved, unsolved = n_c.components[ctype], n.components[ctype]
        assert solved.static.index.isin(members).any() == kept
        for attr in UNTYPED_RESULTS[ctype]:
            if attr.endswith("_opt"):
                fixed = unsolved.static.loc[members, attr.removesuffix("_opt")]
                expected = solved.static[attr].reindex(members).fillna(fixed)
                actual = expanded.components[ctype].static.loc[members, attr]
            else:
                expected = solved.dynamic[attr].reindex(columns=members, fill_value=0.0)
                actual = expanded.components[ctype].dynamic[attr][members]
            np.testing.assert_allclose(actual, expected)


def test_dropping_one_ports_without_a_value_needs_an_entity_aggregation():
    with pytest.raises(ValueError, match="`ungrouped: drop` needs `entity`"):
        Aggregation(bus="zone", ungrouped="drop")


def _entities(frame: pd.DataFrame) -> pd.Series:
    """Return the entity of each row of `frame`, a result read by `series_frame`."""
    return frame["connection"].str.get("entity") if "connection" in frame else frame["entity"]


def test_dropped_one_ports_carry_no_flow_at_any_snapshot_of_a_time_aggregation(store_revision):
    n = _untyped_network()
    n.stores.loc["st_c", "e_initial"] = 5.0
    rev = _run(TimePartition, {"name": "agg", "n_hours": 3}, store_revision(n, "untyped_time"))
    aggregation = {"snapshot": "agg", "bus": "zone", "entity": "carrier", "ungrouped": "drop"}
    result = _run(OvernightCapacityExpansion, {"aggregation": aggregation}, rev)
    members = [member for names in UNTYPED_MEMBERS.values() for member in names]

    for name in ["p", "e"]:
        frame = series_frame(result.record, name)
        dropped = frame[_entities(frame).isin(members)]
        assert not dropped.empty
        assert (dropped["value"] == 0).all()


def test_parallel_line_flows_and_capacity_split_by_capacity(parallel_record, build):
    n_c, expanded = _solve_expanded(build(parallel_record), parallel_record, CARRIERS)
    flows = expanded.lines_t.p0[["ab", "ab2"]]

    assert n_c.lines_t.p0["ab"].abs().max() > 1
    np.testing.assert_allclose(flows.sum(axis=1), n_c.lines_t.p0["ab"])
    np.testing.assert_allclose(3 * flows["ab"], flows["ab2"])


def _two_bus_periods_network(new_multi_period_network) -> pypsa.Network:
    """Build the network of three investment periods with each cohort also at a second bus."""
    n = new_multi_period_network()
    n.add("Bus", "bus2")
    n.add("Line", "line", bus0="bus", bus1="bus2", x=0.1, s_nom=100.0)
    cohorts = n.generators[["build_year", "lifetime", "capital_cost", "marginal_cost"]]
    columns = {name: values.to_numpy() for name, values in cohorts.items()}
    n.add("Generator", cohorts.index + "-bus2", bus="bus2", p_nom_extendable=True, **columns)
    n.generators["carrier"] = "gas"
    n.generators["asset_status"] = "candidate"
    n.loads["carrier"] = "electricity"
    return n


@pytest.fixture(scope="module")
def two_bus_periods_record(module_store, new_multi_period_network) -> Revision:
    return module_store(_two_bus_periods_network(new_multi_period_network), "two_buses")


COHORTS = [2030, 2040, 2050]


@pytest.mark.parametrize(
    ("aggregation", "expected"),
    [
        pytest.param(
            CARRIERS,
            {f"gen-{y}{s}": (b, y) for y in COHORTS for s, b in [("", "bus"), ("-bus2", "bus2")]},
            id="entities",
        ),
        pytest.param(
            Aggregation(bus="carrier"),
            {f"gen-{y}{s}": ("AC AC", y) for y in COHORTS for s in ["", "-bus2"]},
            id="buses",
        ),
        pytest.param(
            BY_CARRIER,
            {f"gen-{y}": ("AC AC", y) for y in COHORTS},
            id="both",
        ),
    ],
)
def test_merging_keeps_cohorts_and_buses_apart(
    aggregation, expected, two_bus_periods_record, merge
):
    merged = merge(two_bus_periods_record, aggregation)

    generators = merged.generators[["bus", "build_year"]]
    assert dict(zip(generators.index, generators.itertuples(index=False), strict=True)) == expected
    assert (merged.generators["lifetime"] == 30).all()


ONWIND = pd.DataFrame(
    {
        "bus": ["bus", "bus", "bus2", "bus", "bus", "bus"],
        "build_year": [2003, 2010, 2010, 2015, 2010, 1990],
        "lifetime": 30.0,
        "resource_class": [0.0, 0.0, 0.0, 0.0, 1.0, 0.0],
        "p_nom": [10.0, 20.0, 30.0, 40.0, 50.0, 60.0],
        "marginal_cost": [0.0, 0.0, 1.0, 1.0, 1.0, 0.0],
    },
    index=pd.Index(["on_a", "on_b", "on_c", "on_d", "on_e", "on_f"]),
)
"""Existing onwind units: `on_a` and `on_b` are last active in 2030, `on_c` too but at
`bus2`, `on_d` in 2040, `on_e` in 2030 but of another resource class and `on_f` in none.
`on_a` and `on_b` run first."""


def _vintage_network(new_multi_period_network) -> pypsa.Network:
    """Build the network of two buses and three investment periods with `ONWIND`."""
    n = _two_bus_periods_network(new_multi_period_network)
    n.add("Generator", ONWIND.index, carrier="onwind", **ONWIND)
    n.generators.loc[ONWIND.index, "asset_status"] = "existing"
    return n


@pytest.fixture(scope="module")
def vintage_record(module_store, new_multi_period_network) -> Revision:
    return module_store(_vintage_network(new_multi_period_network), "vintage")


@pytest.mark.parametrize(
    ("aggregation", "expected"),
    [
        pytest.param(
            CARRIERS,
            {
                "on_a": ("bus", 2010, 23.0, 30.0),
                "on_c": ("bus2", 2010, 30.0, 30.0),
                "on_d": ("bus", 2015, 30.0, 40.0),
                "on_e": ("bus", 2010, 30.0, 50.0),
            },
            id="entities",
        ),
        pytest.param(
            BY_CARRIER,
            {
                "on_a": ("AC AC", 2010, 23.0, 60.0),
                "on_d": ("AC AC", 2015, 30.0, 40.0),
                "on_e": ("AC AC", 2010, 30.0, 50.0),
            },
            id="both",
        ),
    ],
)
def test_existing_assets_merge_by_the_last_period_they_are_active_in(
    aggregation, expected, vintage_record, merge
):
    """Merged, `on_a` and `on_b` of 2003 and 2010 are built in 2010 and retire in 2033."""
    merged = merge(vintage_record, aggregation)
    onwind = merged.generators[merged.generators["carrier"] == "onwind"]
    columns = ["bus", "build_year", "lifetime", "p_nom"]

    assert dict(zip(onwind.index, onwind[columns].itertuples(index=False), strict=True)) == expected


@pytest.mark.parametrize("builder", ["new_multi_period_network", "new_single_period_network"])
def test_merged_existing_assets_that_never_retire_keep_an_infinite_lifetime(
    builder, store_revision, request
):
    """Merged, `on_a` and `on_b` are built in their later build year, as PyPSA-Eur merges
    existing hydro plants and batteries."""
    n = request.getfixturevalue(builder)()
    n.add(
        "Generator",
        ["on_a", "on_b"],
        bus="bus",
        carrier="onwind",
        p_nom=10.0,
        build_year=[2000, 2010],
        lifetime=np.inf,
        asset_status="existing",
    )
    rev = store_revision(n, "lifetimes")
    merged = aggregate_network(to_network(rev), rev, CARRIERS)

    assert merged.generators.loc["on_a", ["build_year", "lifetime"]].tolist() == [2010, np.inf]
    assert "on_b" not in merged.generators.index


STAGGERED = pd.DataFrame(
    {"build_year": [2025, 2045], "lifetime": [30.0, 10.0], "p_nom": [10.0, 20.0]},
    index=pd.Index(["on_x", "on_y"]),
)
"""Existing onwind units both last active in 2050: `on_x` first in 2030, `on_y` in 2050."""


@pytest.fixture(scope="module")
def staggered_record(module_store, new_multi_period_network) -> Revision:
    n = new_multi_period_network()
    n.add("Generator", STAGGERED.index, bus="bus", carrier="onwind", **STAGGERED)
    n.generators.loc[STAGGERED.index, "asset_status"] = "existing"
    return module_store(n, "staggered")


def test_existing_assets_first_active_in_different_periods_stay_apart(staggered_record, merge):
    merged = merge(staggered_record, CARRIERS)

    assert merged.generators.loc[STAGGERED.index, "p_nom"].tolist() == [10.0, 20.0]


def test_merging_keeps_candidates_apart_from_existing_assets_of_their_cohort(store_revision):
    """`gas_c` is a candidate of the cohort of the existing `gas_old`, PyPSA's default one."""
    n = new_zoned_network()
    n.add("Generator", "gas_old", bus="c", carrier="gas", p_nom=50.0)
    n.generators.loc["gas_old", "asset_status"] = "existing"
    rev = store_revision(n, "mixed")
    merged = aggregate_network(to_network(rev), rev, SPATIAL)
    gas = merged.generators[merged.generators["carrier"] == "gas"]

    assert gas[["p_nom_extendable", "p_nom"]].to_dict("index") == {
        "gas_c": {"p_nom_extendable": True, "p_nom": 0.0},
        "gas_old": {"p_nom_extendable": False, "p_nom": 50.0},
    }


@pytest.mark.parametrize(
    ("statuses", "expected"),
    [
        pytest.param(("existing", "estimate"), "existing", id="existing-wins"),
        pytest.param(("estimate", "estimate"), "estimate", id="agreed"),
        pytest.param(("estimate", "planned"), "existing", id="other-statuses-differ"),
    ],
)
def test_merged_status_is_existing_if_any_member_is_set_and_not_a_candidate(
    statuses, expected, store_revision, new_multi_period_network
):
    """`on_a` and `on_b` merge, so the merged asset takes the status of the two."""
    n = _vintage_network(new_multi_period_network)
    n.generators.loc[["on_a", "on_b"], "asset_status"] = statuses
    rev = store_revision(n, "statuses")
    merged = aggregate_network(to_network(rev), rev, CARRIERS)

    assert merged.generators.loc["on_a", "asset_status"] == expected


def test_merging_by_bus_keeps_line_cohorts_apart(zoned_record, build):
    n = build(zoned_record)
    n.lines.loc["db", "build_year"] = 2025
    merged = aggregate_network(n, zoned_record, ZONES)

    assert merged.lines["build_year"].to_dict() == {"ac": 0, "db": 2025}


@pytest.fixture(scope="module")
def single_period_record(module_store, new_single_period_network) -> Revision:
    return module_store(new_single_period_network(), "single")


@pytest.mark.parametrize(
    ("aggregation", "match"),
    [
        (ZONES, "no bus property 'zone'"),
        (Aggregation(entity="zone"), "no entity property 'zone'"),
    ],
)
def test_merging_needs_its_property(aggregation, match, single_period_record, build):
    with pytest.raises(ValueError, match=match):
        aggregate_network(build(single_period_record), single_period_record, aggregation)


def _drop_status(n: pypsa.Network) -> None:
    for c in n.components[ASSETS]:
        c.static.drop(columns="asset_status", inplace=True)


def _unset_status(n: pypsa.Network) -> None:
    n.generators.loc["gas_d", "asset_status"] = np.nan


@pytest.mark.parametrize(
    ("unset", "match"),
    [
        (_drop_status, "entity property 'asset_status', which entity agg"),
        (_unset_status, r"entity.asset_status is not set for \['gas_d'\]"),
    ],
)
def test_merging_by_entity_needs_the_asset_status(unset, match, store_revision):
    n = new_zoned_network()
    unset(n)
    rev = store_revision(n, "statusless")
    with pytest.raises(ValueError, match=match):
        aggregate_network(to_network(rev), rev, CARRIERS)


HYDRO_ATTRIBUTES = {
    "p_nom_min": [1.0, 2.0],
    "p_nom_max": [20.0, 40.0],
    "p_min_pu": [0.1, 0.3],
    "marginal_cost": [4.0, 8.0],
    "efficiency": [0.4, 0.6],
    "ramp_limit_up": [0.5, 0.8],
    "ramp_limit_down": [0.9, 0.3],
    "ramp_limit_start_up": [0.2, 0.6],
    "ramp_limit_shut_down": [0.1, 0.5],
    "capital_cost": [2.0, 6.0],
    "committable": [False, True],
    "build_year": [2010, 2020],
    "lifetime": [25.0, 40.0],
}
"""Attributes of the existing hydro plants, which merge into `hydro_a`."""

HYDRO_P_MAX_PU = np.array([[0.2, 0.6], [0.4, 0.8], [1.0, 0.0], [0.0, 1.0], [0.5, 0.5], [0.8, 0.4]])
"""Availability of the existing hydro plants at each snapshot."""

BATTERY_ATTRIBUTES = {
    "p_nom_extendable": False,
    "max_hours": [2.0, 6.0],
    "asset_status": "existing",
}
"""Attributes of the batteries, made existing, which merge into `bat_a`."""


@pytest.fixture(scope="module")
def hydro_record(module_store) -> Revision:
    """Store the zoned network with hydro plants of `HYDRO_ATTRIBUTES` and existing batteries."""
    n = new_zoned_network()
    for attr, values in HYDRO_ATTRIBUTES.items():
        n.generators.loc[HYDRO, attr] = values
    n.generators_t.p_max_pu[HYDRO] = HYDRO_P_MAX_PU
    for attr, values in BATTERY_ATTRIBUTES.items():
        n.storage_units.loc[BATTERIES, attr] = values
    return module_store(n, "hydro")


@pytest.fixture(scope="module")
def merge_hydro(hydro_record, build) -> Callable[[tuple], pypsa.Network]:
    """Return a function that merges the hydro network with hydro plants and batteries of
    `p_nom`, once."""
    merged: dict[tuple, pypsa.Network] = {}

    def merge_once(p_nom: tuple) -> pypsa.Network:
        if p_nom not in merged:
            n = build(hydro_record)
            n.generators.loc[HYDRO, "p_nom"] = p_nom
            n.storage_units.loc[BATTERIES, "p_nom"] = p_nom
            merged[p_nom] = aggregate_network(n, hydro_record, SPATIAL)
        return merged[p_nom]

    return merge_once


@pytest.mark.parametrize(
    ("p_nom", "attr", "expected"),
    [
        pytest.param((10.0, 30.0), "p_nom", 40.0, id="sum-p_nom"),
        pytest.param((10.0, 30.0), "capital_cost", 5.0, id="weighted-capital_cost"),
        pytest.param((0.0, 0.0), "capital_cost", 4.0, id="uniform-capital_cost"),
        pytest.param((10.0, 30.0), "p_nom_min", 3.0, id="sum-p_nom_min"),
        pytest.param((10.0, 30.0), "p_nom_max", 60.0, id="sum-p_nom_max"),
        pytest.param((10.0, 30.0), "p_min_pu", 0.25, id="weighted-p_min_pu"),
        pytest.param((10.0, 30.0), "marginal_cost", 7.0, id="weighted-marginal_cost"),
        pytest.param((10.0, 30.0), "efficiency", 0.55, id="weighted-efficiency"),
        pytest.param((0.0, 0.0), "marginal_cost", 6.0, id="uniform-marginal_cost"),
        pytest.param((0.0, 0.0), "efficiency", 0.5, id="uniform-efficiency"),
        pytest.param((10.0, 30.0), "ramp_limit_up", 0.8, id="max-ramp_limit_up"),
        pytest.param((10.0, 30.0), "ramp_limit_down", 0.9, id="max-ramp_limit_down"),
        pytest.param((10.0, 30.0), "ramp_limit_start_up", 0.4, id="mean-ramp_limit_start_up"),
        pytest.param((10.0, 30.0), "ramp_limit_shut_down", 0.3, id="mean-ramp_limit_shut_down"),
        pytest.param((10.0, 30.0), "committable", True, id="any-committable"),
        pytest.param((10.0, 30.0), "build_year", 2020, id="last-build_year"),
        pytest.param((10.0, 30.0), "lifetime", 15.0, id="first-retirement-lifetime"),
    ],
)
def test_existing_assets_merge_as_pypsa_eur_merges_power_plants(p_nom, attr, expected, merge_hydro):
    merged = merge_hydro(p_nom)

    assert list(merged.generators.index[merged.generators["carrier"] == "hydro"]) == ["hydro_a"]
    assert np.isclose(merged.generators.loc["hydro_a", attr], expected)


@pytest.mark.parametrize(
    ("p_nom", "shares"),
    [
        pytest.param((10.0, 30.0), [0.25, 0.75], id="weighted"),
        pytest.param((0.0, 0.0), [0.5, 0.5], id="uniform"),
    ],
)
def test_existing_assets_merge_series_and_storage_by_capacity(p_nom, shares, merge_hydro):
    merged = merge_hydro(p_nom)

    assert list(merged.storage_units.index) == ["bat_a"]
    assert np.isclose(merged.storage_units.loc["bat_a", "max_hours"], np.r_[2.0, 6.0] @ shares)
    np.testing.assert_allclose(merged.generators_t.p_max_pu["hydro_a"], HYDRO_P_MAX_PU @ shares)


def _active_existing(n: pypsa.Network, ctype: str) -> pd.DataFrame:
    """Return whether each existing asset of `ctype` in `n` is active in each period."""
    c = n.components[ctype]
    periods = n.investment_periods.tolist() or [None]
    active = pd.DataFrame({period: c.get_active_assets(period) for period in periods})
    return active[c.static["asset_status"] == "existing"]


def _existing_capacity(n: pypsa.Network, ctype: str, buses: pd.Series) -> pd.DataFrame:
    """Return the active capacity of the existing assets of `ctype` in `n` in each period,
    by zone and carrier."""
    active = _active_existing(n, ctype)
    static = n.components[ctype].static.loc[active.index]
    nominal = "e_nom" if ctype == "Store" else "p_nom"
    capacity = active.mul(static[nominal], axis=0)
    return capacity.groupby([static["bus"].map(buses), static["carrier"]]).sum()


def _existing_keys(n: pypsa.Network, ctype: str) -> pd.DataFrame:
    """Return the bus, carrier, resource class and first and last active periods of each
    existing asset of `ctype` in `n`."""
    active = _active_existing(n, ctype)
    static = n.components[ctype].static.loc[active.index]
    keys = static[static.columns.intersection(["bus", "carrier", "resource_class"])]
    return keys.assign(first=active.idxmax(axis=1), last=active.iloc[:, ::-1].idxmax(axis=1))


def _existing_network() -> pypsa.Network:
    """Build the zoned network with every asset existing and hydro plants of two cohorts."""
    n = set_status(new_zoned_network(), "existing")
    n.generators.loc[HYDRO, "build_year"] = [2010, 2020]
    return n


@pytest.fixture(scope="module")
def existing_record(module_store) -> Revision:
    return module_store(_existing_network(), "existing")


@pytest.mark.parametrize(
    ("record_name", "aggregation", "ctype"),
    [
        ("existing_record", SPATIAL, "Generator"),
        ("existing_record", SPATIAL, "StorageUnit"),
        ("existing_record", SPATIAL, "Store"),
        ("existing_record", CARRIERS, "Generator"),
        ("existing_record", CARRIERS, "StorageUnit"),
        ("existing_record", CARRIERS, "Store"),
        ("vintage_record", CARRIERS, "Generator"),
        ("vintage_record", BY_CARRIER, "Generator"),
        ("staggered_record", CARRIERS, "Generator"),
    ],
)
def test_merged_existing_assets_are_one_per_group_with_their_capacity_in_each_period(
    record_name, aggregation, ctype, request, build, merge
):
    rev = request.getfixturevalue(record_name)
    n = build(rev)
    buses = SpatialMaps.from_network(n, rev, aggregation).buses
    merged = merge(rev, aggregation)
    before = _existing_capacity(n, ctype, buses)
    after = _existing_capacity(merged, ctype, merged.buses.index.to_series())

    assert not _existing_keys(merged, ctype).duplicated().any()
    pd.testing.assert_frame_equal(after, before, check_index_type=False)


@pytest.fixture(scope="module")
def solved_vintages(vintage_record, build) -> tuple[pypsa.Network, pypsa.Network]:
    """Return the vintage network merged by carrier and solved over its periods, and the
    network with its buses and assets expanded."""
    n = build(vintage_record)
    n_c = aggregate_network(n, vintage_record, CARRIERS)
    optimize_network(n_c, PyPSAOptimizeSchema(), multi_investment_periods=True)
    return n_c, expand_network(n_c, n, vintage_record, CARRIERS)


def test_existing_assets_active_in_no_period_are_left_out_and_keep_their_capacity(
    solved_vintages,
):
    n_c, n = solved_vintages

    assert "on_f" not in n_c.generators.index
    assert n.generators.loc["on_f", "p_nom_opt"] == 60.0
    assert (n.generators_t.p["on_f"] == 0).all()


def test_merged_existing_capacity_and_flows_split_by_capacity(solved_vintages):
    n_c, n = solved_vintages
    flows = n.generators_t.p[["on_a", "on_b"]]

    assert n_c.generators_t.p["on_a"].abs().max() > 1
    np.testing.assert_allclose(n.generators.loc[["on_a", "on_b"], "p_nom_opt"], [10.0, 20.0])
    np.testing.assert_allclose(flows.sum(axis=1), n_c.generators_t.p["on_a"])
    np.testing.assert_allclose(2 * flows["on_a"], flows["on_b"])


@pytest.fixture(scope="module")
def solved_record(zoned_record, build) -> tuple[pypsa.Network, Revision]:
    """Return the zoned network merged by zone and carrier and solved, and the revision its
    expanded results are written to."""
    n = build(zoned_record)
    n_c = aggregate_network(n, zoned_record, SPATIAL)
    optimize_network(n_c, PyPSAOptimizeSchema(assign_all_duals=True))
    _, result = write_aggregated_results(n_c, n, zoned_record, SPATIAL, False)
    return n_c, result


@pytest.fixture(scope="module")
def solved(solved_record, build) -> tuple[pypsa.Network, pypsa.Network]:
    """Return the zoned network merged by zone and carrier and solved, and its expanded
    results, read back from the revision they are written to."""
    n_c, result = solved_record
    return n_c, build(result)


def test_results_written_from_a_merged_network_record_its_aggregation(solved_record):
    _, result = solved_record

    assert result.meta["playbook"]["aggregation"] == {"bus": "zone", "entity": "carrier"}


@pytest.mark.parametrize(
    ("ctype", "attr", "member", "representative", "source"),
    [
        ("Bus", "marginal_price", "b", "north AC", "marginal_price"),
        ("Bus", "marginal_price", "d", "south AC", "marginal_price"),
        ("Generator", "mu_upper", "solar_b", "solar_a", "mu_upper"),
        ("Line", "mu_upper", "ac", "ac", "mu_upper"),
        ("Line", "mu_upper", "db", "ac", "mu_lower"),
    ],
)
def test_merged_members_hold_the_duals_of_what_they_merged_into(
    ctype, attr, member, representative, source, solved
):
    """Line `db` runs against the line it merged into, so its upper bound is the lower one."""
    n_c, n = solved
    held = n_c.components[ctype].dynamic[source][representative]
    pd.testing.assert_series_equal(
        n.components[ctype].dynamic[attr][member], held, check_names=False
    )


def test_merged_line_flows_and_capacity_split_by_capacity(solved):
    n_c, n = solved
    flows = n.lines_t.p0
    built = n.lines.s_nom_opt

    assert flows["ac"].abs().max() > 1
    np.testing.assert_allclose(flows["ac"] - flows["db"], n_c.lines_t.p0["ac"])
    np.testing.assert_allclose(3 * flows["ac"], -flows["db"])
    np.testing.assert_allclose(built[["ac", "db"]], n_c.lines.s_nom_opt["ac"] * np.r_[0.25, 0.75])
    assert (built[["ab", "cd"]] == n.lines.s_nom[["ab", "cd"]]).all()


def test_moved_assets_keep_their_results(solved):
    n_c, n = solved
    moved = ["dc", "loop"]

    assert n_c.links.loc["loop", "bus0"] == n_c.links.loc["loop", "bus1"]
    pd.testing.assert_frame_equal(
        n_c.links.loc[moved, ["length", "capital_cost"]],
        n.links.loc[moved, ["length", "capital_cost"]],
        **UNTYPED,
    )
    pd.testing.assert_frame_equal(n.links_t.p0[moved], n_c.links_t.p0[moved], check_names=False)
    assert n.loads_t.p["load_d"].equals(n_c.loads_t.p["load_d"])


@pytest.mark.parametrize(
    ("ctype", "members", "shares"),
    [
        pytest.param("Generator", SOLAR, [0.25, 0.75], id="solar"),
        pytest.param("Generator", GAS, [0.5, 0.5], id="gas-unlimited"),
        pytest.param("Generator", HYDRO, [0.25, 0.75], id="hydro-fixed"),
        pytest.param("StorageUnit", BATTERIES, [0.25, 0.75], id="battery"),
    ],
)
def test_merged_capacity_splits_by_largest_capacity(ctype, members, shares, solved):
    n_c, n = solved
    total = n_c.components[ctype].static.loc[members[0], "p_nom_opt"]

    assert total > 1
    np.testing.assert_allclose(
        n.components[ctype].static.loc[members, "p_nom_opt"], total * np.r_[shares]
    )


@pytest.mark.parametrize(
    ("ctype", "members", "attr"),
    [
        ("Generator", SOLAR, "p"),
        ("Generator", GAS, "p"),
        ("Generator", HYDRO, "p"),
        ("StorageUnit", BATTERIES, "p"),
        ("StorageUnit", BATTERIES, "state_of_charge"),
        ("Load", LOADS, "p"),
    ],
)
def test_merged_flows_keep_the_total_of_what_they_merged_into(ctype, members, attr, solved):
    n_c, n = solved
    merged = n_c.components[ctype].dynamic[attr][members[0]]

    assert merged.abs().max() > 1
    np.testing.assert_allclose(n.components[ctype].dynamic[attr][members].sum(axis=1), merged)


@pytest.mark.parametrize("members", [SOLAR, HYDRO])
def test_merged_generation_stays_within_each_capacity(members, solved):
    _, n = solved
    generation = n.generators_t.p[members]
    p_max_pu = n.get_switchable_as_dense("Generator", "p_max_pu")[members]
    available = p_max_pu * n.generators.p_nom_opt[members]

    assert (generation <= available + 1e-6).all().all()
    assert (generation[available == 0].fillna(0) == 0).all().all()


def _vary(n: pypsa.Network) -> pypsa.Network:
    """Make gas of `n` existing and extendable at 30 and 10 MW, hydro committable and
    batteries of 10 and 2 hours."""
    n.generators.loc[GAS, ["p_nom", "asset_status"]] = [[30.0, "existing"], [10.0, "existing"]]
    n.generators.loc[HYDRO, "committable"] = True
    n.storage_units.loc[BATTERIES, "max_hours"] = [10.0, 2.0]
    return n


@pytest.fixture(scope="module")
def solved_variants(module_store, build) -> tuple[pypsa.Network, pypsa.Network]:
    """Return the zoned network, varied by `_vary`, merged by zone and carrier and solved,
    and its expanded results."""
    rev = module_store(_vary(new_zoned_network()), "variants")
    return _solve_expanded(build(rev), rev, SPATIAL)


def test_merged_existing_extendable_capacity_splits_by_capacity(solved_variants):
    n_c, n = solved_variants
    total = n_c.generators.loc["gas_c", "p_nom_opt"]

    assert total > 40.0
    np.testing.assert_allclose(n.generators.loc[GAS, "p_nom_opt"], total * np.r_[0.75, 0.25])


def test_merged_state_of_charge_splits_by_energy_capacity(solved_variants):
    """Of equal power shares, `bat_a` of 10 hours holds 0.625 of the energy, `bat_b` 0.375."""
    n_c, n = solved_variants
    merged = n_c.storage_units_t.state_of_charge["bat_a"]
    soc = n.storage_units_t.state_of_charge[BATTERIES]
    units = n.storage_units.loc[BATTERIES]

    assert merged.max() > 1
    np.testing.assert_allclose(soc, np.outer(merged, [0.625, 0.375]))
    assert (soc <= units["p_nom_opt"] * units["max_hours"] + 1e-6).all().all()


@pytest.mark.parametrize("attr", HELD)
def test_merged_members_hold_the_commitment_of_what_they_merged_into(attr, solved_variants):
    n_c, n = solved_variants
    held = n_c.components["Generator"].dynamic[attr]["hydro_a"]

    assert n_c.components["Generator"].dynamic["status"]["hydro_a"].any()
    for member in HYDRO:
        np.testing.assert_allclose(n.components["Generator"].dynamic[attr][member], held)


def test_merged_loads_draw_their_own_demand(solved):
    _, n = solved
    demand = n.get_switchable_as_dense("Load", "p_set")[LOADS]
    pd.testing.assert_frame_equal(n.loads_t.p[LOADS], demand, **UNTYPED)


def test_merged_loads_whose_demand_cancels_draw_their_own_demand(zoned_record, build):
    n = build(zoned_record)
    n.loads.loc["load_b", "p_set"] = -20.0
    _, expanded = _solve_expanded(n, zoned_record, SPATIAL)
    demand = expanded.get_switchable_as_dense("Load", "p_set")[LOADS]

    pd.testing.assert_frame_equal(expanded.loads_t.p[LOADS], demand, **UNTYPED)


ONWIND_COHORTS = pd.DataFrame(
    {"build_year": [2003, 2010, 1990], "p_nom": [10.0, 20.0, 60.0]},
    index=pd.Index(["on_a", "on_b", "on_f"]),
)
"""Existing onwind units at `a`: `on_a` and `on_b` active in 2030, `on_f` in no period."""

DROPPING = Aggregation(bus="zone", entity="carrier", ungrouped="drop")


def _every_split_network() -> pypsa.Network:
    """Build the parallel network over investment period 2030, varied by `_vary`, with line
    `ac2` beside `ac`, transformer `t` within north, stores without a carrier,
    `ONWIND_COHORTS`, the demand of `load_a` and `load_b` cancelling and `load_d` rising
    past what onwind and hydro supply, so batteries shift their surplus and gas runs."""
    n = new_parallel_network()
    n.add("Line", "ac2", bus0="a", bus1="c", s_nom=300.0, x=0.1, r=0.01, carrier="AC")
    n.add("Bus", "e", carrier="AC")
    n.buses.loc["e", "zone"] = "north"
    n.add("Transformer", "t", bus0="a", bus1="e", s_nom=100.0, x=0.1, carrier="AC")
    n.stores["carrier"] = ""
    n.add("Carrier", "onwind")
    n.add(
        "Generator",
        ONWIND_COHORTS.index,
        bus="a",
        carrier="onwind",
        lifetime=30.0,
        **ONWIND_COHORTS,
    )
    n.loads.loc["load_b", "p_set"] = -20.0
    n.loads_t.p_set = pd.DataFrame({"load_d": [20.0] * 3 + [160.0] * 3}, n.snapshots)
    n.set_investment_periods([2030])
    return _vary(set_status(n))


@pytest.fixture(scope="module")
def written_splits(module_store, build) -> tuple[pypsa.Network, pypsa.Network, Revision]:
    """Return the expanded results of `_every_split_network` merged by `DROPPING` and solved
    over its periods, those results read back and the revision they are written to."""
    rev = module_store(_every_split_network(), "every_split")
    n = build(rev)
    n_c = aggregate_network(n, rev, DROPPING)
    optimize_network(n_c, PyPSAOptimizeSchema(), multi_investment_periods=True)
    expanded, result = write_aggregated_results(n_c, n, rev, DROPPING, True)
    return expanded, build(result), result


PORT_FLOWS = {"p0": "p", "p1": "p"}
"""The result a record holds the flow at each port of a branch under."""


def _results(n: pypsa.Network, ctype: str, members: list[str], attr: str) -> pd.DataFrame:
    c = n.components[ctype]
    return c.static.loc[members, [attr]] if attr.endswith("_opt") else c.dynamic[attr][members]


@pytest.mark.parametrize(
    ("ctype", "members", "attrs", "zeros"),
    [
        pytest.param(
            "Transformer", ["t"], ["s_nom_opt", "p0", "p1"], ["p0", "p1"], id="transformers"
        ),
        pytest.param(
            "Store",
            ["st_c", "st_d"],
            ["e_nom_opt", "p", "e"],
            ["e_nom_opt", "p", "e"],
            id="one-ports",
        ),
        pytest.param("Line", ["ac", "ac2", "db"], ["s_nom_opt", "p0"], [], id="parallel-lines"),
        pytest.param("Generator", ["on_a", "on_b"], ["p_nom_opt", "p"], [], id="vintages"),
        pytest.param("Generator", ["on_f"], ["p"], ["p"], id="vintages-left-out"),
        pytest.param("Generator", GAS, ["p_nom_opt", "p"], [], id="variants-gas"),
        pytest.param("Generator", HYDRO, HELD, ["start_up", "shut_down"], id="variants-hydro"),
        pytest.param("StorageUnit", BATTERIES, ["state_of_charge"], [], id="variants-battery"),
        pytest.param("Load", LOADS, ["p"], [], id="cancelling-loads"),
    ],
)
def test_split_results_are_written_as_expanded(ctype, members, attrs, zeros, written_splits):
    expanded, written, result = written_splits
    for attr in attrs:
        entities = set(_entities(series_frame(result.record, PORT_FLOWS.get(attr, attr))))
        assert entities.issuperset(members), f"{ctype} {attr} of {members} is written"
        values = _results(expanded, ctype, members, attr)
        assert attr in zeros or np.abs(values.to_numpy()).max() > 0.5, (
            f"{ctype} {attr} of {members} is expanded to more than zero"
        )
        np.testing.assert_allclose(
            _results(written, ctype, members, attr),
            values,
            err_msg=f"{ctype} {attr} of {members} is read back as `expand_network` split it",
        )


def test_existing_assets_active_in_no_period_have_no_capacity_written(written_splits):
    _, _, result = written_splits
    written = set(_entities(series_frame(result.record, "p_nom_opt")))
    assert "on_f" not in written, "a unit retired before the first period has no capacity written"


LAND_USE = pd.DataFrame(
    {
        "bus": ["b", "a", "c", "d", ""],
        "carrier_attribute": ["solar", "solar", "gas", "gas", "solar"],
        "constant": [20.0, 40.0, 100.0, 200.0, 1000.0],
    },
    index=pd.Index(
        ["land_use solar b", "land_use solar a", "land_use gas c", "land_use gas d", "solar"]
    ),
)
"""Limits on the extendable capacity of a carrier at a bus, as PyPSA-Eur names its land-use
limits, and one at no bus."""

POTENTIALS = pd.DataFrame(
    {
        "p_nom_max": [10.0, 20.0, 40.0, np.inf, 50.0, 60.0, 70.0],
        "resource_class": [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0],
    },
    index=pd.Index(
        [
            "gen-2030",
            "gen-2030-bus2",
            "gen-2040",
            "gen-2040-bus2",
            "gen-2050",
            "gen-2050-bus2",
            "gen-2050-rc1",
        ]
    ),
)
"""The potentials of the gas candidates at `bus` and `bus2`, one each per period, and at
`bus` of another resource class in 2050. `gen-2040-bus2` has none."""

PERIOD_LIMITS = pd.DataFrame(
    [
        ("bus", 2030, 10.0),
        ("bus2", 2030, 20.0),
        ("bus", 2040, 40.0),
        ("bus", 2050, 50.0),
        ("bus2", 2050, 60.0),
    ],
    columns=["bus", "investment_period", "constant"],
)
PERIOD_LIMITS.index = (
    "land_use gas " + PERIOD_LIMITS["bus"] + " " + PERIOD_LIMITS["investment_period"].astype(str)
)
"""The land-use limits at each bus per period, none at `bus2` in 2040."""


@pytest.fixture(scope="module")
def land_use_record(module_store, new_multi_period_network) -> Revision:
    """Store the network of two buses and three periods with `POTENTIALS`, `PERIOD_LIMITS`
    and a CO2 limit at no bus."""
    n = _two_bus_periods_network(new_multi_period_network)
    n.add("Generator", "gen-2050-rc1", bus="bus", carrier="gas", build_year=2050, lifetime=30)
    n.generators.loc["gen-2050-rc1", ["p_nom_extendable", "asset_status"]] = [True, "candidate"]
    n.generators[POTENTIALS.columns] = POTENTIALS
    n.add("GlobalConstraint", PERIOD_LIMITS.index, carrier_attribute="gas", **PERIOD_LIMITS)
    n.global_constraints["type"] = "tech_capacity_expansion_limit"
    n.add("GlobalConstraint", "co2", type="primary_energy", constant=1000.0)
    n.global_constraints["sense"] = "<="
    return module_store(n, "land_use")


MERGED_LIMITS = {"land_use gas AC AC 2030": 30.0, "land_use gas AC AC 2050": 110.0}
"""The limits of `PERIOD_LIMITS` merged by bus, without 2040, where `bus2` has none."""


@pytest.mark.parametrize(
    ("aggregation", "expected"),
    [
        pytest.param(BY_CARRIER, MERGED_LIMITS, id="both"),
        pytest.param(Aggregation(bus="carrier"), MERGED_LIMITS, id="buses"),
        pytest.param(
            CARRIERS,
            PERIOD_LIMITS["constant"].to_dict(),
            id="entities",
        ),
    ],
)
def test_land_use_limits_of_merged_buses_add_up(aggregation, expected, land_use_record, merge):
    limits = merge(land_use_record, aggregation).global_constraints

    assert list(limits["constant"].items()) == [*expected.items(), ("co2", 1000.0)]
    located = limits.loc[list(expected), ["bus", "investment_period"]].itertuples(index=False)
    names = [f"land_use gas {bus} {period:.0f}" for bus, period in located]
    assert names == list(expected), "each limit is named after its merged bus"


def test_land_use_limits_without_a_period_add_up_the_tightest_of_each_bus(land_use_record, build):
    """PyPSA bounds the capacity of every period by each limit of a bus without a period."""
    n = build(land_use_record)
    n.global_constraints.loc[PERIOD_LIMITS.index, "investment_period"] = np.nan
    n_c = aggregate_network(n, land_use_record, BY_CARRIER)

    assert n_c.global_constraints["constant"].to_dict() == {
        "land_use gas AC AC 2030": 30.0,
        "co2": 1000.0,
    }


def _unlimited_network() -> pypsa.Network:
    """Build buses `a` and `b` of one zone, with demand of 30 MW at `a` met by gas at 100 or
    solar of capital cost 1, limited to 10 MW at `a` and unlimited at `b`."""
    n = pypsa.Network()
    n.set_snapshots(pd.date_range("2030-01-01", periods=1, freq="h"))
    n.add("Carrier", ["AC", "solar", "gas"])
    n.add("Bus", ["a", "b"], x=[0, 1], y=0, carrier="AC")
    n.buses["zone"] = "one"
    n.add("Line", "ab", bus0="a", bus1="b", x=0.1, s_nom=100.0, carrier="AC")
    n.add("Load", "load", bus="a", p_set=30.0)
    n.add("Generator", "gas_a", bus="a", carrier="gas", p_nom=100.0, marginal_cost=100.0)
    n.add(
        "Generator",
        ["solar_a", "solar_b"],
        bus=["a", "b"],
        carrier="solar",
        p_nom_extendable=True,
        p_nom_max=[10.0, np.inf],
        capital_cost=1.0,
    )
    _add_solar_limit(n, "land_use solar a 2030", "a", "<=", 10.0)
    return set_status(n)


def _add_solar_limit(n: pypsa.Network, name: str, bus: str, sense: str, constant: float) -> None:
    """Add to `n` a land-use limit of solar at `bus`."""
    n.add(
        "GlobalConstraint",
        name,
        type="tech_capacity_expansion_limit",
        bus=bus,
        carrier_attribute="solar",
        sense=sense,
        constant=constant,
    )


@pytest.fixture(scope="module")
def unlimited_record(module_store) -> Revision:
    return module_store(_unlimited_network(), "unlimited")


def test_buses_of_one_zone_merge_only_with_those_of_their_carrier(store_revision):
    n = _unlimited_network()
    n.add("Carrier", "H2")
    n.add("Bus", ["h2_a", "h2_b"], x=[0, 1], y=0, carrier="H2")
    n.buses["zone"] = "one"
    n.add("Link", "electrolysis", bus0="a", bus1="h2_a", p_nom=10.0, efficiency=0.7)
    n.add("Load", "h2_demand", bus="h2_b", p_set=5.0)
    rev = store_revision(n, "two_carriers")
    merged = aggregate_network(to_network(rev), rev, ZONES)

    assert merged.buses["carrier"].to_dict() == {"one AC": "AC", "one H2": "H2"}
    assert merged.links.loc["electrolysis", ["bus0", "bus1"]].tolist() == ["one AC", "one H2"]
    assert merged.loads.loc["h2_demand", "bus"] == "one H2"


def test_merged_buses_drop_a_land_use_limit_one_of_them_has_not(unlimited_record, build):
    """Bus `b` has no limit, so the merged bus has none, as solar has none at `b`."""
    n = build(unlimited_record)
    full = optimize_network(n.copy(), PyPSAOptimizeSchema())
    merged = optimize_network(
        aggregate_network(n, unlimited_record, SPATIAL), PyPSAOptimizeSchema()
    )

    assert merged.global_constraints.empty
    assert merged.objective == pytest.approx(full.objective) == pytest.approx(30.0)


@pytest.fixture(scope="module")
def ungrouped_solar_record(module_store) -> Revision:
    """Store the unlimited network with solar limited to 5 MW at `a`, and assets grouped by
    carrier but for `solar_b`, which has no group."""
    n = _unlimited_network()
    n.global_constraints.loc["land_use solar a 2030", "constant"] = 5.0
    n.generators["group"] = n.generators["carrier"].where(n.generators.index != "solar_b")
    return module_store(n, "dropped_solar_b")


@pytest.mark.parametrize("limit_at_b", [None, 20.0], ids=["unlimited-b", "limited-b"])
def test_land_use_limits_of_merged_buses_ignore_dropped_assets(
    limit_at_b, ungrouped_solar_record, build
):
    n = build(ungrouped_solar_record)
    if limit_at_b is not None:
        _add_solar_limit(n, "land_use solar b 2030", "b", "<=", limit_at_b)
    aggregation = Aggregation(bus="zone", entity="group", ungrouped="drop")
    merged = aggregate_network(n, ungrouped_solar_record, aggregation).global_constraints

    assert merged[["sense", "constant"]].values.tolist() == [["<=", 5.0]], (
        "only solar_a is left, so only its limit bounds the merged bus"
    )


@pytest.mark.parametrize(
    ("limits", "solar_at_b", "expected"),
    [
        ([("b", ">=", 20.0)], True, [(">=", 20.0)]),
        ([("b", "<=", 20.0)], False, [("<=", 10.0)]),
        ([("a", "<=", 20.0), ("b", "<=", 5.0)], True, [("<=", 15.0)]),
    ],
    ids=["lower-limit-leaves-upper-partial", "unbound-member-adds-nothing", "tightest-per-bus"],
)
def test_merged_land_use_limits_bound_what_their_members_did(
    limits, solar_at_b, expected, unlimited_record, build
):
    n = build(unlimited_record)
    if not solar_at_b:
        n.remove("Generator", "solar_b")
    for bus, sense, constant in limits:
        _add_solar_limit(n, f"land_use solar {bus} {sense} {constant}", bus, sense, constant)
    merged = aggregate_network(n, unlimited_record, SPATIAL).global_constraints
    assert list(zip(merged["sense"], merged["constant"], strict=True)) == expected


def test_land_use_limits_without_extendable_generators_are_dropped(land_use_record, build):
    n = build(land_use_record)
    n.generators["p_nom_extendable"] = False
    n_c = aggregate_network(n, land_use_record, CARRIERS)
    assert n_c.global_constraints.index.tolist() == ["co2"]


@pytest.fixture(scope="module")
def land_use_duals(land_use_record, build) -> pypsa.Network:
    """Return the land-use network with the duals of its limits merged by bus and carrier,
    expanded to every limit it states."""
    n = build(land_use_record)
    n_c = aggregate_network(n, land_use_record, BY_CARRIER)
    n_c.global_constraints["mu"] = pd.Series(
        {"land_use gas AC AC 2030": 3.0, "land_use gas AC AC 2050": 5.0, "co2": 7.0}
    )
    return expand_network(n_c, n, land_use_record, BY_CARRIER)


@pytest.mark.parametrize(
    ("member", "mu"),
    [
        ("land_use gas bus 2030", 3.0),
        ("land_use gas bus2 2030", 3.0),
        ("land_use gas bus 2040", 0.0),
        ("land_use gas bus 2050", 5.0),
        ("land_use gas bus2 2050", 5.0),
        ("co2", 7.0),
    ],
)
def test_land_use_limits_hold_the_dual_of_the_limit_stated_for_their_merged_bus(
    member, mu, land_use_duals
):
    """`land_use gas bus 2040` was dropped, as `bus2` has no limit in 2040, so it holds none."""
    assert land_use_duals.global_constraints.loc[member, "mu"] == mu


@pytest.fixture(scope="module")
def spaced_land_use(module_store, build) -> pd.Series:
    """Return how zones merge land-use limits per period at buses `BE0 0` and `BE0 1` in
    zone west, and at `BE0 10` alone in zone east, as PyPSA-Eur names them."""
    n = new_zoned_network()
    n.add("Bus", ["BE0 0", "BE0 1", "BE0 10"], carrier="AC")
    n.buses.loc[["BE0 0", "BE0 1", "BE0 10"], "zone"] = ["west", "west", "east"]
    limits = [("BE0 1", 2030), ("BE0 0", 2030), ("BE0 1", 2040), ("BE0 0", 2040), ("BE0 10", 2030)]
    names = [f"land_use solar {bus} {period}" for bus, period in limits]
    buses, periods = zip(*limits, strict=True)
    n.add(
        "GlobalConstraint",
        names,
        type="tech_capacity_expansion_limit",
        bus=list(buses),
        carrier_attribute="solar",
        investment_period=list(periods),
        constant=10.0,
    )
    rev = module_store(n, "spaced_land_use")
    return SpatialMaps.from_network(build(rev), rev, ZONES).constraints


@pytest.mark.parametrize(
    ("member", "merged"),
    [
        ("land_use solar BE0 1 2030", "land_use solar west AC 2030"),
        ("land_use solar BE0 0 2030", "land_use solar west AC 2030"),
        ("land_use solar BE0 1 2040", "land_use solar west AC 2040"),
        ("land_use solar BE0 0 2040", "land_use solar west AC 2040"),
        ("land_use solar BE0 10 2030", "land_use solar BE0 10 2030"),
    ],
)
def test_land_use_limits_merge_per_period_under_their_merged_bus(member, merged, spaced_land_use):
    assert spaced_land_use[member] == merged


@pytest.mark.parametrize(
    ("aggregation", "kind", "bus", "carrier", "expectation"),
    [
        pytest.param(
            ZONES,
            "operational_limit",
            "b",
            "solar",
            pytest.raises(NotImplementedError, match="'operational_limit'"),
            id="unknown-type-at-bus",
        ),
        pytest.param(
            ZONES,
            "primary_energy",
            "c",
            "solar",
            pytest.raises(NotImplementedError, match=r"\['limit'\]"),
            id="names-the-constraint",
        ),
        pytest.param(
            ZONES,
            "tech_capacity_expansion_limit",
            "b",
            "",
            pytest.raises(NotImplementedError, match=r"\['limit'\]"),
            id="limit-of-no-carrier",
        ),
        pytest.param(ZONES, "primary_energy", "", "solar", nullcontext(), id="at-no-bus"),
        pytest.param(CARRIERS, "operational_limit", "b", "solar", nullcontext(), id="by-carrier"),
    ],
)
def test_merging_by_bus_needs_a_rule_for_the_type_of_global_constraints_at_buses(
    aggregation, kind, bus, carrier, expectation, zoned_record, build
):
    n = build(zoned_record)
    n.add("GlobalConstraint", LAND_USE.index, type="tech_capacity_expansion_limit", **LAND_USE)
    n.add("GlobalConstraint", "limit", type=kind, bus=bus, carrier_attribute=carrier)

    with expectation:
        SpatialMaps.from_network(n, zoned_record, aggregation)


def test_merged_constraints_of_different_periods_keep_names_of_their_own(zoned_record, build):
    n = build(zoned_record)
    n.add(
        "GlobalConstraint",
        ["limit a", "limit b"],
        type="tech_capacity_expansion_limit",
        bus=["a", "b"],
        carrier_attribute="solar",
        investment_period=[2030, 2040],
    )
    maps = SpatialMaps.from_network(n, zoned_record, ZONES)

    assert maps.constraints[["limit a", "limit b"]].tolist() == ["limit a", "limit b"]


def _keys(rev: Revision, name: str) -> set[tuple]:
    """Return the labels of the rows of result `name` in `rev`, without their values."""
    frame = series_frame(rev.record, name)
    if "connection" in frame:
        frame["connection"] = frame["connection"].map(lambda c: tuple(c.values()))
    labels = frame.drop(columns=["value", "attribute", "breakpoint"], errors="ignore")
    return set(labels.itertuples(index=False))


def _imbalance(n: pypsa.Network, segments: np.ndarray) -> pd.Series:
    """Return the energy fed into all buses of `n` together over lossless lines, in each
    stretch of time of `segments`: 0 where the whole system balances.

    A time aggregation balances each stretch, not each snapshot within it.
    """
    fed = [n.components[c].dynamic["p"].sum(axis=1) for c in ["Generator", "StorageUnit", "Store"]]
    links = n.links_t.p0.sum(axis=1) + n.links_t.p1.sum(axis=1)
    power = sum(fed) - n.loads_t.p.sum(axis=1) - links
    return (power * n.snapshot_weightings["generators"]).groupby(segments).sum()


@pytest.mark.parametrize(
    ("record_name", "selection", "spatial", "n_hours"),
    [
        pytest.param("zoned_record", {}, {"bus": "zone", "entity": "carrier"}, 3, id="zoned"),
        pytest.param(
            "hrv_svn_aggregated",
            {"period": 2050},
            {"bus": "country", "entity": "technology_group"},
            720,
            marks=pytest.mark.slow,
            id="hrv-svn-aggregated",
        ),
    ],
)
def test_solving_by_every_aggregation_writes_results_as_solving_by_time_alone(
    record_name, selection, spatial, n_hours, request
):
    """The expanded results balance every bus over each stretch of time as the results of
    the time aggregation alone do."""
    rev = _run(
        TimePartition, {"name": "agg", "n_hours": n_hours}, request.getfixturevalue(record_name)
    )
    by_time = run_block(
        OvernightCapacityExpansion({"aggregation": {"snapshot": "agg"}}), rev, selection
    )
    merged = run_block(
        OvernightCapacityExpansion({"aggregation": {"snapshot": "agg", **spatial}}), rev, selection
    )

    assert merged.ancestry() == [*rev.ancestry(), merged.id]
    assert len(snapshot_frame(merged.record)) == len(to_network(rev).snapshots)
    for name in ["p", "marginal_price", "p_nom_opt", "s_nom_opt"]:
        assert _keys(merged, name) == _keys(by_time, name)
    expanded, alone = to_network(merged), to_network(by_time)
    segments = snapshot_frame(merged.record)["agg"].to_numpy()
    np.testing.assert_allclose(
        _imbalance(expanded, segments), _imbalance(alone, segments), rtol=1e-6, atol=1e-3
    )
    pd.testing.assert_frame_equal(expanded.loads_t.p, alone.loads_t.p, check_names=False)
