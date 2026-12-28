# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Checking a playbook, and the inputs it is about to run with, before anything runs.

Settings are checked against the JSON schema of the block, whether the block can be
imported or only its catalogue description is there - the ordinary case for anything
driving playbooks from outside. The two have to give the same issues.
"""

from datetime import date
from typing import Annotated

import pytest

from playbook.blocks import (
    Catalogue,
    ConfigSchema,
    CreatesProperty,
    RecordContents,
    describe_block,
)
from playbook.blocks.tests.fakes import (
    FakeCreatesBusProperty,
    FakeNestedSettings,
    FakePassthrough,
    FakeReadsRecord,
    FakeStrictConfig,
    OptionalGroupConfig,
)
from playbook.playbooks.tests.specs import (
    RELOCATED,
    SPEC_PLAYBOOKS,
    SPEC_REQUIRED_INPUTS,
    STRING,
    block,
    steps,
    with_period,
)
from playbook.playbooks.validation import coordinate_dims, find_playbook_issues

DESCRIBED = Catalogue(
    blocks={
        f"described_{block.name}": block.description.model_copy(
            update={"name": f"described_{block.name}"}
        )
        for block in map(
            describe_block,
            [
                FakeStrictConfig,
                FakePassthrough,
                FakeNestedSettings,
                FakeReadsRecord,
                FakeCreatesBusProperty,
            ],
        )
    }
)
IMPORTED_OR_DESCRIBED = pytest.mark.parametrize("prefix", ["", "described_"])
AGGREGATE = {"type": "dict", "properties": {"bus": {"type": "string", "default": "busmap"}}}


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


@pytest.mark.parametrize(
    ("inputs", "read", "instead"),
    [
        ({}, "nope", "The playbook declares no inputs, so declare 'nope' under `inputs`"),
        ({"mode": STRING, "size": STRING}, "nope", "Read one of 'mode', 'size'"),
        ({"mode": STRING}, "mode.x", "It has no entries, so read inputs.mode"),
        ({"aggregate": AGGREGATE}, "aggregate.x", "Read one of inputs.aggregate.bus"),
    ],
)
def test_a_reference_issue_says_what_to_read_instead(build_playbook, inputs, read, instead):
    pb = build_playbook(
        steps(block("a", **{"with": {"label": f"${{{{ inputs.{read} }}}}"}}), **inputs)
    )
    [issue] = pb.find_issues()
    assert issue.message.endswith(f". {instead}")


def test_a_nested_playbook_given_an_input_it_does_not_have_is_reported(
    build_playbook, spec_catalogue
):
    nested = {"id": "plan", "playbook": "capacity_expansion", "with": {"solvr": "highs"}}
    [issue] = build_playbook(steps(nested), spec_catalogue).find_issues()
    assert (issue.kind, issue.step_path, issue.input_path) == ("reference", ("plan",), ("solvr",))


@pytest.mark.parametrize(
    ("given", "issues"),
    [
        ({"size": 5}, [("inputs.invalid_value", ()), ("settings.unknown_key", ("b",))]),
        ({}, [("inputs.required", ()), ("settings.unknown_key", ("b",))]),
    ],
)
def test_a_wrong_input_and_a_wrong_setting_are_reported_together(build_playbook, given, issues):
    doc = steps(
        block("a", **{"with": {"label": "${{ inputs.size }}"}}),
        block("b", **{"with": {"lable": "typo"}}),
        size={"type": "string", "required": True},
    )
    found = build_playbook(doc).find_issues(given)
    assert [(i.code, i.step_path) for i in found] == issues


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
    assert {(i.kind, i.step_path) for i in issues} == {("settings", ("a",))}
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


@IMPORTED_OR_DESCRIBED
@pytest.mark.parametrize(
    ("name", "settings", "expected"),
    [
        pytest.param("fake_reads_record", {"carriers": ("wind",)}, [], id="tuple"),
        pytest.param("fake_nested_settings", {"start": date(2030, 1, 1)}, [], id="date"),
        pytest.param(
            "fake_nested_settings", {"group": OptionalGroupConfig(size=2)}, [], id="settings"
        ),
        pytest.param("fake_reads_record", {"carriers": (1,)}, [("carriers", 0)], id="wrong-item"),
        pytest.param(
            "fake_strict_config", {"required_field": object()}, [("required_field",)], id="no-json"
        ),
    ],
)
def test_a_python_value_is_checked_as_the_json_it_is_written_as(
    build_playbook, prefix, name, settings, expected
):
    pb = build_playbook(steps(block("a", f"{prefix}{name}", **{"with": settings})), DESCRIBED)
    assert [i.setting_path for i in pb.find_issues({})] == expected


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
    assert found(pb, {"on": True}) == [("settings", ("a",))]


@pytest.mark.parametrize(
    ("doc", "message"),
    [
        pytest.param(
            steps(block("needs", "fake_requires_period")), "The data has no dimension", id="never"
        ),
        pytest.param(
            with_period(
                steps(
                    block("collapse", "fake_removes_period"),
                    block("needs", "fake_requires_period"),
                )
            ),
            "because step 'collapse' removed 'period'",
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
            "because step 'nested' removed 'period'",
            id="removed-by-a-nested-playbook",
        ),
        pytest.param(
            with_period(
                steps(
                    {"id": "nested", "playbook": steps(block("c", "fake_removes_period"))},
                    block("needs", "fake_requires_period"),
                )
            ),
            "because step 'nested' removed 'period'",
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
            "which the data does not have at this point. The data has no dimension",
            id="inside-a-selecting-step",
        ),
        pytest.param(
            [block("excluding", "fake_excludes_period")],
            "Select one member of 'period' on this step",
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
    pb = build_playbook(
        steps(block("first", "fake_other_env"), block("second", "relocated")), RELOCATED
    )
    assert found(pb, {}) == [("environment", ("second",))]


def test_an_issue_reads_well_when_printed(build_playbook):
    [issue] = build_playbook(steps(block("strict", "fake_strict_config"))).find_issues({})
    assert str(issue) == (
        "[settings.required] step 'strict', setting 'required_field': "
        "this setting is required. Give it a value"
    )


RECORD = RecordContents(
    dims={"carrier": "varchar", "bus": "varchar"},
    coordinates={"carrier": frozenset({"H2"}), "bus": frozenset({"a"})},
    properties={"bus": frozenset({"zone"})},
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
    assert [(i.kind, i.setting_path) for i in issues] == [("settings", where) for where in problems]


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
    issues = build_playbook(steps(*listed)).find_issues({}, RECORD)
    assert [(i.kind, i.setting_path) for i in issues] == [("settings", ("by",))]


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


@IMPORTED_OR_DESCRIBED
@pytest.mark.parametrize(
    ("name", "between", "problems"),
    [
        ("region", [], []),
        ("region", [{**MAKE_REGION, "id": "earlier"}], [("make",)]),
        ("zone", [block("drop", "fake_removes_bus")], []),
    ],
    ids=["new", "earlier-step", "dimension-removed"],
)
def test_a_new_property_needs_a_name_nothing_before_it_has(
    build_playbook, prefix, name, between, problems
):
    make = block("make", f"{prefix}fake_creates_bus_property", **{"with": {"name": name}})
    issues = find_playbook_issues(build_playbook(steps(*between, make), DESCRIBED), {}, RECORD)
    assert [(i.step_path, i.setting_path) for i in issues] == [
        (path, ("name",)) for path in problems
    ]


class NewNameConfig(ConfigSchema):
    name: Annotated[str, CreatesProperty("bus")] = "zone"


class NewNamesConfig(NewNameConfig):
    group: NewNameConfig = NewNameConfig()
    others: list[NewNameConfig] = []


@pytest.mark.parametrize(
    ("given", "paths"),
    [
        ({}, [("name",), ("group", "name")]),
        ({"name": "zone", "group": {"name": "zone"}}, [("name",), ("group", "name")]),
        ({"name": "new", "group": {}}, [("group", "name")]),
        ({"name": "new", "group": {"name": "newer"}, "others": [{}]}, [("others", 0, "name")]),
        ({"name": "new", "group": {"name": "newer"}}, []),
    ],
    ids=["left-out", "given", "nested", "listed", "new"],
)
def test_a_default_name_that_is_taken_is_reported_as_one_that_is_given(
    build_playbook, given, paths
):
    schema = {"config_schema": NewNamesConfig.model_json_schema()}
    described = describe_block(FakeCreatesBusProperty).description.model_copy(update=schema)
    catalogue = Catalogue(blocks={"names": described.model_copy(update={"name": "names"})})
    doc = steps(block("make", "names", **{"with": given}))
    issues = build_playbook(doc, catalogue).find_issues({}, RECORD)
    assert [i.setting_path for i in issues] == paths
    assert all("already has properties with the names ['zone']" in i.message for i in issues)


def test_a_refused_label_lists_only_some_of_many(build_playbook):
    labels = frozenset(f"c{i:03}" for i in range(500))
    doc = steps(block("read", "fake_reads_record", **{"with": {"carriers": ["gas"]}}))
    record = RecordContents(dims={"carrier": "varchar"}, coordinates={"carrier": labels})
    [issue] = build_playbook(doc).find_issues({}, record)
    assert issue.message.endswith("'c009'] and 490 more")


TIMES = RecordContents(
    dims={
        "period": "bigint",
        "timestep": "timestamp",
        "scenario": "varchar",
        "weight": "double",
        "snapshot": "struct",
    },
    coordinates={
        "period": frozenset({2030, 2050}),
        "timestep": frozenset({"2030-01-01T00:00:00"}),
        "scenario": frozenset({"low"}),
        "weight": frozenset({0.5}),
    },
    struct_fields={"snapshot": {"period": "period", "timestep": "timestep"}},
)


@pytest.mark.parametrize(
    ("select", "codes"),
    [
        ({"period": 2030}, []),
        ({"period": 2031}, ["dims.member_missing"]),
        ({"period": "2030"}, ["dims.member_type"]),
        ({"scenario": "low"}, []),
        ({"scenario": 1}, ["dims.member_type"]),
        ({"weight": "0.5"}, []),
        ({"weight": 1}, ["dims.member_missing"]),
        ({"weight": "heavy"}, ["dims.member_type"]),
        ({"timestep": "2030-01-01"}, []),
        ({"timestep": "2030-01-01T01:00:00"}, ["dims.member_missing"]),
        ({"timestep": "first"}, ["dims.member_type"]),
        ({"snapshot": 2030}, ["dims.multi_dimension"]),
        ({"country": "BE"}, ["dims.dim_missing"]),
    ],
)
@pytest.mark.parametrize("nested", [False, True])
def test_a_select_has_to_name_a_label_of_the_record(build_playbook, nested, select, codes):
    step = {"id": "a", "select": select}
    doc = steps({**step, "playbook": steps(block("b"))} if nested else {**block("a"), **step})
    issues = build_playbook(doc).find_issues({}, TIMES)
    assert [(i.code, i.step_path) for i in issues] == [(code, ("a",)) for code in codes]


PERIOD_INPUT = {"type": "coordinate", "dim": "period", "default": 2050}
PERIOD_INPUTS = {
    "one": PERIOD_INPUT,
    "many": {"type": "list", "items": {"type": "coordinate", "dim": "period"}},
    "group": {"type": "dict", "properties": {"year": PERIOD_INPUT}},
}


@pytest.mark.parametrize(
    ("given", "paths"),
    [
        ({}, []),
        ({"one": 2031}, [("one",)]),
        ({"many": [2030, 2031]}, [("many", "1")]),
        ({"group": {"year": 2031}}, [("group", "year")]),
    ],
)
def test_a_label_an_input_gives_is_an_issue_of_that_input_alone(build_playbook, given, paths):
    selecting = [
        block("a", select={"period": "${{ inputs.one }}"}),
        block("b", select={"period": "${{ inputs.group.year }}"}),
    ]
    issues = build_playbook(steps(*selecting, **PERIOD_INPUTS)).find_issues(given, TIMES)
    assert [(i.code, i.step_path, i.input_path) for i in issues] == [
        ("dims.member_missing", (), path) for path in paths
    ]


@pytest.mark.parametrize("stated", [[], ["period", "country"]], ids=["nothing", "too-much"])
def test_with_a_record_its_dimensions_replace_those_the_playbook_states(build_playbook, stated):
    listed = [
        block("has", "fake_requires_period"),
        {"id": "n", "playbook": steps(block("nested", "fake_requires_period"))},
        block("drops", "fake_removes_period"),
        block("lacks", "fake_requires_period"),
    ]
    pb = build_playbook({**steps(*listed), "initial_data": {"dims": stated}})
    issues = pb.find_issues({}, TIMES)
    assert [(i.code, i.step_path) for i in issues] == [("dims.dim_missing", ("lacks",))]


def test_the_dimensions_to_read_are_those_a_label_is_named_of(build_playbook):
    inner = steps(block("b", "fake_reads_record"))
    nested = {"id": "n", "select": {"node": "a"}, "playbook": inner}
    pb = build_playbook(steps(nested, block("a", select={"scenario": "low"}), **PERIOD_INPUTS))
    assert coordinate_dims(pb) == {"node", "carrier", "scenario", "period"}


CONDITIONAL_PERIOD = {
    "mode": {"type": "choice", "options": ["overnight", "myopic"], "default": "overnight"},
    "period": {"type": "number", "default": 2050, "if": "${{ inputs.mode == 'overnight' }}"},
}


@pytest.mark.parametrize(
    ("step", "issues"),
    [
        (
            block(
                "a",
                **{
                    "if": "${{ inputs.mode == 'overnight' }}",
                    "with": {"label": "${{ inputs.period }}"},
                },
            ),
            [],
        ),
        (block("a", **{"with": {"label": "${{ inputs.period }}"}}), [("a",)]),
        (block("a", **{"if": "${{ inputs.period == null }}"}), [("a",)]),
        (block("a", **{"if": "${{ inputs.period != null }}"}), []),
    ],
)
def test_a_step_that_runs_and_reads_a_skipped_input_is_reported(build_playbook, step, issues):
    pb = build_playbook(steps(step, **CONDITIONAL_PERIOD))
    found = pb.find_issues({"mode": "myopic", "period": 2030})
    assert [(i.code, i.step_path, i.input_path) for i in found] == [
        ("structure.skipped_input_read", path, ("period",)) for path in issues
    ]


@pytest.mark.parametrize(
    ("with_", "issues"),
    [({}, []), ({"mode": "myopic"}, [("structure.inherited_input_if", ("n",), ("period",))])],
)
def test_an_inherited_input_keeps_its_if_only_with_the_inputs_it_reads(
    build_playbook, with_, issues
):
    nested = {
        "id": "n",
        "playbook": steps(
            block("a", **{"with": {"label": "${{ inputs.period }}"}}), **CONDITIONAL_PERIOD
        ),
        "inputs": "inherit",
        "with": with_,
    }
    found = build_playbook(steps(nested)).find_issues()
    assert [(i.code, i.step_path, i.input_path) for i in found] == issues


def test_without_a_record_a_nested_playbook_keeps_the_dimensions_it_states(build_playbook):
    nested = {**steps(block("inner", "fake_requires_period")), "initial_data": {"dims": ["period"]}}
    listed = [block("lacks", "fake_requires_period"), {"id": "n", "playbook": nested}]
    issues = build_playbook(steps(*listed)).find_issues({})
    assert [(i.code, i.step_path) for i in issues] == [
        ("dims.dim_missing", ("lacks",)),
        ("dims.dim_missing", ("n",)),
    ]
