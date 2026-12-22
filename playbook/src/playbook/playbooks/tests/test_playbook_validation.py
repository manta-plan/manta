# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Checking a playbook, and the inputs it is about to run with, before anything runs.

Settings are checked two ways: by the block's own settings model where the block can
be imported, and by its catalogue description where it cannot, which is the ordinary case for
anything driving playbooks from outside. Where both apply, they have to agree.
"""

import pytest

from playbook.blocks import Catalogue, RecordContents, describe_block
from playbook.blocks.tests.fakes import (
    FakeNestedSettings,
    FakeOtherEnv,
    FakePassthrough,
    FakeReadsRecord,
    FakeStrictConfig,
)
from playbook.playbooks.tests.specs import SPEC_PLAYBOOKS, SPEC_REQUIRED_INPUTS
from playbook.playbooks.validation import find_playbook_issues

DESCRIBED = Catalogue(
    blocks={
        f"described_{block.name}": block.description.model_copy(
            update={"name": f"described_{block.name}"}
        )
        for block in map(
            describe_block, [FakeStrictConfig, FakePassthrough, FakeNestedSettings, FakeReadsRecord]
        )
    }
)
IMPORTED_OR_DESCRIBED = pytest.mark.parametrize("prefix", ["", "described_"])
AGGREGATE = {"type": "dict", "properties": {"bus": {"type": "string", "default": "busmap"}}}


def steps(*listed: dict, **inputs: dict) -> dict:
    return {"name": "p", "inputs": inputs, "steps": list(listed)}


def with_period(doc: dict) -> dict:
    return {**doc, "initial_data": {"dims": ["period"]}}


def block(step_id: str, name: str = "fake_passthrough", **extra: object) -> dict:
    return {"id": step_id, "block": name, **extra}


def found(pb, inputs: dict | None) -> list[tuple]:
    return [(i.kind, i.step_path) for i in find_playbook_issues(pb, inputs)]


@pytest.mark.parametrize("name", SPEC_PLAYBOOKS)
@pytest.mark.parametrize("given", [None, {}, {"snapshot": "resampled"}])
def test_a_spec_playbook_has_no_issues(request, name, given):
    inputs = None if given is None else {**SPEC_REQUIRED_INPUTS[name], **given}
    assert request.getfixturevalue(name).find_issues(inputs) == []


def test_the_function_and_the_method_find_the_same_issues(build_playbook):
    pb = build_playbook(steps(block("a"), block("a")))
    assert find_playbook_issues(pb, {}) == pb.find_issues({}) != []


@pytest.mark.parametrize(
    ("doc", "issues"),
    [
        pytest.param(steps(block("a"), block("a")), [("structure", ("a",))], id="duplicate-id"),
        pytest.param(
            steps(
                {"id": "plan", "playbook": "capacity_expansion", "inputs": "inherit"},
                solver={"type": "string", "default": "highs"},
            ),
            [("structure", ("plan",))],
            id="inherited-input-clash",
        ),
    ],
)
def test_a_problem_with_the_playbook_itself_is_found_without_inputs(
    build_playbook, spec_catalogue, doc, issues
):
    pb = build_playbook(doc, spec_catalogue)
    assert found(pb, None) == found(pb, {}) == issues


@pytest.mark.parametrize(
    ("step", "message"),
    [
        (block("a", **{"if": "${{ inputs.nope }}"}), "no input 'nope'"),
        (block("a", **{"with": {"label": "${{ inputs.mode.x }}"}}), "does not have"),
        (block("a", **{"with": {"label": "${{ inputs.aggregate.x }}"}}), "does not have"),
        (block("a", **{"with": {"label": "${{ inputs.aggregate.bus.x }}"}}), "does not have"),
        (block("a", **{"with": {"label": "${{ inputs }}"}}), "as a whole"),
        (block("a", select={"period": "${{ inputs.nope }}"}), "no input 'nope'"),
    ],
)
def test_an_expression_reading_something_that_does_not_exist_is_reported(
    build_playbook, step, message
):
    pb = build_playbook(steps(step, mode={"type": "string", "default": "a"}, aggregate=AGGREGATE))
    [issue] = pb.find_issues()
    assert (issue.kind, issue.step_path) == ("reference", ("a",))
    assert message in issue.message


def test_a_nested_playbook_given_an_input_it_does_not_have_is_reported(
    build_playbook, spec_catalogue
):
    nested = {"id": "plan", "playbook": "capacity_expansion", "with": {"solvr": "highs"}}
    [issue] = build_playbook(steps(nested), spec_catalogue).find_issues()
    assert (issue.kind, issue.step_path, issue.input_path) == ("reference", ("plan",), ("solvr",))


def test_input_values_that_do_not_fit_are_reported_before_anything_else(capacity_expansion):
    issues = capacity_expansion.find_issues({"solver": "cplex", "region": "x"})
    assert {(i.kind, i.input_path) for i in issues} == {
        ("inputs", ("solver",)),
        ("inputs", ("region",)),
    }


@IMPORTED_OR_DESCRIBED
@pytest.mark.parametrize(
    ("name", "settings", "expected"),
    [
        (
            "fake_strict_config",
            {"required_field": "not a number"},
            [("required_field",)],
        ),
        ("fake_strict_config", {}, [("required_field",)]),
        ("fake_passthrough", {"lable": "typo"}, [("lable",)]),
        ("fake_nested_settings", {"group": {"size": "big"}}, [("group", "size")]),
        ("fake_passthrough", {"label": [], "lable": 7}, [("label",), ("lable",)]),
    ],
)
def test_a_settings_problem_points_at_the_exact_setting(
    build_playbook, prefix, name, settings, expected
):
    pb = build_playbook(steps(block("a", f"{prefix}{name}", **{"with": settings})), DESCRIBED)
    issues = pb.find_issues({})
    assert {(i.kind, i.step_path) for i in issues} == {("config", ("a",))}
    assert sorted(i.setting_path for i in issues) == expected


@IMPORTED_OR_DESCRIBED
@pytest.mark.parametrize(
    ("settings", "message"),
    [({}, "this setting is required"), ({"required_field": 1, "x": 1}, "no setting called 'x'")],
)
def test_a_settings_problem_reads_the_same_imported_or_described(
    build_playbook, prefix, settings, message
):
    doc = steps(block("a", f"{prefix}fake_strict_config", **{"with": settings}))
    [issue] = build_playbook(doc, DESCRIBED).find_issues({})
    assert message in issue.message


def test_settings_come_from_the_inputs_before_they_are_checked(build_playbook):
    doc = steps(
        block("a", "fake_strict_config", **{"with": {"required_field": "${{ inputs.size }}"}}),
        size={"type": "number", "default": 1},
    )
    pb = build_playbook(doc)
    assert pb.find_issues({}) == []
    assert [i.setting_path for i in pb.find_issues({"size": 1.5})] == [("required_field",)]


NUMBER = {"type": "number", "default": 2050}
PERIOD = {"type": "coordinate", "dim": "period", "default": 2050}
SCENARIO = {"type": "coordinate", "dim": "scenario", "default": "low"}
UNEVALUABLE_IF = block("a", **{"if": "${{ inputs.hours > 1 }}"})


@pytest.mark.parametrize(
    ("listed", "step_paths"),
    [
        ([UNEVALUABLE_IF], [("a",)]),
        ([block("a", **{"with": {"label": "${{ inputs.hours < 1 }}"}})], [("a",)]),
        (
            [{"id": "n", "playbook": steps(UNEVALUABLE_IF, hours={"type": "number"})}],
            [("n", "a")],
        ),
        (
            [
                UNEVALUABLE_IF,
                {
                    "id": "n",
                    "playbook": steps(block("b"), m={"type": "number", "required": True}),
                },
            ],
            [("a",), ("n",)],
        ),
    ],
)
def test_an_expression_that_cannot_be_evaluated_is_reported(build_playbook, listed, step_paths):
    pb = build_playbook(steps(*listed, hours={"type": "number"}))
    issues = pb.find_issues({})
    assert [(issue.kind, issue.step_path) for issue in issues] == [
        ("inputs", path) for path in step_paths
    ]
    assert "cannot be evaluated" in issues[0].message


def test_a_step_removed_by_its_if_is_not_checked(build_playbook):
    removed = block("a", "fake_strict_config", **{"if": "${{ inputs.on }}"})
    pb = build_playbook(steps(removed, on={"type": "boolean", "default": False}))
    assert pb.find_issues({}) == []
    assert found(pb, {"on": True}) == [("config", ("a",))]


@pytest.mark.parametrize(
    ("doc", "message"),
    [
        pytest.param(steps(block("needs", "fake_requires_period")), "(it has: [])", id="never"),
        pytest.param(
            with_period(
                steps(
                    block("collapse", "fake_removes_period"),
                    block("needs", "fake_requires_period"),
                )
            ),
            "step 'collapse' removed it",
            id="removed",
        ),
        pytest.param(
            with_period(
                steps(
                    {
                        "id": "nested",
                        "playbook": with_period(steps(block("c", "fake_removes_period"))),
                    },
                    block("needs", "fake_requires_period"),
                )
            ),
            "step 'nested' removed it",
            id="removed-by-a-nested-playbook",
        ),
        pytest.param(
            with_period(
                steps(
                    {"id": "nested", "playbook": steps(block("c", "fake_removes_period"))},
                    block("needs", "fake_requires_period"),
                )
            ),
            "step 'nested' removed it",
            id="removed-by-a-nested-playbook-that-does-not-state-it",
        ),
    ],
)
def test_a_dimension_the_data_lacks_when_a_step_runs_is_reported(build_playbook, doc, message):
    [issue] = build_playbook(doc).find_issues({})
    assert (issue.kind, issue.step_path) == ("dims", ("needs",))
    assert message in issue.message


def inside_2050(member: object) -> dict:
    inner = with_period(steps(block("d", select={"period": member})))
    return with_period(steps({"id": "n", "select": {"period": 2050}, "playbook": inner}))


@pytest.mark.parametrize(
    ("doc", "issues"),
    [
        pytest.param(
            with_period(steps(block("a", select={"period": "${{ inputs.p }}"}), p=NUMBER)),
            [],
            id="member",
        ),
        pytest.param(
            with_period(steps(block("a", select={"period": "${{ inputs.p }}"}), p=PERIOD)),
            [],
            id="coordinate-of-its-dim",
        ),
        pytest.param(
            with_period(
                steps(
                    block("a", select={"period": "${{ inputs.p.at }}"}),
                    p={"type": "dict", "properties": {"at": PERIOD}},
                )
            ),
            [],
            id="dict-entry-coordinate-of-its-dim",
        ),
        pytest.param(steps(block("a", select={"period": 2050})), [("dims", ("a",))], id="no-dim"),
        pytest.param(
            with_period(steps(block("a", select={"period": "${{ inputs.p > 1 }}"}), p=NUMBER)),
            [("inputs", ("a",))],
            id="not-a-member",
        ),
        pytest.param(
            inside_2050(2030),
            [("dims", ("n", "d"))],
            id="another-member-than-around-it",
        ),
        pytest.param(inside_2050(2050), [], id="same-member"),
        pytest.param(inside_2050("2050"), [("dims", ("n", "d"))], id="text-is-another-member"),
    ],
)
def test_a_selected_member_is_checked_against_the_dimensions_and_the_steps_around_it(
    build_playbook, doc, issues
):
    assert found(build_playbook(doc), {}) == issues


@pytest.mark.parametrize(
    ("member", "spec", "input_path"),
    [
        pytest.param("${{ inputs.p }}", SCENARIO, ("p",), id="input"),
        pytest.param(
            "${{ inputs.p.at }}",
            {"type": "dict", "properties": {"at": SCENARIO}},
            ("p", "at"),
            id="dict-entry",
        ),
    ],
)
def test_selecting_a_coordinate_of_another_dim_is_reported(
    build_playbook, member, spec, input_path
):
    doc = with_period(steps(block("a", select={"period": member}), p=spec))
    issues = find_playbook_issues(build_playbook(doc), {})
    assert [(i.kind, i.step_path, i.input_path) for i in issues] == [("dims", ("a",), input_path)]


def selecting_2050(*inner: dict) -> dict:
    return {"id": "n", "select": {"period": 2050}, "playbook": steps(*inner)}


@pytest.mark.parametrize(
    ("chain", "message"),
    [
        pytest.param(
            [block("needs", "fake_requires_period", select={"period": 2050})],
            "which its own select removes",
            id="by-its-own-select",
        ),
        pytest.param(
            [selecting_2050(block("needs", "fake_requires_period"))],
            "which the data does not have at this point (it has: [])",
            id="inside-a-selecting-step",
        ),
        pytest.param(
            [block("excluding", "fake_excludes_period")],
            "select one member of 'period' on this step",
            id="excluded-and-present",
        ),
    ],
)
def test_a_step_sees_no_dimension_its_select_removes(build_playbook, chain, message):
    [issue] = build_playbook(with_period(steps(*chain))).find_issues({})
    assert issue.kind == "dims"
    assert message in issue.message


@pytest.mark.parametrize(
    "chain",
    [
        pytest.param(
            [block("excluding", "fake_excludes_period", select={"period": 2050})], id="selected"
        ),
        pytest.param([selecting_2050(block("excluding", "fake_excludes_period"))], id="nested"),
        pytest.param(
            [
                block("a", select={"period": 2050}),
                selecting_2050(block("b")),
                block("needs", "fake_requires_period"),
            ],
            id="back-after-the-step",
        ),
    ],
)
def test_a_selected_dimension_is_absent_within_its_step_only(build_playbook, chain):
    assert build_playbook(with_period(steps(*chain))).find_issues({}) == []


@pytest.mark.parametrize(
    ("chain", "selection", "issues"),
    [
        pytest.param([block("u", "fake_unselectable")], None, [], id="unselected"),
        pytest.param(
            [block("u", "fake_unselectable", select={"period": 2050})],
            None,
            [("dims", ("u",))],
            id="selected",
        ),
        pytest.param(
            [selecting_2050(block("u", "fake_unselectable"))],
            None,
            [("dims", ("n", "u"))],
            id="nested",
        ),
        pytest.param(
            [block("u", "fake_unselectable")],
            {"period": 2050},
            [("dims", ("u",))],
            id="selected-revision",
        ),
    ],
)
def test_a_block_that_is_not_selectable_runs_inside_no_selection(
    build_playbook, chain, selection, issues
):
    found = find_playbook_issues(
        build_playbook(with_period(steps(*chain))), {}, selection=selection
    )
    assert [(i.kind, i.step_path) for i in found] == issues


@pytest.mark.parametrize(
    ("selection", "issues"),
    [
        pytest.param(None, [("dims", ("excluding",))], id="whole-revision"),
        pytest.param({"period": 2050}, [], id="selected-revision"),
    ],
)
def test_a_revision_selected_to_a_member_lacks_its_dimension(build_playbook, selection, issues):
    pb = build_playbook(with_period(steps(block("excluding", "fake_excludes_period"))))
    found = find_playbook_issues(pb, {}, selection=selection)
    assert [(i.kind, i.step_path) for i in found] == issues


@pytest.mark.parametrize(
    ("member", "issues"),
    [
        pytest.param(2050, [], id="same-member"),
        pytest.param(2030, [("dims", ("a",))], id="another-member"),
        pytest.param("2050", [("dims", ("a",))], id="text-is-another-member"),
    ],
)
def test_a_step_may_select_again_the_member_its_revision_is_cut_to(build_playbook, member, issues):
    pb = build_playbook(with_period(steps(block("a", select={"period": member}))))
    found = find_playbook_issues(pb, {}, selection={"period": 2050})
    assert [(i.kind, i.step_path) for i in found] == issues


def test_a_dimension_the_data_starts_with_is_there(build_playbook):
    pb = build_playbook(with_period(steps(block("needs", "fake_requires_period"))))
    assert pb.find_issues({}) == []


def test_a_nested_playbook_needs_the_dimensions_its_data_starts_with(build_playbook):
    pb = build_playbook(steps({"id": "nested", "playbook": with_period(steps(block("a")))}))
    [issue] = pb.find_issues({})
    assert (issue.kind, issue.step_path) == ("dims", ("nested",))


def test_blocks_disagreeing_about_an_environment_are_reported(build_playbook):
    relocated = describe_block(FakeOtherEnv).description.model_copy(
        update={"name": "relocated", "manifest": "other/pixi.toml"}
    )
    catalogue = Catalogue(blocks={"relocated": relocated})
    pb = build_playbook(
        steps(block("first", "fake_other_env"), block("second", "relocated")), catalogue
    )
    assert found(pb, {}) == [("environment", ("second",))]


def test_an_issue_reads_well_when_printed(build_playbook):
    [issue] = build_playbook(steps(block("strict", "fake_strict_config"))).find_issues({})
    assert str(issue) == (
        "[config] step 'strict', setting 'required_field': this setting is required"
    )


RECORD = RecordContents(
    coordinates={"carrier": frozenset({"H2"})}, properties={"bus": frozenset({"zone"})}
)


@IMPORTED_OR_DESCRIBED
@pytest.mark.parametrize(
    ("settings", "problems"),
    [
        ({"by": "zone", "carriers": ["H2"]}, []),
        ({"by": "country"}, [("by",)]),
        ({"carriers": ["H2", "gas"]}, [("carriers", 1)]),
    ],
)
def test_a_setting_naming_part_of_the_record_must_name_something_in_it(
    build_playbook, prefix, settings, problems
):
    doc = steps(block("read", f"{prefix}fake_reads_record", **{"with": settings}))
    issues = find_playbook_issues(build_playbook(doc, DESCRIBED), {}, RECORD)
    assert [(i.kind, i.setting_path) for i in issues] == [("config", where) for where in problems]


def test_without_a_record_a_name_missing_from_it_is_not_reported(build_playbook):
    doc = steps(block("read", "fake_reads_record", **{"with": {"by": "country"}}))
    assert build_playbook(doc).find_issues({}) == []


@pytest.mark.parametrize(
    "listed",
    [
        [block("read", "fake_reads_record", select={"bus": "a"}, **{"with": {"by": "zone"}})],
        [
            {
                "id": "n",
                "select": {"bus": "a"},
                "playbook": steps(block("read", "fake_reads_record", **{"with": {"by": "zone"}})),
            }
        ],
    ],
)
def test_a_setting_cannot_name_a_dimension_its_step_selects(build_playbook, listed):
    pb = build_playbook({**steps(*listed), "initial_data": {"dims": ["bus"]}})
    issues = pb.find_issues({}, RECORD)
    assert [(i.kind, i.setting_path) for i in issues] == [("config", ("by",))]


MAKE_REGION = block("make", "fake_creates_bus_property", **{"with": {"name": "region"}})
READ_REGION = block("read", "fake_reads_record", **{"with": {"by": "region"}})


@pytest.mark.parametrize(
    ("listed", "problems"),
    [
        ([MAKE_REGION, READ_REGION], []),
        ([READ_REGION, MAKE_REGION], [("read",)]),
        ([{"id": "nested", "playbook": steps(MAKE_REGION)}, READ_REGION], []),
        ([MAKE_REGION, block("drop", "fake_removes_bus"), READ_REGION], [("read",)]),
    ],
)
def test_a_property_an_earlier_step_adds_can_be_named(build_playbook, listed, problems):
    pb = build_playbook(steps(*listed))
    assert [i.step_path for i in pb.find_issues({}, RECORD)] == problems
