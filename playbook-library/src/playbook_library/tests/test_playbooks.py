# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The playbooks that ship with the library, found, read and checked without PyPSA.

Anything driving Manta - the backend, a UI - lists playbooks from here, in an
environment that cannot import the blocks they name. So most tests here only read
documents, and check each playbook against the committed catalogue, the way the
backend does. The few that need the blocks themselves carry the pypsa marker.
"""

import pytest
from playbook.blocks import BlockSpec
from playbook.playbooks import Playbook, plan
from playbook.playbooks.planner import PlannedBlock, walk_planned

from playbook_library import library_catalogue
from playbook_library.playbooks import library_playbooks

SHIPPED_PLAYBOOKS = sorted(library_playbooks())


def described_only(playbook: Playbook) -> Playbook:
    """`playbook` with every block known only from the committed catalogue.

    That is all Manta's backend has, since it cannot import the blocks. Swapping each
    block for its catalogue entry makes it so here too, even where PyPSA is installed,
    so settings are checked against the blocks' JSON schemas, as the backend checks
    them.
    """
    catalogue = library_catalogue()
    return playbook.model_copy(
        update={
            "steps": [
                step.model_copy(update={"block": BlockSpec(catalogue.blocks[step.block.name])})
                for step in playbook.steps
            ]
        }
    )


@pytest.fixture
def as_the_backend_sees_it(tuned_playbook):
    """Build a shipped playbook with every block described only."""

    def build(name: str) -> Playbook:
        return described_only(tuned_playbook(name))

    return build


@pytest.mark.parametrize(
    ("name", "steps"),
    [
        ("expand", ["expansion_overnight", "expansion_myopic", "expansion_perfect"]),
        (
            "cluster-expand-dispatch",
            ["cluster", "expansion_overnight", "expansion_myopic", "dispatch"],
        ),
        ("cluster-expand-dispatch-period", ["cluster", "expansion", "dispatch"]),
    ],
)
def test_the_library_ships_the_playbook(name, steps):
    playbooks = library_playbooks()
    assert name in playbooks
    assert [step.id for step in playbooks[name].steps] == steps


@pytest.mark.parametrize("name", SHIPPED_PLAYBOOKS)
@pytest.mark.parametrize("inputs", [None, {}])
def test_a_shipped_playbook_has_no_issues_with_its_default_inputs(
    as_the_backend_sees_it, name, inputs
):
    assert as_the_backend_sees_it(name).find_issues(inputs) == []


@pytest.mark.pypsa
@pytest.mark.parametrize("name", SHIPPED_PLAYBOOKS)
def test_a_shipped_playbook_has_no_issues_with_its_default_inputs_where_its_blocks_import(
    tuned_playbook, name
):
    pytest.importorskip("pypsa", reason="checking with the blocks' own models means importing them")
    playbook = tuned_playbook(name)
    assert all(step.block.config_model() is not None for step in playbook.steps)
    assert playbook.find_issues({}) == []


SEGMENTS = {"name": "seg_730", "segments": 730, "n_hours": None}
HIGHS = {"solver_name": "highs"}


@pytest.mark.parametrize(
    ("name", "inputs", "settings"),
    [
        (
            "cluster-expand-dispatch",
            {},
            {
                "expansion_overnight": {"time_aggregation": None, "optimize_config": HIGHS},
                "dispatch": {
                    "time_aggregation": None,
                    "optimize_config": HIGHS,
                    "add_load_shedding": True,
                },
            },
        ),
        (
            "cluster-expand-dispatch",
            {"time_segments": 730},
            {
                "cluster": SEGMENTS,
                "expansion_overnight": {"time_aggregation": "seg_730", "optimize_config": HIGHS},
                "dispatch": {
                    "time_aggregation": None,
                    "optimize_config": HIGHS,
                    "add_load_shedding": True,
                },
            },
        ),
        (
            "cluster-expand-dispatch",
            {"expansion_mode": "myopic", "time_segments": 730},
            {
                "cluster": SEGMENTS,
                "expansion_myopic": {"time_aggregation": "seg_730", "optimize_config": HIGHS},
            },
        ),
        (
            "cluster-expand-dispatch-period",
            {},
            {
                "expansion": {"time_aggregation": None},
                "dispatch": {"time_aggregation": None, "add_load_shedding": True},
            },
        ),
        (
            "cluster-expand-dispatch-period",
            {"time_segments": 730},
            {
                "cluster": SEGMENTS,
                "expansion": {"time_aggregation": "seg_730"},
                "dispatch": {"time_aggregation": None, "add_load_shedding": True},
            },
        ),
    ],
)
def test_a_shipped_playbook_aggregates_time_only_by_the_segments_it_is_given(
    as_the_backend_sees_it, name, inputs, settings
):
    planned = plan(as_the_backend_sees_it(name), inputs)
    blocks = [step for step in walk_planned(planned) if isinstance(step, PlannedBlock)]
    assert {step.path[-1]: step.settings for step in blocks} == settings


@pytest.mark.parametrize(
    ("inputs", "member"), [({}, "2050"), ({"period": "2040"}, "2040"), ({"period": 2040}, "2040")]
)
def test_cluster_expand_dispatch_period_expands_and_dispatches_the_period_it_is_given(
    as_the_backend_sees_it, inputs, member
):
    playbook = as_the_backend_sees_it("cluster-expand-dispatch-period")
    planned = plan(playbook, {"time_segments": 730, **inputs})
    blocks = [step for step in walk_planned(planned) if isinstance(step, PlannedBlock)]
    selected = {"period": member}
    assert {step.path[-1]: step.select for step in blocks} == {
        "cluster": {},
        "expansion": selected,
        "dispatch": selected,
    }


@pytest.mark.parametrize("name", ["expand", "cluster-expand-dispatch"])
def test_the_myopic_branch_is_reported_as_missing_the_period(as_the_backend_sees_it, name):
    # Myopic expansion works one investment period at a time, so it needs that
    # dimension, but this playbook's data starts with `snapshot` alone and no step
    # before it adds one. Run anyway, the branch would quietly do nothing.
    issues = as_the_backend_sees_it(name).find_issues({"expansion_mode": "myopic"})
    assert [(i.kind, i.step_path) for i in issues] == [("dims", ("expansion_myopic",))]
    assert "needs the 'period' dimension" in issues[0].message


@pytest.mark.parametrize(
    ("inputs", "input_path"),
    [
        ({"expansion_mode": "perfect"}, ("expansion_mode",)),
        ({"solver_name": "cplex"}, ("solver_name",)),
    ],
)
def test_an_input_value_the_playbook_does_not_offer_is_reported(
    as_the_backend_sees_it, inputs, input_path
):
    issues = as_the_backend_sees_it("cluster-expand-dispatch").find_issues(inputs)
    assert [(i.kind, i.input_path) for i in issues] == [("inputs", input_path)]


@pytest.mark.pypsa
def test_a_rule_a_block_writes_in_code_is_only_checked_where_the_block_imports(tuned_playbook):
    # `rolling_horizon_dispatch` needs `overlap_hours` below `horizon_hours`: a rule
    # written in Python, which its JSON schema cannot carry. So the backend, knowing the
    # block only from the catalogue, lets this through; the block refuses it when it runs.
    pytest.importorskip("pypsa", reason="checking with the blocks' own models means importing them")
    settings = {"dispatch": {"optimize_config": {"horizon_hours": 24, "overlap_hours": 24}}}
    tuned = tuned_playbook("cluster-expand-dispatch", settings)

    assert described_only(tuned).find_issues({}) == []

    issues = tuned.find_issues({})
    assert [(i.kind, i.step_path) for i in issues] == [("config", ("dispatch",))]
