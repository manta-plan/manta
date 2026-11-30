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
    ("bus", "problems"), [("zone", []), ("busmap_5", ["expansion_overnight", "dispatch"])]
)
def test_aggregation_names_are_checked_against_the_record_and_the_time_partition(
    tuned_playbook, described, bus, problems, store_revision
):
    record = record_contents(store_revision(new_zoned_network(), "zoned"), [])
    aggregation = {"bus": bus, "entity": "carrier"}
    tuned = tuned_playbook(
        "cluster-expand-dispatch",
        {
            "expansion_overnight": {"aggregation": {**aggregation, "snapshot": "seg_730"}},
            "dispatch": {"aggregation": aggregation},
        },
    )
    playbook = described_only(tuned) if described else tuned
    issues = playbook.find_issues({}, record)
    assert [(issue.step_path, issue.setting_path) for issue in issues] == [
        ((step,), ("aggregation", "bus")) for step in problems
    ]
