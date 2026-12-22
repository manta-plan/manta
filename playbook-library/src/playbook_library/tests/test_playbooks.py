# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The playbooks that ship with the library, found, read and checked without PyPSA.

An orchestrator, such as a web backend or a UI, lists playbooks from here, in an
environment that cannot import the blocks they name. So most tests here only read
documents, and check each playbook against the committed catalogue, the way the
backend does. The few that need the blocks themselves carry the pypsa marker.
"""

import pytest
from playbook.blocks import BlockSpec
from playbook.playbooks import (
    Playbook,
    PlaybookHasIssuesError,
    find_playbook_issues,
    plan,
    playbook_from_doc,
)
from playbook.playbooks.planner import PlannedBlock, walk_planned
from playbook.playbooks.syntax import BlockStepDoc, NumberItem

from playbook_library import library_catalogue
from playbook_library.playbooks import library_playbooks

SHIPPED_PLAYBOOKS = sorted(library_playbooks())


def described_only(playbook: Playbook) -> Playbook:
    """`playbook` with every block known only from the committed catalogue.

    That is all an orchestrator has, since it cannot import the blocks. Swapping each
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


def rewritten(name: str, withs: dict[str, dict]) -> Playbook:
    """Return the shipped playbook `name`, with the `with` of each step in `withs` updated.

    This can replace a value that is written out in `with`, which a run cannot do. If
    the new value is a mapping, it is merged into the existing one.
    """
    doc = library_playbooks()[name]
    steps = [_rewritten_step(step, withs.get(step.id, {})) for step in doc.steps]
    return playbook_from_doc(doc.model_copy(update={"steps": steps}), catalogue=library_catalogue())


def _rewritten_step(step: BlockStepDoc, update: dict) -> BlockStepDoc:
    with_ = dict(step.with_)
    for key, value in update.items():
        with_[key] = {**with_[key], **value} if isinstance(value, dict) else value
    return step.model_copy(update={"with_": with_})


@pytest.fixture
def as_the_backend_sees_it(tuned_playbook):
    """Build a shipped playbook with every block described only."""

    def build(name: str) -> Playbook:
        return described_only(tuned_playbook(name))

    return build


EXPANSIONS = ["expansion_overnight", "expansion_myopic", "expansion_perfect"]


def test_the_library_ships_two_playbooks_that_start_by_clustering():
    steps = {name: [step.id for step in doc.steps] for name, doc in library_playbooks().items()}
    assert steps == {
        "capacity-expansion": ["cluster", *EXPANSIONS],
        "capacity-expansion-plus-dispatch": ["cluster", *EXPANSIONS, "dispatch"],
    }


SEG_730 = {"name": "seg_730", "segments": 730}
SEGMENTS = {**SEG_730, "n_hours": None}
COUNTRIES_AND_GROUPS = {"bus": "country", "entity": "technology_group"}
SEG_730_COUNTRIES_AND_GROUPS = {"snapshot": "seg_730", **COUNTRIES_AND_GROUPS}
HIGHS = {"solver_name": "highs"}
EXPANSION_MODES = ["overnight", "myopic", "perfect"]
HIPO = {"solver_options": {"solver": "hipo"}}
IPX = {"solver_options": {"solver": "ipx", "run_crossover": "on"}}
SIMPLEX = {"solver_options": {"solver": "simplex"}}
EXPANSION_SOLVERS = {"overnight": HIPO, "myopic": IPX, "perfect": HIPO}
DISPATCH = {
    "aggregation": {"snapshot": None, **COUNTRIES_AND_GROUPS},
    "optimize_config": {**HIGHS, **SIMPLEX},
    "preparation": {"load_shedding": {}},
}


@pytest.mark.parametrize("name", SHIPPED_PLAYBOOKS)
@pytest.mark.parametrize("inputs", [None, {}])
def test_a_shipped_playbook_has_no_issues_with_its_default_inputs(
    as_the_backend_sees_it, name, inputs
):
    assert as_the_backend_sees_it(name).find_issues(inputs) == []


def _out_of_bounds() -> list[tuple[str, str, int | float, str]]:
    """Each value one past a bound of a shipped playbook's input, with the message it gives."""
    cases = []
    for name, doc in sorted(library_playbooks().items()):
        for input_name, spec in doc.inputs.items():
            if not isinstance(spec, NumberItem):
                continue
            if spec.minimum is not None:
                below = spec.minimum - 1
                cases.append(
                    (name, input_name, below, f"{below} is less than the minimum {spec.minimum}")
                )
            if spec.maximum is not None:
                above = spec.maximum + 1
                cases.append(
                    (name, input_name, above, f"{above} is greater than the maximum {spec.maximum}")
                )
    return cases


@pytest.mark.parametrize(("name", "input_name", "value", "message"), _out_of_bounds())
def test_a_shipped_playbook_refuses_an_input_out_of_its_bounds(
    as_the_backend_sees_it, name, input_name, value, message
):
    issues = as_the_backend_sees_it(name).find_issues({input_name: value})
    assert [(i.kind, i.input_path, i.message) for i in issues] == [
        ("inputs", (input_name,), message)
    ]


@pytest.mark.pypsa
@pytest.mark.parametrize("name", SHIPPED_PLAYBOOKS)
def test_a_shipped_playbook_has_no_issues_with_its_default_inputs_where_its_blocks_import(
    tuned_playbook, name
):
    pytest.importorskip("pypsa", reason="checking with the blocks' own models means importing them")
    playbook = tuned_playbook(name)
    assert all(step.block.config_model() is not None for step in playbook.steps)
    assert playbook.find_issues({}) == []


def planned_blocks(playbook: Playbook, inputs: dict[str, object]) -> list[PlannedBlock]:
    """The blocks that run with `inputs`."""
    planned = walk_planned(plan(playbook, inputs))
    return [step for step in planned if isinstance(step, PlannedBlock)]


def planned_settings(playbook: Playbook, inputs: dict[str, object]) -> dict[str, dict]:
    """The settings of each block that runs with `inputs`, by step id."""
    return {step.path[-1]: step.settings for step in planned_blocks(playbook, inputs)}


def planned_selects(playbook: Playbook, inputs: dict[str, object]) -> dict[str, dict]:
    """The members each block that runs with `inputs` is selected to, by step id."""
    return {step.path[-1]: step.select for step in planned_blocks(playbook, inputs)}


def overnight_select(mode: str, period: int | str) -> dict[str, int | str]:
    """The members that the step of expansion `mode` selects, given `period`."""
    return {"period": period} if mode == "overnight" else {}


@pytest.mark.parametrize("mode", EXPANSION_MODES)
def test_capacity_expansion_plans_an_expansion_of_730_segments_countries_and_technology_groups(
    as_the_backend_sees_it, mode
):
    playbook = as_the_backend_sees_it("capacity-expansion")
    assert planned_settings(playbook, {"expansion_mode": mode}) == {
        "cluster": SEGMENTS,
        f"expansion_{mode}": {
            "aggregation": SEG_730_COUNTRIES_AND_GROUPS,
            "optimize_config": EXPANSION_SOLVERS[mode],
        },
    }
    assert planned_selects(playbook, {"expansion_mode": mode}) == {
        "cluster": {},
        f"expansion_{mode}": overnight_select(mode, 2050),
    }


@pytest.mark.parametrize("mode", EXPANSION_MODES)
@pytest.mark.parametrize(
    ("inputs", "period"),
    [({}, 2050), ({"dispatch_period": 2040}, 2040), ({"dispatch_period": "2040"}, "2040")],
)
def test_capacity_expansion_plus_dispatch_dispatches_one_period_after_every_expansion_mode(
    as_the_backend_sees_it, mode, inputs, period
):
    playbook = as_the_backend_sees_it("capacity-expansion-plus-dispatch")
    inputs = {"expansion_mode": mode, **inputs}
    assert planned_settings(playbook, inputs) == {
        "cluster": SEGMENTS,
        f"expansion_{mode}": {
            "aggregation": SEG_730_COUNTRIES_AND_GROUPS,
            "optimize_config": {**HIGHS, **EXPANSION_SOLVERS[mode]},
        },
        "dispatch": DISPATCH,
    }
    assert planned_selects(playbook, inputs) == {
        "cluster": {},
        f"expansion_{mode}": overnight_select(mode, period),
        "dispatch": {"period": period},
    }


def test_capacity_expansion_selects_the_period_it_is_given_as_a_whole_number(
    as_the_backend_sees_it,
):
    playbook = as_the_backend_sees_it("capacity-expansion")
    inputs = {"expansion_mode": "overnight", "period": 2030}
    assert playbook.find_issues(inputs) == []
    assert planned_selects(playbook, inputs)["expansion_overnight"] == {"period": 2030}


@pytest.mark.parametrize(
    ("mode", "skipped"), [("overnight", ()), ("myopic", ("period",)), ("perfect", ("period",))]
)
def test_capacity_expansion_skips_the_period_unless_the_expansion_is_overnight(
    as_the_backend_sees_it, mode, skipped
):
    playbook = as_the_backend_sees_it("capacity-expansion")
    assert plan(playbook, {"expansion_mode": mode}).skipped_inputs == skipped


@pytest.mark.parametrize(
    ("cluster", "setting_path"),
    [
        pytest.param({"n_hours": 3}, (), id="both-ways-to-cluster"),
        pytest.param({"name": "period"}, ("name",), id="reserved-name"),
    ],
)
def test_a_rule_between_settings_is_reported_from_the_catalogue(cluster, setting_path):
    issues = described_only(rewritten("capacity-expansion", {"cluster": cluster})).find_issues({})
    assert [(i.kind, i.step_path, i.setting_path) for i in issues] == [
        ("settings", ("cluster",), setting_path)
    ]


def test_a_run_cannot_change_what_a_playbook_sets_from_an_input(tuned_playbook):
    settings = {"expansion_myopic": {"optimize_config": {"solver_name": "x"}}}
    with pytest.raises(PlaybookHasIssuesError) as raised:
        tuned_playbook("capacity-expansion-plus-dispatch", settings)
    assert [(i.kind, i.step_path, i.setting_path) for i in raised.value.issues] == [
        ("settings", ("expansion_myopic",), ("optimize_config", "solver_name"))
    ]


@pytest.mark.parametrize("name", SHIPPED_PLAYBOOKS)
@pytest.mark.parametrize("mode", ["myopic", "perfect"])
def test_a_playbook_over_investment_periods_runs_any_expansion_mode(
    as_the_backend_sees_it, name, mode
):
    assert as_the_backend_sees_it(name).find_issues({"expansion_mode": mode}) == []


@pytest.mark.parametrize(
    ("member", "issues"),
    [
        pytest.param(2050, [("dims", ("cluster",))], id="same-period"),
        pytest.param(
            2040,
            [
                ("dims", ("cluster",)),
                ("dims", ("expansion_overnight",)),
                ("dims", ("dispatch",)),
            ],
            id="another-period",
        ),
    ],
)
def test_clustering_is_reported_on_a_revision_selected_to_a_period(
    as_the_backend_sees_it, member, issues
):
    playbook = as_the_backend_sees_it("capacity-expansion-plus-dispatch")
    found = find_playbook_issues(playbook, {}, selection={"period": member})
    assert [(i.kind, i.step_path) for i in found] == issues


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
    # `rolling_horizon_dispatch` needs `overlap_hours` below `horizon_hours`: a rule
    # written in Python, which its JSON schema cannot carry. So the backend, knowing the
    # block only from the catalogue, lets this through; the block refuses it when it runs.
    pytest.importorskip("pypsa", reason="checking with the blocks' own models means importing them")
    settings = {"dispatch": {"optimize_config": {"horizon_hours": 24, "overlap_hours": 24}}}
    tuned = tuned_playbook("capacity-expansion-plus-dispatch", settings)

    assert described_only(tuned).find_issues({}) == []

    issues = tuned.find_issues({})
    assert [(i.kind, i.step_path) for i in issues] == [("settings", ("dispatch",))]
