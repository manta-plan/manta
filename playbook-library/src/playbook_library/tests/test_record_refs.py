# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Settings naming part of a record, checked against a stored toy network."""

import pytest

pytest.importorskip("pypsa", reason="reading a record needs datarecord")

from playbook_library.datarecord_helpers import record_contents
from playbook_library.tests.networks import new_zoned_network
from playbook_library.tests.test_playbooks import described_only


@pytest.mark.parametrize("described", [True, False], ids=["described", "imported"])
@pytest.mark.parametrize(
    ("bus", "problems"), [("zone", []), ("country", ["expansion_overnight", "dispatch"])]
)
def test_aggregation_names_are_checked_against_the_record_and_the_time_partition(
    tuned_playbook, described, bus, problems, store_revision
):
    record = record_contents(store_revision(new_zoned_network(), "zoned"), [])
    aggregation = {"bus": bus, "entity": "carrier"}
    tuned = tuned_playbook(
        "capacity-expansion-plus-dispatch",
        {
            "expansion_overnight": {"aggregation": aggregation},
            "dispatch": {"aggregation": aggregation},
        },
    )
    playbook = described_only(tuned) if described else tuned
    issues = playbook.find_issues({}, record)
    assert [(issue.step_path, issue.setting_path) for issue in issues] == [
        ((step,), ("aggregation", "bus")) for step in problems
    ]


MULTI, SINGLE = "new_multi_period_network", "new_single_period_network"


@pytest.mark.parametrize(
    ("builder", "dim", "example"),
    [
        (MULTI, "period", "2050"),
        (MULTI, "port", "0"),
        (MULTI, "bus", "bus"),
        (SINGLE, "timestep", "2030-01-01 00:00:00"),
    ],
)
def test_single_part_coordinates_are_read_as_text(request, store_revision, builder, dim, example):
    rev = store_revision(request.getfixturevalue(builder)(), "record")
    assert example in record_contents(rev, [dim]).coordinates[dim]


@pytest.mark.parametrize("builder", [MULTI, SINGLE], ids=["multi-period", "single-period"])
def test_multi_part_coordinates_are_refused(request, store_revision, builder):
    rev = store_revision(request.getfixturevalue(builder)(), "record")
    with pytest.raises(TypeError, match="'snapshot' has coordinates like"):
        record_contents(rev, ["snapshot"])
