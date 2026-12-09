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
from playbook.playbooks import Playbook, PlaybookHasIssuesError, plan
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
    """Build a shipped playbook with its default settings and every block described only."""

    def build(name: str) -> Playbook:
        return described_only(tuned_playbook(name))

    return build


EXPANSIONS = ["expansion_overnight", "expansion_myopic", "expansion_perfect"]


def test_the_library_ships_two_playbooks_that_start_by_clustering():
    steps = {name: [step.id for step in p.doc.steps] for name, p in library_playbooks().items()}
    assert steps == {
        "capacity-expansion": ["cluster", *EXPANSIONS],
        "capacity-expansion-plus-dispatch": ["cluster", *EXPANSIONS, "dispatch"],
    }


SEG_730 = {"name": "seg_730", "segments": 730}
COUNTRIES_AND_GROUPS = {"bus": "country", "entity": "technology_group"}
SEG_730_COUNTRIES_AND_GROUPS = {"snapshot": "seg_730", **COUNTRIES_AND_GROUPS}
HIGHS = {"solver_name": "highs"}
EXPANSION_MODES = ["overnight", "myopic", "perfect"]
HIPO = {"solver_options": {"solver": "hipo"}}
IPX = {"solver_options": {"solver": "ipx", "run_crossover": "on"}}
SIMPLEX = {"solver_options": {"solver": "simplex"}}
EXPANSION_SOLVERS = {"overnight": HIPO, "myopic": IPX, "perfect": HIPO}


@pytest.mark.parametrize(
    ("name", "default_settings"),
    [
        (
            "capacity-expansion",
            {
                "expansion_overnight": {"optimize_config": HIPO},
                "expansion_myopic": {"optimize_config": IPX},
                "expansion_perfect": {"optimize_config": HIPO},
            },
        ),
        (
            "capacity-expansion-plus-dispatch",
            {
                "expansion_overnight": {"optimize_config": HIPO},
                "expansion_myopic": {"optimize_config": IPX},
                "expansion_perfect": {"optimize_config": HIPO},
                "dispatch": {
                    "preparation": {"load_shedding": {}},
                    "optimize_config": {"horizon": 168, "overlap": 24, **SIMPLEX},
                },
            },
        ),
    ],
)
def test_a_shipped_playbook_comes_with_its_default_settings(name, default_settings):
    assert library_playbooks()[name].default_settings == default_settings


@pytest.mark.parametrize("name", SHIPPED_PLAYBOOKS)
@pytest.mark.parametrize("inputs", [None, {}])
def test_a_shipped_playbook_has_no_issues_with_its_default_settings(
    as_the_backend_sees_it, name, inputs
):
    assert as_the_backend_sees_it(name).find_issues(inputs) == []


@pytest.mark.pypsa
@pytest.mark.parametrize("name", SHIPPED_PLAYBOOKS)
def test_a_shipped_playbook_has_no_issues_with_its_default_settings_where_its_blocks_import(
    tuned_playbook, name
):
    pytest.importorskip("pypsa", reason="checking with the blocks' own models means importing them")
    playbook = tuned_playbook(name)
    assert all(step.block.config_model() is not None for step in playbook.steps)
    assert playbook.find_issues({}) == []


def planned_settings(playbook: Playbook, inputs: dict[str, object]) -> dict[str, dict]:
    """The settings of each block that runs with `inputs`, by step id."""
    blocks = [
        step for step in walk_planned(plan(playbook, inputs)) if isinstance(step, PlannedBlock)
    ]
    return {step.path[-1]: step.settings for step in blocks}


@pytest.mark.parametrize("mode", EXPANSION_MODES)
def test_capacity_expansion_plans_an_expansion_of_730_segments_countries_and_technology_groups(
    as_the_backend_sees_it, mode
):
    playbook = as_the_backend_sees_it("capacity-expansion")
    assert planned_settings(playbook, {"expansion_mode": mode}) == {
        "cluster": SEG_730,
        f"expansion_{mode}": {
            "aggregation": SEG_730_COUNTRIES_AND_GROUPS,
            "optimize_config": EXPANSION_SOLVERS[mode],
        },
    }


@pytest.mark.parametrize("mode", EXPANSION_MODES)
@pytest.mark.parametrize(("inputs", "period"), [({}, 2050), ({"dispatch_period": 2040}, 2040)])
def test_capacity_expansion_plus_dispatch_dispatches_one_period_after_every_expansion_mode(
    as_the_backend_sees_it, mode, inputs, period
):
    playbook = as_the_backend_sees_it("capacity-expansion-plus-dispatch")
    assert planned_settings(playbook, {"expansion_mode": mode, **inputs}) == {
        "cluster": SEG_730,
        f"expansion_{mode}": {
            "aggregation": SEG_730_COUNTRIES_AND_GROUPS,
            "optimize_config": {**HIGHS, **EXPANSION_SOLVERS[mode]},
            **({"period": period} if mode == "overnight" else {}),
        },
        "dispatch": {
            "periods": [period],
            "aggregation": COUNTRIES_AND_GROUPS,
            "preparation": {"load_shedding": {}},
            "optimize_config": {**HIGHS, "horizon": 168, "overlap": 24, **SIMPLEX},
        },
    }


@pytest.mark.parametrize(
    ("settings", "setting_path"),
    [
        ({"expansion_overnight": {"period": 2030}}, ("period",)),
        (
            {"expansion_myopic": {"optimize_config": {"solver_name": "x"}}},
            ("optimize_config", "solver_name"),
        ),
        ({"dispatch": {"periods": [2030]}}, ("periods",)),
    ],
    ids=["period", "solver", "periods"],
)
def test_a_run_cannot_change_what_a_playbook_sets_from_an_input(
    tuned_playbook, settings, setting_path
):
    with pytest.raises(PlaybookHasIssuesError) as raised:
        tuned_playbook("capacity-expansion-plus-dispatch", settings)
    step = next(iter(settings))
    assert [(i.kind, i.step_path, i.setting_path) for i in raised.value.issues] == [
        ("config", (step,), setting_path)
    ]


@pytest.mark.parametrize("name", SHIPPED_PLAYBOOKS)
@pytest.mark.parametrize("mode", ["myopic", "perfect"])
def test_a_playbook_over_investment_periods_runs_any_expansion_mode(
    as_the_backend_sees_it, name, mode
):
    assert as_the_backend_sees_it(name).find_issues({"expansion_mode": mode}) == []


@pytest.mark.parametrize(
    ("inputs", "input_path"),
    [
        ({"expansion_mode": "greedy"}, ("expansion_mode",)),
        ({"solver_name": "cplex"}, ("solver_name",)),
    ],
)
def test_an_input_value_the_playbook_does_not_offer_is_reported(
    as_the_backend_sees_it, inputs, input_path
):
    issues = as_the_backend_sees_it("capacity-expansion-plus-dispatch").find_issues(inputs)
    assert [(i.kind, i.input_path) for i in issues] == [("inputs", input_path)]


@pytest.mark.pypsa
def test_a_rule_a_block_writes_in_code_is_only_checked_where_the_block_imports(tuned_playbook):
    # `time_partition` needs exactly one of `n_hours` and `segments`: a rule written in
    # Python, which its JSON schema cannot carry. So the backend, knowing the block
    # only from the catalogue, lets `n_hours` through beside the fixed `segments`; the
    # block refuses it when it runs.
    pytest.importorskip("pypsa", reason="checking with the blocks' own models means importing them")
    tuned = tuned_playbook("capacity-expansion-plus-dispatch", {"cluster": {"n_hours": 3}})

    assert described_only(tuned).find_issues({}) == []

    issues = tuned.find_issues({})
    assert [(i.kind, i.step_path) for i in issues] == [("config", ("cluster",))]
