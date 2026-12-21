# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Working out what a playbook will run from its input values, before any data is read."""

import pytest

from playbook.playbooks.issues import PlaybookHasIssuesError
from playbook.playbooks.planner import (
    PlannedBlock,
    PlannedGroup,
    expression_inputs,
    plan,
    walk_planned,
)


def paths(planned: PlannedGroup) -> list[tuple[str, ...]]:
    return [step.path for step in walk_planned(planned)][1:]


def blocks(planned: PlannedGroup) -> dict[str, PlannedBlock]:
    return {
        "/".join(step.path): step
        for step in walk_planned(planned)
        if isinstance(step, PlannedBlock)
    }


def test_settings_are_worked_out_from_the_inputs(capacity_expansion):
    planned = blocks(
        plan(
            capacity_expansion,
            {"snapshot": "resampled", "bus": "busmap_country", "solver": "gurobi"},
        )
    )
    assert planned["partition"].settings == {
        "method": "resample",
        "resolution": "3h",
        "property": "resampled",
    }
    assert planned["expand"].settings == {
        "method": "overnight",
        "aggregation": {"snapshot": "resampled", "bus": "busmap_country"},
        "solver": "gurobi",
    }


def test_a_step_whose_if_is_false_is_removed(capacity_expansion):
    assert paths(plan(capacity_expansion, {})) == [("expand",)]


@pytest.mark.parametrize(
    ("inputs", "expected"),
    [
        (
            {"snapshot": "weekly"},
            {"partition": {"method": "resample", "resolution": "3h", "property": "seg_weekly"}},
        ),
        ({}, {}),
    ],
)
def test_a_with_takes_a_case_and_text_around_an_expression(
    build_playbook, spec_catalogue, inputs, expected
):
    pb = build_playbook(
        {
            "name": "x",
            "initial_data": {"dims": ["snapshot"]},
            "inputs": {"snapshot": {"type": "string"}},
            "steps": [
                {
                    "id": "partition",
                    "block": "timeseries_partitioning",
                    "if": "${{ inputs.snapshot || null }}",
                    "with": {
                        "method": "resample",
                        "resolution": "${{ case(inputs.snapshot == 'weekly', '3h', '1h') }}",
                        "property": "seg_${{ inputs.snapshot }}",
                    },
                }
            ],
        },
        spec_catalogue,
    )
    planned = {path: step.settings for path, step in blocks(plan(pb, inputs)).items()}
    assert planned == expected


def test_a_nested_playbook_becomes_a_group_of_its_steps_with_inherited_inputs(
    expand_and_dispatch,
):
    planned = plan(
        expand_and_dispatch,
        {"snapshot": "resampled", "resolution": "1h", "dispatch_resolution": "1d"},
    )
    assert paths(planned) == [
        ("plan",),
        ("plan", "partition"),
        ("plan", "expand"),
        ("partition_weekly",),
        ("dispatch",),
    ]
    settings = {path: step.settings for path, step in blocks(planned).items()}
    assert settings["plan/partition"]["resolution"] == "1h"
    assert settings["partition_weekly"]["resolution"] == "1d"
    assert blocks(planned)["dispatch"].select == {"period": 2050}


def test_with_sets_a_nested_playbooks_inputs(build_playbook, spec_catalogue):
    pb = build_playbook(
        {
            "name": "outer",
            "inputs": {"mode": {"type": "string", "default": "perfect"}},
            "steps": [
                {
                    "id": "plan",
                    "playbook": "capacity_expansion",
                    "with": {"expansion_method": "${{ inputs.mode }}", "solver": "gurobi"},
                }
            ],
        },
        spec_catalogue,
    )
    expand = blocks(plan(pb, {}))["plan/expand"]
    assert (expand.settings["method"], expand.settings["solver"]) == ("perfect", "gurobi")


def test_a_value_given_to_a_nested_playbook_is_checked_against_its_input(
    build_playbook, spec_catalogue
):
    pb = build_playbook(
        {
            "name": "outer",
            "steps": [
                {"id": "plan", "playbook": "capacity_expansion", "with": {"solver": "cplex"}}
            ],
        },
        spec_catalogue,
    )
    with pytest.raises(PlaybookHasIssuesError) as raised:
        plan(pb, {})
    [issue] = raised.value.issues
    assert (issue.kind, issue.step_path, issue.input_path) == ("inputs", ("plan",), ("solver",))


@pytest.mark.parametrize("period", [2040, "2040"])
def test_a_coordinate_selects_its_member_and_a_dict_entry_feeds_a_setting(
    build_playbook, spec_catalogue, period
):
    pb = build_playbook(
        {
            "name": "x",
            "initial_data": {"dims": ["snapshot", "period"]},
            "inputs": {
                "period": {"type": "coordinate", "dim": "period", "default": "2050"},
                "aggregate": {
                    "type": "dict",
                    "properties": {"bus": {"type": "string", "default": "busmap_country"}},
                },
            },
            "steps": [
                {
                    "id": "expand",
                    "block": "capacity_expansion",
                    "select": {"period": "${{ inputs.period }}"},
                    "with": {"aggregation": {"bus": "${{ inputs.aggregate.bus }}"}},
                }
            ],
        },
        spec_catalogue,
    )
    assert pb.find_issues({"period": period}) == []
    expand = blocks(plan(pb, {"period": period}))["expand"]
    assert (expand.select, expand.settings) == (
        {"period": period},
        {"aggregation": {"bus": "busmap_country"}},
    )


EXPAND_DISPATCH = {
    "name": "example-expand-dispatch-period",
    "initial_data": {"dims": ["snapshot", "period"]},
    "inputs": {
        "expansion_mode": {
            "type": "choice",
            "options": ["overnight", "myopic"],
            "default": "overnight",
        },
        "period": {
            "type": "coordinate",
            "dim": "period",
            "default": 2050,
            "if": "${{ inputs.expansion_mode == 'overnight' }}",
        },
        "segments": {"type": "integer", "default": 730, "minimum": 1, "maximum": 1000},
        "run_dispatch": {"type": "boolean", "default": True},
    },
    "steps": [
        {
            "id": "cluster",
            "block": "timeseries_partitioning",
            "with": {
                "method": "segments",
                "resolution": "${{ inputs.segments }}",
                "property": "seg_${{ inputs.segments }}",
            },
        },
        {
            "id": "expansion",
            "block": "capacity_expansion",
            "if": "${{ inputs.expansion_mode == 'overnight' }}",
            "select": {"period": "${{ inputs.period }}"},
            "with": {"aggregation": {"snapshot": "seg_${{ inputs.segments }}"}},
        },
        {
            "id": "dispatch",
            "block": "dispatch_optimisation",
            "if": "${{ inputs.run_dispatch }}",
        },
    ],
}


@pytest.mark.parametrize(
    ("inputs", "skipped", "steps"),
    [
        ({}, (), ["cluster", "expansion", "dispatch"]),
        ({"expansion_mode": "myopic", "period": 2030}, ("period",), ["cluster", "dispatch"]),
    ],
)
def test_the_plan_lists_the_inputs_whose_if_is_false(
    build_playbook, spec_catalogue, inputs, skipped, steps
):
    planned = plan(build_playbook(EXPAND_DISPATCH, spec_catalogue), inputs)
    assert planned.skipped_inputs == skipped
    assert list(blocks(planned)) == steps


def test_the_inputs_each_expression_in_a_with_reads_are_listed(build_playbook, spec_catalogue):
    assert expression_inputs(build_playbook(EXPAND_DISPATCH, spec_catalogue)) == {
        "cluster": {"resolution": ["segments"], "property": ["segments"]},
        "expansion": {"aggregation.snapshot": ["segments"]},
    }


def test_the_inputs_of_a_nested_expression_are_those_of_the_outer_playbook(
    build_playbook, spec_catalogue
):
    pb = build_playbook(
        {
            "name": "outer",
            "inputs": {"mode": {"type": "string", "default": "perfect"}},
            "steps": [
                {
                    "id": "plan",
                    "playbook": "capacity_expansion",
                    "inputs": "inherit",
                    "with": {"expansion_method": "${{ inputs.mode }}", "solver": "gurobi"},
                }
            ],
        },
        spec_catalogue,
    )
    assert expression_inputs(pb) == {
        "plan/partition": {"resolution": ["resolution"], "property": ["snapshot"]},
        "plan/expand": {
            "method": ["mode"],
            "aggregation.snapshot": ["snapshot"],
            "aggregation.bus": ["bus"],
            "solver": [],
        },
    }
