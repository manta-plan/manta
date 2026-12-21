# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import pytest

from playbook.playbooks.inputs import check_inputs, resolve_inputs
from playbook.playbooks.issues import PlaybookHasIssuesError
from playbook.playbooks.syntax import PlaybookDoc
from playbook.playbooks.tests.specs import spec_doc

CAPACITY_EXPANSION_INPUTS = spec_doc("capacity_expansion").inputs
DEFAULTS = {
    "snapshot": None,
    "bus": None,
    "resolution": "3h",
    "expansion_method": "overnight",
    "solver": "highs",
}


@pytest.mark.parametrize(
    ("given", "changed"),
    [
        ({}, {}),
        ({"solver": "gurobi"}, {"solver": "gurobi"}),
        ({"bus": "busmap_country"}, {"bus": "busmap_country"}),
    ],
)
def test_given_values_are_merged_over_the_defaults(given, changed):
    assert resolve_inputs(CAPACITY_EXPANSION_INPUTS, given) == {**DEFAULTS, **changed}


@pytest.mark.parametrize(
    ("given", "input_path"),
    [
        ({"solvr": "highs"}, ("solvr",)),
        ({"bus": 3}, ("bus",)),
        ({"solver": "cplex"}, ("solver",)),
        ({"resolution": 3}, ("resolution",)),
    ],
)
def test_a_value_that_does_not_fit_is_reported_with_its_path(given, input_path):
    with pytest.raises(PlaybookHasIssuesError) as raised:
        resolve_inputs(CAPACITY_EXPANSION_INPUTS, given)
    [issue] = raised.value.issues
    assert (issue.kind, issue.input_path) == ("inputs", input_path)


def test_every_value_that_does_not_fit_is_reported_at_once():
    with pytest.raises(PlaybookHasIssuesError) as raised:
        resolve_inputs(CAPACITY_EXPANSION_INPUTS, {"solver": "cplex", "region": "x"})
    assert {issue.input_path for issue in raised.value.issues} == {("solver",), ("region",)}


SPECS = PlaybookDoc.model_validate(
    {
        "name": "typed",
        "inputs": {
            "count": {"type": "number", "required": True, "minimum": 0, "maximum": 10},
            "flag": {"type": "boolean", "default": False},
            "note": {"type": "string"},
            "level": {"type": "choice", "options": [1, 2], "default": 1},
        },
        "steps": [{"id": "a", "block": "b"}],
    }
).inputs
GIVEN = {"count": 2.5}


@pytest.mark.parametrize(
    ("given", "changed"),
    [
        ({}, {}),
        ({"note": None}, {}),
        ({"note": "x", "flag": True}, {"note": "x", "flag": True}),
    ],
)
def test_an_optional_input_left_out_takes_its_default_or_null(given, changed):
    resolved = resolve_inputs(SPECS, {**GIVEN, **given})
    assert resolved == {"count": 2.5, "flag": False, "note": None, "level": 1, **changed}


@pytest.mark.parametrize(
    ("given", "input_path"),
    [
        ({"count": None}, ("count",)),
        ({"count": True}, ("count",)),
        ({"count": float("nan")}, ("count",)),
        ({"flag": None}, ("flag",)),
        ({"flag": "yes"}, ("flag",)),
        ({"level": True}, ("level",)),
    ],
)
def test_a_missing_null_or_mistyped_value_is_reported(given, input_path):
    with pytest.raises(PlaybookHasIssuesError) as raised:
        resolve_inputs(SPECS, {**GIVEN, **given})
    assert [issue.input_path for issue in raised.value.issues] == [input_path]


@pytest.mark.parametrize("count", [0, 10])
def test_a_number_on_its_bound_fits(count):
    assert resolve_inputs(SPECS, {"count": count})["count"] == count


@pytest.mark.parametrize(
    ("spec", "given", "path", "message"),
    [
        ({"type": "choice", "options": [0, 1]}, True, ("value",), "True is not one of [0, 1]"),
        ({"type": "number"}, True, ("value",), "True is not a number"),
        ({"type": "integer"}, True, ("value",), "True is not an integer"),
        ({"type": "integer"}, 730.0, ("value",), "730.0 is not an integer"),
        ({"type": "integer"}, 730.5, ("value",), "730.5 is not an integer"),
        ({"type": "integer", "minimum": 1}, 0, ("value",), "0 is less than the minimum 1"),
        ({"type": "number", "minimum": 0}, -0.5, ("value",), "-0.5 is less than the minimum 0"),
        ({"type": "number", "maximum": 10}, 11, ("value",), "11 is greater than the maximum 10"),
        (
            {"type": "list", "items": {"type": "integer"}},
            [1, 2.5],
            ("value", "1"),
            "2.5 is not an integer",
        ),
        (
            {"type": "list", "items": {"type": "choice", "options": [0, 1]}},
            [1, True],
            ("value", "1"),
            "True is not one of [0, 1]",
        ),
    ],
)
def test_a_value_that_does_not_fit_is_reported_with_why(spec, given, path, message):
    inputs = PlaybookDoc.model_validate(
        {"name": "x", "inputs": {"value": spec}, "steps": [{"id": "a", "block": "b"}]}
    ).inputs
    with pytest.raises(PlaybookHasIssuesError) as raised:
        resolve_inputs(inputs, {"value": given})
    assert [(i.input_path, i.message) for i in raised.value.issues] == [(path, message)]


def test_a_required_input_left_out_is_reported():
    with pytest.raises(PlaybookHasIssuesError, match="'count': is required"):
        resolve_inputs(SPECS, {})


STRUCTURED = PlaybookDoc.model_validate(
    {
        "name": "structured",
        "inputs": {
            "period": {"type": "coordinate", "dim": "period", "default": 2050},
            "years": {"type": "list", "items": {"type": "number"}, "default": [2030]},
            "periods": {"type": "list", "items": {"type": "coordinate", "dim": "period"}},
            "aggregate": {
                "type": "dict",
                "properties": {
                    "bus": {"type": "string", "default": "busmap"},
                    "entity": {"type": "string"},
                },
            },
        },
        "steps": [{"id": "a", "block": "b"}],
    }
).inputs


@pytest.mark.parametrize(
    ("given", "changed"),
    [
        ({}, {}),
        ({"period": "2040"}, {"period": "2040"}),
        ({"period": 2040}, {"period": 2040}),
        ({"years": []}, {"years": []}),
        ({"years": [2040, 2050.5]}, {"years": [2040, 2050.5]}),
        ({"periods": [2040, "w1"]}, {"periods": [2040, "w1"]}),
        (
            {"aggregate": {"entity": "carrier"}},
            {"aggregate": {"bus": "busmap", "entity": "carrier"}},
        ),
    ],
)
def test_a_coordinate_keeps_its_type_and_a_dict_keeps_the_defaults_of_the_entries_it_leaves_out(
    given, changed
):
    defaults = {
        "period": 2050,
        "years": [2030],
        "periods": None,
        "aggregate": {"bus": "busmap", "entity": None},
    }
    assert resolve_inputs(STRUCTURED, given) == {**defaults, **changed}


@pytest.mark.parametrize(
    ("given", "input_path", "message"),
    [
        ({"period": 20.5}, ("period",), "20.5 is not a coordinate"),
        ({"period": True}, ("period",), "True is not a coordinate"),
        ({"years": "2030"}, ("years",), "'2030' is not a list"),
        ({"years": [2030, "2040"]}, ("years", "1"), "'2040' is not a number"),
        ({"years": [True]}, ("years", "0"), "True is not a number"),
        ({"periods": [None]}, ("periods", "0"), "None is not a coordinate"),
        (
            {"aggregate": "busmap"},
            ("aggregate",),
            "'busmap' is not a dict. Give a dict with one or more of the entries 'bus', 'entity'",
        ),
        (
            {"aggregate": None},
            ("aggregate",),
            "cannot be null. Give it a value, or leave it out to use the default "
            "{'bus': 'busmap', 'entity': None}",
        ),
        ({"aggregate": {"bus": 1}}, ("aggregate", "bus"), "1 is not a string"),
        (
            {"aggregate": {"bus": None}},
            ("aggregate", "bus"),
            "cannot be null. Give it a value, or leave it out to use the default 'busmap'",
        ),
        (
            {"aggregate": {"region": "x"}},
            ("aggregate", "region"),
            "is not an input. Give only 'bus', 'entity'",
        ),
    ],
)
def test_a_structured_value_that_does_not_fit_is_reported_with_its_path(given, input_path, message):
    with pytest.raises(PlaybookHasIssuesError) as raised:
        resolve_inputs(STRUCTURED, given)
    [issue] = raised.value.issues
    assert (issue.input_path, issue.message) == (input_path, message)


CONDITIONAL = PlaybookDoc.model_validate(
    {
        "name": "conditional",
        "inputs": {
            "period": {
                "type": "coordinate",
                "dim": "period",
                "default": 2050,
                "if": "${{ inputs.expansion_mode == 'overnight' }}",
            },
            "expansion_mode": {
                "type": "choice",
                "options": ["overnight", "myopic"],
                "default": "overnight",
            },
            "window": {"type": "integer", "required": True, "if": "${{ inputs.period == null }}"},
        },
        "steps": [{"id": "a", "block": "b"}],
    }
).inputs


@pytest.mark.parametrize(
    ("given", "values", "skipped"),
    [
        (
            {"window": 1},
            {"period": 2050, "expansion_mode": "overnight", "window": None},
            {"window"},
        ),
        (
            {"expansion_mode": "myopic", "period": "x", "window": 1},
            {"period": None, "expansion_mode": "myopic", "window": 1},
            {"period"},
        ),
    ],
)
def test_an_input_whose_if_is_false_is_skipped_and_drops_its_value(given, values, skipped):
    checked = check_inputs(CONDITIONAL, given)
    assert (checked.values, checked.skipped, checked.issues) == (values, skipped, [])


def test_an_input_whose_if_reads_an_input_with_an_issue_is_not_skipped():
    checked = check_inputs(CONDITIONAL, {"expansion_mode": "perfect"})
    assert checked.skipped == {"window"}
    checked = check_inputs(CONDITIONAL, {"expansion_mode": "myopic", "window": "x"})
    assert [i.input_path for i in checked.issues] == [("window",)]
    assert checked.skipped == {"period"}


@pytest.mark.parametrize(
    ("given", "values", "unresolved"),
    [
        ({"expansion_mode": "perfect"}, {"expansion_mode": "overnight"}, set()),
        ({"period": 2.5}, {"period": 2050}, {"window"}),
        ({"expansion_mode": "myopic"}, {"window": None}, {"window"}),
    ],
)
def test_an_input_with_an_issue_takes_its_default_or_stays_unresolved(given, values, unresolved):
    checked = check_inputs(CONDITIONAL, given)
    assert {name: checked.values[name] for name in values} == values
    assert checked.unresolved == unresolved
    assert checked.issues != []
