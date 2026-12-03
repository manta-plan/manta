# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import pytest
from fastapi import HTTPException
from playbook.playbooks import parse_doc
from playbook_library import library_catalogue
from playbook_library.playbooks import LibraryPlaybook, library_playbooks

from manta.services.playbook_service import PlaybookService, config_of_run
from manta.services.results.playbook_result import (
    PlaybookIssueResult,
    ValidatePlaybookConfigResult,
)

_LIBRARY_PLAYBOOK = "expand"


def _library_service() -> PlaybookService:
    return PlaybookService(playbooks=library_playbooks(), catalogue=library_catalogue())


def _service_of(raw: dict) -> PlaybookService:
    doc = parse_doc(raw)
    playbooks = {doc.name: LibraryPlaybook(doc=doc, default_settings={})}
    return PlaybookService(playbooks=playbooks, catalogue=library_catalogue())


def test_list_playbooks_lists_every_library_playbook_with_its_steps() -> None:
    # Given
    service = _library_service()

    # When
    result = service.list_playbooks()

    # Then
    assert result.total == len(library_playbooks())
    assert [item.name for item in result.items] == list(library_playbooks())
    playbook = next(item for item in result.items if item.name == _LIBRARY_PLAYBOOK)
    assert [(step.id, step.kind, step.block) for step in playbook.steps] == [
        ("expansion_overnight", "block", "overnight_capacity_expansion"),
        ("expansion_myopic", "block", "myopic_capacity_expansion"),
        ("expansion_perfect", "block", "perfect_capacity_expansion"),
    ]


def test_get_playbook_returns_the_inputs_the_document_and_the_blocks() -> None:
    # Given
    service = _library_service()
    catalogue = library_catalogue()
    library_doc = library_playbooks()[_LIBRARY_PLAYBOOK].doc

    # When
    result = service.get_playbook(_LIBRARY_PLAYBOOK)

    # Then the inputs come with their type, options and default, so a caller can
    # offer each one without reading the library's source...
    assert result.name == _LIBRARY_PLAYBOOK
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
    assert written[0] == {
        "id": "expansion_overnight",
        "block": "overnight_capacity_expansion",
        "if": "${{ inputs.expansion_mode == 'overnight' }}",
        "with": {},
    }

    # ...and every block a step runs carries its description and settings schema
    # straight from the catalogue.
    assert list(result.blocks) == [step.block for step in library_doc.steps]
    for name, block in result.blocks.items():
        assert block.summary == catalogue.blocks[name].doc
        assert block.config_schema == catalogue.blocks[name].config_schema


def test_get_playbook_offers_the_default_settings_without_what_with_sets() -> None:
    # Given
    service = _library_service()

    # When
    result = service.get_playbook("cluster-expand-dispatch")

    # Then
    zones_and_groups = {"bus": "busmap_5", "entity": "technology_group"}
    seg_730_zones_and_groups = {"snapshot": "seg_730", **zones_and_groups}
    assert result.default_settings == {
        "cluster": {"name": "seg_730", "segments": 730},
        "expansion_overnight": {"aggregation": seg_730_zones_and_groups},
        "expansion_myopic": {"aggregation": seg_730_zones_and_groups},
        "dispatch": {
            "aggregation": zones_and_groups,
            "load_shedding": {},
            "optimize_config": {"horizon": 168, "overlap": 24},
        },
    }
    dispatch = result.doc.steps[-1]
    assert dispatch.with_ == {"optimize_config": {"solver_name": "${{ inputs.solver_name }}"}}


def test_default_config_leaves_out_a_required_input() -> None:
    # Given
    service = _service_of(
        {
            "name": "needs",
            "inputs": {"hours": {"type": "number", "required": True}, "on": {"type": "boolean"}},
            "steps": [{"id": "cluster", "block": "time_partition"}],
        }
    )

    # When/Then
    assert service.default_config("needs") == {"inputs": {"on": None}, "cluster": {}}


@pytest.mark.parametrize(
    "condition",
    ["${{ inputs.mode != 'a' }}", "${{ !inputs.on }}", "${{ inputs.on && inputs.mode == 'a' }}"],
)
def test_a_condition_that_is_not_one_comparison_is_returned_as_written(condition) -> None:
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
        "conditional", config={"cluster": {"name": "seg_10", "segments": 10}}
    )

    # Then
    assert result.doc.steps[0].if_ == condition
    assert validation == ValidatePlaybookConfigResult(valid=True, issues=[])


def test_get_playbook_returns_a_playbook_with_a_step_called_inputs() -> None:
    # Given a playbook with a step whose id is the key of the inputs in a config
    service = _service_of({"name": "named", "steps": [{"id": "inputs", "block": "time_partition"}]})

    # When
    result = service.get_playbook("named")

    # Then
    assert [step.id for step in result.doc.steps] == ["inputs"]


@pytest.mark.parametrize(
    "request_playbook",
    [
        lambda service: service.validate_playbook_config("named", config=None),
        lambda service: service.find_config_issues("named", {}),
    ],
    ids=["validate", "check-before-run"],
)
def test_a_config_for_a_step_called_inputs_is_refused_with_a_501(request_playbook) -> None:
    # Given a playbook with a step whose id is the key of the inputs in a config
    service = _service_of({"name": "named", "steps": [{"id": "inputs", "block": "time_partition"}]})

    # When/Then
    with pytest.raises(HTTPException) as exc_info:
        request_playbook(service)
    assert exc_info.value.status_code == 501
    assert "'named'" in exc_info.value.detail
    assert "Rename the step" in exc_info.value.detail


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
                "with": {"optimize_config": {"horizon": "${{ inputs.horizon }}"}},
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
            "with": {"optimize_config": {"horizon": "${{ inputs.horizon }}"}},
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


def test_config_of_run_keeps_a_skipped_step_as_written_and_lists_nested_settings() -> None:
    # Given a step that does not run and whose `with` cannot be evaluated, and a nested
    # playbook whose step gets a setting from the run
    child = {
        "name": "child",
        "initial_data": {"dims": ["snapshot"]},
        "steps": [{"id": "x", "block": "time_partition"}],
    }
    skipped = {
        "id": "cluster",
        "block": "time_partition",
        "if": "${{ inputs.mode == 'on' }}",
        "with": {"n_hours": "${{ inputs.mode < 5 }}"},
    }
    raw = {
        "name": "nesting",
        "initial_data": {"dims": ["snapshot"]},
        "inputs": {"mode": {"type": "string", "default": "off"}},
        "steps": [skipped, {"id": "inner", "playbook": child}],
    }
    playbook = _service_of(raw).run_playbook("nesting", {"inner": {"x": {"n_hours": 3}}})

    # When
    config = config_of_run(playbook, {})

    # Then
    assert config == {
        "inputs": {"mode": "off"},
        "cluster": {"n_hours": "${{ inputs.mode < 5 }}"},
        "inner": {"x": {"n_hours": 3}},
    }


def test_get_playbook_with_unknown_name_raises_404() -> None:
    # Given
    service = _library_service()

    # When/Then
    with pytest.raises(HTTPException) as exc_info:
        service.get_playbook("does-not-exist")
    assert exc_info.value.status_code == 404


def test_find_config_issues_finds_none_in_a_playbooks_own_default_config() -> None:
    # Given
    service = _library_service()
    default_config = service.default_config(_LIBRARY_PLAYBOOK)

    # When
    issues = service.find_config_issues(_LIBRARY_PLAYBOOK, default_config)

    # Then
    assert issues == []


def test_find_config_issues_points_each_issue_at_the_exact_setting() -> None:
    # Given the default config with a setting of the wrong type, and a misspelt one
    service = _library_service()
    default_config = service.default_config(_LIBRARY_PLAYBOOK)
    config = {
        **default_config,
        "expansion_overnight": {
            "perod": 2050,
            "optimize_config": {"linearized_unit_commitment": "yes"},
        },
    }

    # When
    issues = service.find_config_issues(_LIBRARY_PLAYBOOK, config)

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
            setting_path=["optimize_config", "linearized_unit_commitment"],
        ),
    ]


@pytest.mark.parametrize(
    ("changed", "found", "message"),
    [
        ({"cluster": None}, [("config", ["cluster"], None, [])], "not None"),
        ({"cluster": [1]}, [("config", ["cluster"], None, [])], "not [1]"),
        (
            {"cluster": {"n_hours": "${{ oops"}},
            [("config", ["cluster"], None, ["n_hours"])],
            "contains an expression",
        ),
        ({"inputs": None}, [("inputs", [], [], None)], "not None"),
        ({"inputs": ["a"]}, [("inputs", [], [], None)], "not ['a']"),
        (
            {"dispatch": {"optimize_config": {"solver_name": "x"}}},
            [("config", ["dispatch"], None, ["optimize_config", "solver_name"])],
            "${{ inputs.solver_name }}",
        ),
    ],
)
def test_find_config_issues_answers_a_config_that_cannot_apply_with_issues(
    changed, found, message
) -> None:
    # Given the default config with one entry replaced by something that cannot apply
    service = _library_service()
    config = {**service.default_config("cluster-expand-dispatch"), **changed}

    # When
    result = service.validate_playbook_config("cluster-expand-dispatch", config=config)

    # Then
    assert result.valid is False
    assert [(i.kind, i.step_path, i.input_path, i.setting_path) for i in result.issues] == found
    assert message in result.issues[0].message


def test_find_config_issues_with_unknown_playbook_raises_404() -> None:
    # Given
    service = _library_service()

    # When/Then
    with pytest.raises(HTTPException) as exc_info:
        service.find_config_issues("does-not-exist", {})
    assert exc_info.value.status_code == 404


def test_raise_for_config_issues_refuses_with_422_listing_every_issue() -> None:
    # Given a config for a step the playbook does not have
    service = _library_service()
    config = {**service.default_config(_LIBRARY_PLAYBOOK), "not_a_step": {}}

    # When/Then
    with pytest.raises(HTTPException) as exc_info:
        service.raise_for_config_issues(_LIBRARY_PLAYBOOK, config)
    assert exc_info.value.status_code == 422
    assert exc_info.value.detail == {
        "message": f"Playbook {_LIBRARY_PLAYBOOK!r} cannot run with this config",
        "issues": [
            {
                "kind": "config",
                "message": (
                    "there is no step called 'not_a_step'. Use one of "
                    "['expansion_overnight', 'expansion_myopic', 'expansion_perfect']"
                ),
                "step_path": [],
                "input_path": None,
                "setting_path": ["not_a_step"],
            }
        ],
    }


def test_validate_playbook_config_without_a_config_checks_the_playbooks_default() -> None:
    # Given
    service = _library_service()

    # When
    result = service.validate_playbook_config(_LIBRARY_PLAYBOOK, config=None)

    # Then
    assert result == ValidatePlaybookConfigResult(valid=True, issues=[])


@pytest.mark.parametrize(
    ("mode", "issues"),
    [
        ("myopic", [("dims", ["expansion_myopic"], None, None)]),
        ("greenfield", [("inputs", [], ["expansion_mode"], None)]),
    ],
    ids=["myopic-needs-a-period", "not-offered"],
)
def test_validate_playbook_config_answers_with_every_issue_instead_of_refusing(
    mode, issues
) -> None:
    # Given the default config switched to its myopic branch, which needs a period
    # dimension the playbook's data does not have, or to a mode it does not offer
    service = _library_service()
    config = {**service.default_config(_LIBRARY_PLAYBOOK), "inputs": {"expansion_mode": mode}}

    # When
    result = service.validate_playbook_config(_LIBRARY_PLAYBOOK, config=config)

    # Then the issues are the same ones a run with this config is refused with
    assert result.valid is False
    assert result.issues == service.find_config_issues(_LIBRARY_PLAYBOOK, config)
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
        service.validate_playbook_config("does-not-exist", config=None)
    assert exc_info.value.status_code == 404
