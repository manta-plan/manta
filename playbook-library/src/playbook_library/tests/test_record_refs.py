# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Settings naming part of a record, checked against a stored toy network."""

import pytest

pytest.importorskip("pypsa", reason="reading a record needs datarecord")

from playbook.blocks import record_contents
from playbook.playbooks import coordinate_dims

from playbook_library.tests.networks import new_zoned_network
from playbook_library.tests.test_playbooks import described_only, rewritten


@pytest.mark.parametrize("described", [True, False], ids=["described", "imported"])
@pytest.mark.parametrize(
    ("bus", "problems"), [("zone", []), ("country", ["expansion_overnight", "dispatch"])]
)
def test_aggregation_names_are_checked_against_the_record_and_the_time_partition(
    described, bus, problems, store_revision
):
    aggregation = {"aggregation": {"bus": bus, "entity": "carrier"}}
    written = rewritten(
        "capacity-expansion-plus-dispatch",
        {"expansion_overnight": aggregation, "dispatch": aggregation},
    )
    playbook = described_only(written) if described else written
    rev = store_revision(new_zoned_network(), "zoned")
    record = record_contents(rev, coordinate_dims(playbook))
    issues = playbook.find_issues({}, record)
    assert [(i.step_path, i.setting_path) for i in issues if i.kind == "settings"] == [
        ((step,), ("aggregation", "bus")) for step in problems
    ]


def test_selecting_a_period_of_a_record_without_periods_is_an_issue_of_each_step(store_revision):
    playbook = rewritten("capacity-expansion-plus-dispatch", {})
    rev = store_revision(new_zoned_network(), "zoned")
    issues = playbook.find_issues({}, record_contents(rev, coordinate_dims(playbook)))
    assert [(i.code, i.step_path) for i in issues if i.kind == "dims"] == [
        ("dims.dim_missing", (step,)) for step in ("expansion_overnight", "dispatch")
    ]


@pytest.mark.parametrize("name", ["timestep", "period"])
def test_a_time_partition_cannot_take_a_name_a_snapshot_uses(
    name, store_revision, new_multi_period_network
):
    playbook = described_only(rewritten("capacity-expansion", {"cluster": {"name": name}}))
    rev = store_revision(new_multi_period_network(), "record")
    issues = playbook.find_issues({}, record_contents(rev, coordinate_dims(playbook)))
    assert ("cluster",) in [i.step_path for i in issues if i.setting_path == ("name",)]


MULTI, SINGLE = "new_multi_period_network", "new_single_period_network"


@pytest.mark.parametrize(
    ("builder", "dim", "example"),
    [
        (MULTI, "period", 2050),
        (MULTI, "port", 0),
        (MULTI, "bus", "bus"),
        (SINGLE, "timestep", "2030-01-01T00:00:00"),
    ],
)
def test_coordinates_keep_their_type_and_dates_are_iso_text(
    request, store_revision, builder, dim, example
):
    rev = store_revision(request.getfixturevalue(builder)(), "record")
    assert example in record_contents(rev, [dim]).coordinates[dim]


def test_a_dimension_without_single_labels_has_no_coordinates(
    store_revision, new_multi_period_network
):
    rev = store_revision(new_multi_period_network(), "record")
    contents = record_contents(rev, ["snapshot", "not_a_dimension"])
    assert contents.coordinates == {}
    assert contents.dims["snapshot"] == "struct"
    assert contents.dims["period"] == "bigint"
