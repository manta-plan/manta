# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import pytest
from fastapi import HTTPException
from playbook.playbooks import parse_doc, resolve_inputs
from playbook_library import library_catalogue
from playbook_library.playbooks import LibraryPlaybook, library_playbooks

from manta.services.playbook_service import PlaybookService
from manta.services.results.playbook_result import (
    PlaybookIssueResult,
    ValidatePlaybookConfigResult,
)

_LIBRARY_PLAYBOOK = "capacity-expansion"
_CLUSTER = {"name": "seg_730", "segments": 730, "n_hours": None}
_COUNTRIES_AND_GROUPS = {"bus": "country", "entity": "technology_group"}
_SEG_730_AGGREGATION = {"snapshot": "seg_730", **_COUNTRIES_AND_GROUPS}
_SEGMENTS = "${{ inputs.time_segments }}"
_WRITTEN_CLUSTER = {"name": f"seg_{_SEGMENTS}", "segments": _SEGMENTS, "n_hours": None}
_WRITTEN_AGGREGATION = {"snapshot": f"seg_{_SEGMENTS}", **_COUNTRIES_AND_GROUPS}
_HIPO = {"solver": "hipo"}


def _library_service() -> PlaybookService:
    return PlaybookService(playbooks=library_playbooks(), catalogue=library_catalogue())


def _service_of(raw: dict, default_settings: dict | None = None) -> PlaybookService:
    doc = parse_doc(raw)
    playbooks = {doc.name: LibraryPlaybook(doc=doc, default_settings=default_settings or {})}
    return PlaybookService(playbooks=playbooks, catalogue=library_catalogue())


def test_list_playbooks_lists_every_library_playbook_with_its_steps() -> None:
    # Given
    service = _library_service()

    # When
    result = service.list_playbooks()

    # Then
    assert result.total == len(library_playbooks())
    assert [item.id for item in result.items] == list(library_playbooks())
    playbook = next(item for item in result.items if item.id == _LIBRARY_PLAYBOOK)
    assert [(step.id, step.kind, step.block) for step in playbook.steps] == [
        ("cluster", "block", "time_partition"),
        ("expansion_overnight", "block", "overnight_capacity_expansion"),
        ("expansion_myopic", "block", "myopic_capacity_expansion"),
        ("expansion_perfect", "block", "perfect_capacity_expansion"),
    ]


@pytest.mark.parametrize(
    ("playbook_id", "name"),
    [
        ("capacity-expansion", "Long-term planning"),
        ("capacity-expansion-plus-dispatch", "Long term + short term planning"),
    ],
)
def test_list_and_get_playbook_give_the_id_name_and_description(
    playbook_id: str, name: str
) -> None:
    # Given
    service = _library_service()
    description = library_playbooks()[playbook_id].doc.description
    assert description, "a library playbook says what it does"

    # When
    listed = next(item for item in service.list_playbooks().items if item.id == playbook_id)
    got = service.get_playbook(playbook_id)

    # Then
    assert (listed.id, listed.name, listed.description) == (playbook_id, name, description)
    assert (got.id, got.name, got.description) == (playbook_id, name, description)


def test_a_playbook_without_a_description_is_listed_with_an_empty_one() -> None:
    service = _service_of({"name": "bare", "steps": [{"id": "cluster", "block": "time_partition"}]})
    [listed] = service.list_playbooks().items
    assert (listed.id, listed.name, listed.description) == ("bare", "bare", "")


def test_get_playbook_returns_the_inputs_the_document_and_the_blocks() -> None:
    # Given
    service = _library_service()
    catalogue = library_catalogue()
    library_doc = library_playbooks()[_LIBRARY_PLAYBOOK].doc

    # When
    result = service.get_playbook(_LIBRARY_PLAYBOOK)

    # Then the inputs come with their type, options and default, so a caller can
    # offer each one without reading the library's source...
    assert result.id == _LIBRARY_PLAYBOOK
    assert result.inputs == library_doc.inputs
    assert result.inputs["expansion_mode"].model_dump() == {
        "type": "choice",
        "options": ["overnight", "myopic", "perfect"],
        "default": "overnight",
        "required": False,
        "description": "How to optimise capacities over the investment periods.",
    }
    assert result.default_settings == {}

    # ...the document has each step as the playbook writes it...
    assert result.doc == library_doc
    written = result.doc.model_dump(mode="json", by_alias=True)["steps"]
    assert written[:2] == [
        {
            "id": "cluster",
            "block": "time_partition",
            "if": None,
            "select": {},
            "with": _WRITTEN_CLUSTER,
        },
        {
            "id": "expansion_overnight",
            "block": "overnight_capacity_expansion",
            "if": "${{ inputs.expansion_mode == 'overnight' }}",
            "select": {"period": "${{ inputs.period }}"},
            "with": {
                "optimize_config": {"solver_options": _HIPO},
                "aggregation": _WRITTEN_AGGREGATION,
            },
        },
    ]

    # ...and every block a step runs carries its description and settings schema
    # straight from the catalogue.
    assert list(result.blocks) == [step.block for step in library_doc.steps]
    for name, block in result.blocks.items():
        assert block.summary == catalogue.blocks[name].doc
        assert block.config_schema == catalogue.blocks[name].config_schema


def _with_of(service: PlaybookService, playbook_id: str) -> dict[str, dict]:
    doc = service.get_playbook(playbook_id).doc
    return {step.id: step.with_ for step in doc.steps}


def test_get_playbook_sets_the_solver_threads_under_a_cpu_limit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given a limit of two and a half CPUs on every block container
    monkeypatch.setenv("MANTA_BLOCK_CPU_LIMIT", "2.5")
    library_doc = library_playbooks()[_LIBRARY_PLAYBOOK].doc

    # When
    written = _with_of(_library_service(), _LIBRARY_PLAYBOOK)

    # Then each step with a solver has the whole CPUs of the limit in its `with`, where
    # the run form shows it greyed out, next to the solver options the playbook writes...
    solver_options = {
        step_id: settings["optimize_config"]["solver_options"]
        for step_id, settings in written.items()
        if "optimize_config" in settings
    }
    assert solver_options == {
        "expansion_overnight": {"solver": "hipo", "threads": 2},
        "expansion_myopic": {"solver": "ipx", "run_crossover": "on", "threads": 2},
        "expansion_perfect": {"solver": "hipo", "threads": 2},
    }

    # ...and a step without a solver is left as the playbook writes it.
    assert written["cluster"] == library_doc.steps[0].with_


def test_get_playbook_sets_the_solver_threads_next_to_what_with_sets(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    monkeypatch.setenv("MANTA_BLOCK_CPU_LIMIT", "4")

    # When
    written = _with_of(_library_service(), "capacity-expansion-plus-dispatch")

    # Then
    assert written["dispatch"]["optimize_config"] == {
        "solver_name": "${{ inputs.solver_name }}",
        "solver_options": {"solver": "simplex", "threads": 4},
    }


def test_get_playbook_leaves_the_solver_threads_out_without_a_cpu_limit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    monkeypatch.setenv("MANTA_BLOCK_CPU_LIMIT", "0")

    # When
    result = _library_service().get_playbook(_LIBRARY_PLAYBOOK)

    # Then
    assert result.doc == library_playbooks()[_LIBRARY_PLAYBOOK].doc, "no step is changed"


def test_get_playbook_offers_no_default_settings_for_a_library_playbook() -> None:
    # Given
    service = _library_service()

    # When
    result = service.get_playbook("capacity-expansion-plus-dispatch")

    # Then
    assert result.default_settings == {}
    dispatch = result.doc.steps[-1]
    assert dispatch.with_["optimize_config"]["solver_name"] == "${{ inputs.solver_name }}"


@pytest.mark.parametrize(
    ("condition", "skipped_steps"),
    [
        ("${{ inputs.mode != 'a' }}", [["cluster"]]),
        ("${{ !inputs.on }}", [["cluster"]]),
        ("${{ inputs.on && inputs.mode == 'a' }}", []),
    ],
)
def test_a_condition_that_is_not_one_comparison_is_returned_as_written(
    condition, skipped_steps
) -> None:
    # Given a playbook whose step condition is not one input compared with `==`
    service = _service_of(
        {
            "name": "conditional",
            "initial_data": {"dims": ["snapshot"]},
            "inputs": {
                "on": {"type": "boolean", "default": True},
                "mode": {"type": "string", "default": "a"},
            },
            "steps": [{"id": "cluster", "block": "time_partition", "if": condition}],
        }
    )

    # When
    result = service.get_playbook("conditional")
    validation = service.validate_playbook_config(
        "conditional", inputs={}, settings={"cluster": {"name": "seg_10", "segments": 10}}
    )

    # Then the document has the condition as written, and the check evaluates it
    assert result.doc.steps[0].if_ == condition
    assert validation.valid is True
    assert validation.skipped_steps == skipped_steps


def test_a_step_called_inputs_takes_settings_like_any_other_step() -> None:
    # Given a playbook with a step whose id is `inputs`
    service = _service_of(
        {
            "name": "named",
            "initial_data": {"dims": ["snapshot"]},
            "steps": [{"id": "inputs", "block": "time_partition"}],
        }
    )

    # When
    result = service.get_playbook("named")
    validation = service.validate_playbook_config(
        "named", inputs={}, settings={"inputs": {"name": "seg_10", "segments": 10}}
    )

    # Then
    assert [step.id for step in result.doc.steps] == ["inputs"]
    assert validation == ValidatePlaybookConfigResult(
        valid=True,
        issues=[],
        skipped_steps=[],
        resolved_select={},
        resolved_settings={"inputs": {"name": "seg_10", "segments": 10}},
    )


@pytest.mark.parametrize(
    ("spec", "fix"),
    [
        ({"type": "list", "items": {"type": "number"}}, "Give the input a `default`"),
        (
            {"type": "dict", "properties": {"bus": {"type": "string", "required": True}}},
            "Give each entry under `properties` a `default`",
        ),
        (
            {"type": "dict", "properties": {"period": {"type": "coordinate", "dim": "period"}}},
            "Give each entry under `properties` a `default`",
        ),
    ],
)
@pytest.mark.parametrize(
    "request_playbook",
    [
        lambda service: service.get_playbook("structured"),
        lambda service: service.validate_playbook_config("structured", {}, {}),
        lambda service: service.find_config_issues("structured", {}, {}),
    ],
    ids=["detail", "validate", "check-before-run"],
)
@pytest.mark.parametrize("inherited", [False, True], ids=["own", "inherited"])
def test_an_input_the_web_app_cannot_enter_without_a_default_is_refused_with_a_501(
    spec, fix, request_playbook, inherited
) -> None:
    # Given a playbook with a list or dict input that has no default
    declaring = {
        "name": "declaring",
        "inputs": {"value": spec},
        "steps": [{"id": "cluster", "block": "time_partition"}],
    }
    nested = {"id": "nested", "playbook": declaring, "inputs": "inherit"}
    raw = {"name": "structured", "steps": [nested]} if inherited else declaring
    service = _service_of({**raw, "name": "structured"})

    # When/Then
    with pytest.raises(HTTPException) as exc_info:
        request_playbook(service)
    assert exc_info.value.status_code == 501
    assert exc_info.value.detail == (
        f"Playbook 'structured', input 'value': the web app cannot enter a value for a "
        f"{spec['type']} input. {fix}."
    )


def test_a_coordinate_input_without_a_default_is_left_to_the_web_apps_picker() -> None:
    # Given a playbook with a coordinate input that has no default
    service = _service_of(
        {
            "name": "picked",
            "initial_data": {"dims": ["snapshot"]},
            "inputs": {"period": {"type": "coordinate", "dim": "period"}},
            "steps": [{"id": "cluster", "block": "time_partition"}],
        }
    )
    settings = {"cluster": {"name": "seg_10", "segments": 10}}

    # When the web app shows it, and checks the member picked for it
    detail = service.get_playbook("picked")
    validation = service.validate_playbook_config("picked", {"period": 2030}, settings)
    issues = service.find_config_issues("picked", {"period": 2030}, settings)

    # Then
    assert detail.inputs["period"].default is None
    assert (validation.valid, validation.issues, issues) == (True, [], [])


def test_get_playbook_gives_the_defaults_of_list_dict_and_coordinate_inputs() -> None:
    # Given
    service = _service_of(
        {
            "name": "structured",
            "inputs": {
                "period": {"type": "coordinate", "dim": "period", "default": 2050},
                "years": {"type": "list", "items": {"type": "number"}, "default": [2030, 2050]},
                "aggregate": {
                    "type": "dict",
                    "properties": {"bus": {"type": "string", "default": "busmap"}},
                },
            },
            "steps": [{"id": "cluster", "block": "time_partition"}],
        }
    )

    # When
    resolved = resolve_inputs(service.get_playbook("structured").inputs, {})

    # Then
    expected = {"period": 2050, "years": [2030, 2050], "aggregate": {"bus": "busmap"}}
    assert resolved == expected, "a run reads a member with the type it was given"


def test_get_playbook_lists_a_block_used_by_two_steps_once() -> None:
    # Given a playbook using the same block twice, under two step ids
    service = _service_of(
        {
            "name": "two-dispatches",
            "steps": [
                {"id": "dispatch_2030", "block": "rolling_horizon_dispatch"},
                {"id": "dispatch_2040", "block": "rolling_horizon_dispatch"},
            ],
        }
    )

    # When
    result = service.get_playbook("two-dispatches")

    # Then each step is its own entry of the document, and both name the one block
    assert [(step.id, step.block) for step in result.doc.steps] == [
        ("dispatch_2030", "rolling_horizon_dispatch"),
        ("dispatch_2040", "rolling_horizon_dispatch"),
    ]
    assert list(result.blocks) == ["rolling_horizon_dispatch"]


def test_get_playbook_writes_out_a_nested_playbook_with_its_inputs_and_blocks() -> None:
    # Given a playbook with a step that runs another playbook and inherits its inputs
    inner = {
        "name": "inner",
        "inputs": {"horizon": {"type": "number", "default": 24}},
        "steps": [
            {
                "id": "dispatch",
                "block": "rolling_horizon_dispatch",
                "with": {"optimize_config": {"horizon_hours": "${{ inputs.horizon }}"}},
            }
        ],
    }
    service = _service_of(
        {
            "name": "outer",
            "inputs": {"on": {"type": "boolean", "default": True}},
            "steps": [
                {"id": "cluster", "block": "time_partition"},
                {"id": "inner", "playbook": inner, "inputs": "inherit"},
            ],
        }
    )

    # When
    result = service.get_playbook("outer")

    # Then the inputs include the one the nested playbook passes up...
    assert list(result.inputs) == ["on", "horizon"]
    assert list(result.doc.inputs) == ["on"], "the document has the inputs as written"

    # ...the nested step has its own document, written out in place...
    nested_step = result.doc.model_dump(mode="json", by_alias=True)["steps"][1]
    assert nested_step["inputs"] == "inherit"
    assert nested_step["playbook"]["steps"] == [
        {
            "id": "dispatch",
            "block": "rolling_horizon_dispatch",
            "if": None,
            "select": {},
            "with": {"optimize_config": {"horizon_hours": "${{ inputs.horizon }}"}},
        }
    ]

    # ...and the blocks include the block of the nested playbook.
    assert list(result.blocks) == ["time_partition", "rolling_horizon_dispatch"]


def test_list_playbooks_lists_a_nested_playbook_step_without_a_block() -> None:
    # Given a playbook with a step that runs another playbook rather than a block
    inner = {"name": "inner", "steps": [{"id": "x", "block": "time_partition"}]}
    service = _service_of(
        {
            "name": "outer",
            "steps": [
                {"id": "cluster", "block": "time_partition"},
                {"id": "inner", "playbook": inner},
            ],
        }
    )

    # When
    result = service.list_playbooks()

    # Then
    assert [(step.id, step.kind, step.block) for step in result.items[0].steps] == [
        ("cluster", "block", "time_partition"),
        ("inner", "playbook", None),
    ]


_NESTING = {
    "name": "nesting",
    "steps": [
        {"id": "cluster", "block": "time_partition", "with": {"name": "seg_10"}},
        {
            "id": "plan",
            "playbook": {
                "name": "child",
                "inputs": {"solver_name": {"type": "string", "default": "highs"}},
                "steps": [
                    {
                        "id": "expansion",
                        "block": "overnight_capacity_expansion",
                        "with": {"optimize_config": {"solver_name": "${{ inputs.solver_name }}"}},
                    }
                ],
            },
        },
    ],
}


def test_run_playbook_merges_settings_by_step_path_into_with() -> None:
    # Given settings for a step of the playbook and for a step of its nested playbook,
    # one of which replaces a value that `with` writes out
    service = _service_of(_NESTING)
    settings = {
        "cluster": {"name": "seg_20", "segments": 20},
        "plan/expansion": {"optimize_config": {"mip_rel_gap": 0.01}},
    }

    # When
    playbook = service.run_playbook("nesting", settings)

    # Then
    cluster, plan = playbook.steps
    assert cluster.with_ == {"name": "seg_20", "segments": 20}
    assert plan.playbook.steps[0].with_ == {
        "optimize_config": {"solver_name": "${{ inputs.solver_name }}", "mip_rel_gap": 0.01}
    }


def test_run_playbook_merges_the_settings_of_a_run_over_the_default_settings() -> None:
    # Given default settings for two settings of a step, and a run that sets one of them
    service = _service_of(_NESTING, default_settings={"cluster": {"segments": 730, "n_hours": 3}})

    # When
    playbook = service.run_playbook("nesting", {"cluster": {"segments": 20}})

    # Then
    assert playbook.steps[0].with_ == {"name": "seg_10", "segments": 20, "n_hours": 3}, (
        "the run replaces one default, and the step keeps the other default and its `with`"
    )


def test_run_playbook_keeps_the_solver_threads_of_the_cpu_limit_over_those_of_a_run(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given a CPU limit on every block container, and a run that asks for more threads
    # in a step of a nested playbook
    monkeypatch.setenv("MANTA_BLOCK_CPU_LIMIT", "4")
    service = _service_of(_NESTING)
    asked = {"optimize_config": {"solver_options": {"solver": "ipx", "threads": 64}}}

    # When
    playbook = service.run_playbook("nesting", {"plan/expansion": asked})

    # Then
    cluster, plan = playbook.steps
    assert cluster.with_ == {"name": "seg_10"}, "a step without a solver gets no threads"
    assert plan.playbook.steps[0].with_ == {
        "optimize_config": {
            "solver_name": "${{ inputs.solver_name }}",
            "solver_options": {"solver": "ipx", "threads": 4},
        }
    }, "the run keeps its other settings, and the threads are the CPUs of the limit"


def test_run_playbook_leaves_the_solver_threads_to_a_run_without_a_cpu_limit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Given
    monkeypatch.setenv("MANTA_BLOCK_CPU_LIMIT", "0")
    service = _service_of(_NESTING)
    asked = {"optimize_config": {"solver_options": {"threads": 8}}}

    # When
    playbook = service.run_playbook("nesting", {"plan/expansion": asked})

    # Then
    solver_options = playbook.steps[1].playbook.steps[0].with_["optimize_config"]["solver_options"]
    assert solver_options == {"threads": 8}


@pytest.mark.parametrize(
    ("key", "step_path", "setting_path", "message"),
    [
        ("nope", [], ["nope"], "there is no block step with the path 'nope'"),
        ("plan", [], ["plan"], "Use one of ['cluster', 'plan/expansion']"),
        ("plan/nope", [], ["plan/nope"], "there is no block step with the path 'plan/nope'"),
        ("expansion", [], ["expansion"], "there is no block step with the path 'expansion'"),
    ],
    ids=["unknown", "nested-playbook", "unknown-nested", "nested-without-its-path"],
)
def test_settings_for_a_path_that_is_no_block_step_are_an_issue(
    key, step_path, setting_path, message
) -> None:
    # Given
    service = _service_of(_NESTING)

    # When
    [issue] = service.find_config_issues("nesting", {}, {key: {}})

    # Then
    assert (issue.kind, issue.step_path, issue.setting_path) == ("config", step_path, setting_path)
    assert message in issue.message


def test_settings_that_replace_an_expression_in_with_are_an_issue_naming_the_input() -> None:
    # Given
    service = _service_of(_NESTING)
    settings = {"plan/expansion": {"optimize_config": {"solver_name": "glpk"}}}

    # When
    [issue] = service.find_config_issues("nesting", {}, settings)

    # Then
    assert (issue.kind, issue.step_path, issue.setting_path) == (
        "config",
        ["plan", "expansion"],
        ["optimize_config", "solver_name"],
    )
    assert "Set the input 'solver_name' instead" in issue.message


def test_a_step_that_selects_a_member_reaches_the_run_as_written() -> None:
    # Given a step that selects the member of `period` that an input gives
    select = {"period": "${{ inputs.p }}"}
    step = {
        "id": "expand",
        "block": "overnight_capacity_expansion",
        "select": select,
        "with": {"aggregation": {"snapshot": "seg"}},
    }
    raw = {
        "name": "selecting",
        "initial_data": {"dims": ["snapshot", "period"]},
        "inputs": {"p": {"type": "number", "default": 2050}},
        "steps": [step],
    }
    service = _service_of(raw)

    # When
    playbook = service.run_playbook("selecting", {})

    # Then
    assert service.find_config_issues("selecting", {"p": 2030}, {}) == []
    written = playbook.to_doc().model_dump(mode="json", by_alias=True, exclude_unset=True)
    assert written["steps"] == [step]


@pytest.mark.parametrize("playbook_id", list(library_playbooks()))
def test_every_library_playbook_loads_validates_and_runs_with_its_defaults(playbook_id) -> None:
    # Given
    service = _library_service()

    # When
    playbook = service.run_playbook(playbook_id, {})

    # Then
    assert playbook.name == library_playbooks()[playbook_id].doc.name
    assert service.validate_playbook_config(playbook_id, inputs={}, settings={}).valid


def test_get_playbook_with_unknown_id_raises_404() -> None:
    # Given
    service = _library_service()

    # When/Then
    with pytest.raises(HTTPException) as exc_info:
        service.get_playbook("does-not-exist")
    assert exc_info.value.status_code == 404


def test_find_config_issues_finds_none_without_inputs_or_settings() -> None:
    # Given
    service = _library_service()

    # When
    issues = service.find_config_issues(_LIBRARY_PLAYBOOK, {}, {})

    # Then
    assert issues == []


def test_find_config_issues_points_each_issue_at_the_exact_setting() -> None:
    # Given a setting of the wrong type, and a misspelt one
    service = _library_service()
    settings = {
        "expansion_overnight": {
            "perod": 2050,
            "optimize_config": {"assign_all_duals": "yes"},
        },
    }

    # When
    issues = service.find_config_issues(_LIBRARY_PLAYBOOK, {}, settings)

    # Then each is reported on its own, with the path to that setting from the top of
    # the settings of its step, so a form can mark that one field
    assert issues == [
        PlaybookIssueResult(
            kind="config",
            message="there is no setting called 'perod'",
            step_path=["expansion_overnight"],
            input_path=None,
            setting_path=["perod"],
        ),
        PlaybookIssueResult(
            kind="config",
            message="'yes' is not of type 'boolean'",
            step_path=["expansion_overnight"],
            input_path=None,
            setting_path=["optimize_config", "assign_all_duals"],
        ),
    ]


@pytest.mark.parametrize(
    ("settings", "found", "message"),
    [
        ({"cluster": None}, [("config", ["cluster"], None, [])], "not None"),
        ({"cluster": [1]}, [("config", ["cluster"], None, [])], "not [1]"),
        (
            {"cluster": {"n_hours": "${{ oops"}},
            [("config", ["cluster"], None, ["n_hours"])],
            "contains an expression",
        ),
        (
            {"dispatch": {"optimize_config": {"solver_name": "x"}}},
            [("config", ["dispatch"], None, ["optimize_config", "solver_name"])],
            "${{ inputs.solver_name }}",
        ),
    ],
)
def test_find_config_issues_answers_settings_that_cannot_apply_with_issues(
    settings, found, message
) -> None:
    # Given
    service = _library_service()

    # When
    result = service.validate_playbook_config(
        "capacity-expansion-plus-dispatch", inputs={}, settings=settings
    )

    # Then
    assert result.valid is False
    assert [(i.kind, i.step_path, i.input_path, i.setting_path) for i in result.issues] == found
    assert message in result.issues[0].message


@pytest.mark.parametrize(
    ("inputs", "input_path", "message"),
    [
        ({"hours": "many"}, ["hours"], "'many' is not a number"),
        ({}, ["hours"], "is required and has no value"),
        ({"hours": 3, "days": 1}, ["days"], "is not an input"),
        ({"hours": 0}, ["hours"], "0 is less than the minimum 1"),
        ({"hours": 24.5}, ["hours"], "24.5 is greater than the maximum 24"),
    ],
    ids=["wrong-type", "missing-required", "unknown", "below-minimum", "above-maximum"],
)
def test_find_config_issues_points_an_inputs_issue_at_its_input(
    inputs, input_path, message
) -> None:
    # Given a playbook with a required input
    service = _service_of(
        {
            "name": "needs",
            "inputs": {"hours": {"type": "number", "required": True, "minimum": 1, "maximum": 24}},
            "steps": [{"id": "cluster", "block": "time_partition"}],
        }
    )

    # When
    [issue] = service.find_config_issues("needs", inputs, {})

    # Then
    assert (issue.kind, issue.step_path, issue.input_path) == ("inputs", [], input_path)
    assert message in issue.message


def test_find_config_issues_with_unknown_playbook_raises_404() -> None:
    # Given
    service = _library_service()

    # When/Then
    with pytest.raises(HTTPException) as exc_info:
        service.find_config_issues("does-not-exist", {}, {})
    assert exc_info.value.status_code == 404


def test_raise_for_config_issues_refuses_with_422_listing_every_issue() -> None:
    # Given settings for a step the playbook does not have
    service = _library_service()

    # When/Then
    with pytest.raises(HTTPException) as exc_info:
        service.raise_for_config_issues(_LIBRARY_PLAYBOOK, {}, {"not_a_step": {}})
    assert exc_info.value.status_code == 422
    assert exc_info.value.detail == {
        "message": f"Playbook {_LIBRARY_PLAYBOOK!r} cannot run with these inputs and settings",
        "issues": [
            {
                "kind": "config",
                "message": (
                    "there is no block step with the path 'not_a_step'. Use one of "
                    "['cluster', 'expansion_overnight', 'expansion_myopic', "
                    "'expansion_perfect']"
                ),
                "step_path": [],
                "input_path": None,
                "setting_path": ["not_a_step"],
            }
        ],
    }


def test_validate_playbook_config_without_inputs_or_settings_checks_the_defaults() -> None:
    # Given
    service = _library_service()

    # When
    result = service.validate_playbook_config(_LIBRARY_PLAYBOOK, inputs={}, settings={})

    # Then the default of `expansion_mode` leaves out the two other branches
    assert result == ValidatePlaybookConfigResult(
        valid=True,
        issues=[],
        skipped_steps=[["expansion_myopic"], ["expansion_perfect"]],
        resolved_select={"expansion_overnight": {"period": 2050}},
        resolved_settings={
            "cluster": _CLUSTER,
            "expansion_overnight": {
                "aggregation": _SEG_730_AGGREGATION,
                "optimize_config": {"solver_options": _HIPO},
            },
        },
    )


@pytest.mark.parametrize("mode", ["overnight", "myopic", "perfect"])
@pytest.mark.parametrize("period", [2030, "2030"])
def test_validate_resolves_selections_only_for_steps_that_run(mode: str, period: int | str) -> None:
    result = _library_service().validate_playbook_config(
        "capacity-expansion-plus-dispatch",
        inputs={"expansion_mode": mode, "dispatch_period": period},
        settings={},
    )

    expected = {"dispatch": {"period": period}}
    if mode == "overnight":
        expected["expansion_overnight"] = {"period": period}
    assert result.resolved_select == expected


def test_validate_playbook_config_resolves_the_settings_each_block_step_receives() -> None:
    # Given a run that sets one setting of a step, next to a `with` that sets the solver
    # and the time aggregation from inputs
    service = _library_service()
    settings = {"dispatch": {"optimize_config": {"horizon_hours": 48}}}

    # When
    result = service.validate_playbook_config(
        "capacity-expansion-plus-dispatch", inputs={"time_segments": 10}, settings=settings
    )

    # Then
    assert result.skipped_steps == [["expansion_myopic"], ["expansion_perfect"]]
    assert result.resolved_select == {
        "expansion_overnight": {"period": 2050},
        "dispatch": {"period": 2050},
    }
    assert result.resolved_settings == {
        "cluster": {"name": "seg_10", "segments": 10, "n_hours": None},
        "expansion_overnight": {
            "aggregation": {"snapshot": "seg_10", **_COUNTRIES_AND_GROUPS},
            "optimize_config": {"solver_name": "highs", "solver_options": _HIPO},
        },
        "dispatch": {
            "aggregation": {"snapshot": None, **_COUNTRIES_AND_GROUPS},
            "optimize_config": {
                "solver_name": "highs",
                "solver_options": {"solver": "simplex"},
                "horizon_hours": 48,
            },
            "preparation": {"load_shedding": {}},
        },
    }


@pytest.mark.parametrize(
    ("inputs", "skipped_steps", "resolved_paths"),
    [
        ({}, [["plan", "expansion_perfect"]], ["cluster", "plan/expansion_overnight"]),
        ({"plan": False}, [["plan"]], ["cluster"]),
    ],
    ids=["step-of-a-nested-playbook", "nested-playbook"],
)
def test_validate_playbook_config_plans_the_steps_of_a_nested_playbook(
    inputs, skipped_steps, resolved_paths
) -> None:
    # Given a playbook whose nested playbook has a condition, and a condition on each
    # of its own steps
    child = {
        "name": "child",
        "initial_data": {"dims": ["snapshot", "period"]},
        "inputs": {"mode": {"type": "string", "default": "overnight"}},
        "steps": [
            {
                "id": "expansion_overnight",
                "block": "overnight_capacity_expansion",
                "if": "${{ inputs.mode == 'overnight' }}",
            },
            {
                "id": "expansion_perfect",
                "block": "perfect_capacity_expansion",
                "if": "${{ inputs.mode == 'perfect' }}",
            },
        ],
    }
    service = _service_of(
        {
            "name": "outer",
            "initial_data": {"dims": ["snapshot", "period"]},
            "inputs": {"plan": {"type": "boolean", "default": True}},
            "steps": [
                {
                    "id": "cluster",
                    "block": "time_partition",
                    "with": {"name": "seg_10", "segments": 10},
                },
                {
                    "id": "plan",
                    "playbook": child,
                    "if": "${{ inputs.plan }}",
                    "select": {"period": 2040},
                },
            ],
        }
    )

    # When
    result = service.validate_playbook_config("outer", inputs=inputs, settings={})

    # Then
    assert result.valid is True
    assert result.skipped_steps == skipped_steps
    assert list(result.resolved_settings) == resolved_paths
    expected = (
        {}
        if skipped_steps == [["plan"]]
        else {
            "plan": {"period": 2040},
            "plan/expansion_overnight": {"period": 2040},
        }
    )
    assert result.resolved_select == expected


@pytest.mark.parametrize(
    ("inputs", "issues"),
    [
        ({"expansion_mode": "greenfield"}, [("inputs", [], ["expansion_mode"], None)]),
        ({"expansion_period": 2050}, [("inputs", [], ["expansion_period"], None)]),
    ],
    ids=["not-offered", "unknown"],
)
def test_validate_playbook_config_answers_with_every_issue_instead_of_refusing(
    inputs, issues
) -> None:
    # Given a mode the playbook does not offer, or an input it does not have
    service = _library_service()

    # When
    result = service.validate_playbook_config(_LIBRARY_PLAYBOOK, inputs=inputs, settings={})

    # Then the issues are the same ones a run with these inputs is refused with
    assert result.valid is False
    assert result.issues == service.find_config_issues(_LIBRARY_PLAYBOOK, inputs, {})
    assert result.skipped_steps is None, "inputs with issues have no plan"
    assert result.resolved_select is None
    assert result.resolved_settings is None, "inputs with issues have no plan"
    found = [
        (issue.kind, issue.step_path, issue.input_path, issue.setting_path)
        for issue in result.issues
    ]
    assert found == issues


def test_validate_playbook_config_with_unknown_playbook_raises_404() -> None:
    # Given
    service = _library_service()

    # When/Then
    with pytest.raises(HTTPException) as exc_info:
        service.validate_playbook_config("does-not-exist", inputs={}, settings={})
    assert exc_info.value.status_code == 404
