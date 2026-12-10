# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import pytest
from jsonschema import Draft202012Validator
from pydantic import ValidationError

from playbook.playbooks.syntax import BlockStepDoc, PlaybookDoc, PlaybookStepDoc
from playbook.playbooks.tests.specs import SPEC_PLAYBOOKS, spec_doc, spec_raw


def one_step(step: dict) -> dict:
    return {"name": "x", "steps": [step]}


def one_select(select: dict) -> dict:
    return one_step({"id": "a", "block": "b", "select": select})


def one_input(spec: dict) -> dict:
    return {"name": "x", "inputs": {"value": spec}, "steps": [{"id": "a", "block": "b"}]}


@pytest.mark.parametrize("name", SPEC_PLAYBOOKS)
def test_a_spec_playbook_survives_being_written_out_and_read_back(name):
    doc = spec_doc(name)
    written = doc.model_dump(
        mode="json", by_alias=True, exclude_unset=True, exclude_computed_fields=True
    )
    assert PlaybookDoc.model_validate(written) == doc


def test_a_written_out_step_keeps_the_if_and_with_keys():
    written = spec_doc("capacity_expansion").model_dump(by_alias=True, exclude_unset=True)
    assert written["steps"][0]["if"] == "${{ inputs.snapshot != null }}"
    assert written["steps"][0]["with"]["method"] == "resample"


def test_each_kind_of_step_is_told_apart():
    plan, partition, _ = spec_doc("expand_and_dispatch").steps
    assert isinstance(plan, PlaybookStepDoc)
    assert (plan.playbook, plan.inputs) == ("capacity_expansion", "inherit")
    assert isinstance(partition, BlockStepDoc)


@pytest.mark.parametrize("member", ["w1", 2050, "${{ inputs.period }}", "w${{ inputs.week }}"])
@pytest.mark.parametrize("kind", [{"block": "b"}, {"playbook": "c"}])
def test_a_step_selects_a_member_as_written(kind, member):
    step = {"id": "a", "select": {"period": member}, **kind}
    [parsed] = PlaybookDoc.model_validate(one_step(step)).steps
    assert parsed.select == {"period": member}


@pytest.mark.parametrize(
    "doc",
    [
        pytest.param({"name": "x", "steps": []}, id="no-steps"),
        pytest.param({"name": "x", "steps": [{"id": "a", "block": "b"}], "extra": 1}, id="extra"),
        pytest.param(one_step({"id": "a"}), id="step-runs-nothing"),
        pytest.param(one_step({"id": "a", "block": "b", "playbook": "c"}), id="block-and-playbook"),
        pytest.param(one_step({"id": "a", "block": "b", "inputs": "inherit"}), id="block-inherit"),
        pytest.param(one_step({"id": "a", "block": "b", "when": {}}), id="unknown-step-key"),
        pytest.param(one_step({"id": "a-b", "block": "b"}), id="bad-id"),
        pytest.param(one_step({"name": "a", "block": "b"}), id="name-not-id"),
        pytest.param(one_step({"id": "a", "block": "b", "if": "inputs.x"}), id="if-not-expr"),
        pytest.param(
            one_step({"id": "a", "block": "b", "if": "at ${{ inputs.x }}"}),
            id="if-partial-expr",
        ),
        pytest.param(
            one_step({"id": "a", "block": "b", "with": {"x": ["${{ matrix.x }}"]}}),
            id="with-unknown-root",
        ),
        pytest.param(
            one_step({"id": "a", "block": "b", "with": "${{ inputs.x }}"}), id="block-with-expr"
        ),
        pytest.param(
            one_step({"id": "a", "block": "b", "if": "${{ steps.c.record.x }}"}), id="if-steps"
        ),
        pytest.param(
            one_step({"id": "a", "block": "b", "with": {"x": ["${{ steps.c.record }}"]}}),
            id="with-steps",
        ),
        pytest.param(
            one_step({"id": "a", "playbook": "c", "with": "${{ steps.c.record }}"}),
            id="playbook-with-steps",
        ),
        pytest.param(one_select({"period": "${{ inputs.x"}), id="select-bad-expr"),
        pytest.param(one_select({"period": "${{ steps.c.record }}"}), id="select-steps"),
        pytest.param(one_select({"period": True}), id="select-bool"),
        pytest.param(one_select({"period": 20.5}), id="select-fraction"),
        pytest.param(one_select({"period": [2030, 2050]}), id="select-list"),
        pytest.param(one_select({"a-b": 1}), id="select-bad-name"),
        pytest.param(one_input({"type": "text"}), id="unknown-input-type"),
        pytest.param(one_input({"default": 1}), id="input-without-type"),
        pytest.param(one_input({"type": "string", "default": 1}), id="string-default-number"),
        pytest.param(one_input({"type": "number", "default": "3"}), id="number-default-string"),
        pytest.param(one_input({"type": "number", "default": True}), id="number-default-bool"),
        pytest.param(one_input({"type": "boolean", "default": "yes"}), id="boolean-default-string"),
        pytest.param(one_input({"type": "choice", "options": ["a", True]}), id="choice-bool"),
        pytest.param(
            one_input({"type": "choice", "options": ["a"], "default": "b"}),
            id="choice-default-not-an-option",
        ),
        pytest.param(one_input({"type": "choice", "options": []}), id="choice-no-options"),
        pytest.param(
            one_input({"type": "string", "required": True, "default": "a"}),
            id="required-with-default",
        ),
        pytest.param(one_input({"type": "string", "required": "yes"}), id="required-not-bool"),
        pytest.param(one_input({"type": "coordinate", "default": 2050}), id="coordinate-no-dim"),
        pytest.param(
            one_input({"type": "coordinate", "dim": "period", "default": 20.5}),
            id="coordinate-default-fraction",
        ),
        pytest.param(
            one_input({"type": "list", "items": {"type": "string"}, "default": "a"}),
            id="list-default-text",
        ),
        pytest.param(one_input({"type": "list", "default": [1]}), id="list-no-items"),
        pytest.param(
            one_input({"type": "list", "items": {"type": "number"}, "default": [1, "a"]}),
            id="list-default-entry-wrong-type",
        ),
        pytest.param(
            one_input({"type": "list", "items": {"type": "number"}, "default": [None]}),
            id="list-default-entry-null",
        ),
        pytest.param(
            one_input(
                {"type": "list", "items": {"type": "choice", "options": ["a"]}, "default": ["b"]}
            ),
            id="list-default-entry-not-an-option",
        ),
        pytest.param(
            one_input({"type": "list", "items": {"type": "coordinate"}}),
            id="list-coordinate-no-dim",
        ),
        pytest.param(
            one_input({"type": "list", "items": {"type": "list", "items": {"type": "number"}}}),
            id="list-of-lists",
        ),
        pytest.param(
            one_input({"type": "list", "items": {"type": "number", "default": 1}}),
            id="list-item-default",
        ),
        pytest.param(one_input({"type": "dict", "properties": {}}), id="dict-no-properties"),
        pytest.param(
            one_input({"type": "dict", "properties": {"a": {"type": "dict"}}}), id="dict-in-dict"
        ),
        pytest.param(
            one_input({"type": "dict", "properties": {"a": {"type": "string"}}, "default": {}}),
            id="dict-default",
        ),
        pytest.param(
            one_input({"type": "dict", "properties": {"a": {"type": "string"}}, "required": True}),
            id="dict-required",
        ),
        pytest.param(
            {
                "name": "x",
                "inputs": {"a-b": {"type": "string"}},
                "steps": [{"id": "a", "block": "b"}],
            },
            id="bad-input-name",
        ),
    ],
)
def test_a_malformed_document_is_refused(doc):
    with pytest.raises(ValidationError):
        PlaybookDoc.model_validate(doc)


@pytest.mark.parametrize(
    ("spec", "field", "value"),
    [
        ({"type": "number", "default": 3}, "default", 3),
        ({"type": "choice", "options": [1, 2.5, "a"], "default": 1}, "options", [1, 2.5, "a"]),
        ({"type": "coordinate", "dim": "period", "default": 2050}, "default", 2050),
        ({"type": "list", "items": {"type": "number"}, "default": [1, 2.5]}, "default", [1, 2.5]),
        (
            {"type": "list", "items": {"type": "coordinate", "dim": "period"}, "default": [2050]},
            "items",
            {"type": "coordinate", "dim": "period"},
        ),
        (
            {"type": "dict", "properties": {"bus": {"type": "string", "default": "busmap"}}},
            "properties",
            {
                "bus": {
                    "type": "string",
                    "default": "busmap",
                    "description": None,
                    "required": False,
                }
            },
        ),
        (
            {"type": "dict", "properties": {"bus": {"type": "string", "default": "busmap"}}},
            "default",
            {"bus": "busmap"},
        ),
        (
            {"type": "dict", "properties": {"bus": {"type": "string", "required": True}}},
            "required",
            True,
        ),
    ],
)
def test_an_input_keeps_its_values_as_written(spec, field, value):
    written = PlaybookDoc.model_validate(one_input(spec)).model_dump(mode="json")
    assert written["inputs"]["value"][field] == value


@pytest.mark.parametrize("name", SPEC_PLAYBOOKS)
def test_a_spec_playbook_fits_the_document_schema(name):
    Draft202012Validator(PlaybookDoc.model_json_schema()).validate(spec_raw(name))
