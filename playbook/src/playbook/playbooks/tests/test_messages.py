# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Each issue code, and a message for it that a user can read without knowing Python."""

import re
from typing import get_args

import pytest

from playbook.blocks import Catalogue, describe_block
from playbook.blocks.tests.fakes import FakeOtherEnv
from playbook.playbooks.issues import (
    PLAYBOOK_ISSUE_CODES,
    PlaybookHasIssuesError,
    PlaybookIssue,
    PlaybookIssueKind,
)
from playbook.playbooks.playbook import PlaybookStep
from playbook.playbooks.settings import apply_settings
from playbook.playbooks.validation import find_playbook_issues

UNREADABLE = re.compile(
    r"""NoneType|<class |object at 0x|https?://|['"]['"]\w|\w['"]['"]|valid under"""
)


def steps(*listed: dict, dims: tuple[str, ...] = (), **inputs: dict) -> dict:
    return {
        "name": "p",
        "initial_data": {"dims": list(dims)},
        "inputs": inputs,
        "steps": list(listed),
    }


def block(step_id: str, name: str = "fake_passthrough", **extra: object) -> dict:
    return {"id": step_id, "block": name, **extra}


def labelled(expression: str) -> dict:
    return block("a", **{"with": {"label": expression}})


STRING = {"type": "string", "default": "a"}
CONDITIONAL = {
    "mode": {"type": "choice", "options": ["overnight", "myopic"], "default": "myopic"},
    "period": {"type": "number", "default": 2050, "if": "${{ inputs.mode == 'overnight' }}"},
}
INHERITING = {
    "id": "n",
    "playbook": steps(labelled("${{ inputs.period }}"), **CONDITIONAL),
    "inputs": "inherit",
}
FOUND = {
    "structure.duplicate_step_id": (steps(block("a"), block("a")), {}, None),
    "structure.inherited_input_taken": (
        steps({**INHERITING, "with": {}}, period=STRING),
        {},
        None,
    ),
    "structure.inherited_input_if": (steps({**INHERITING, "with": {"mode": "myopic"}}), {}, None),
    "structure.skipped_input_read": (
        steps(labelled("${{ inputs.period }}"), **CONDITIONAL),
        {},
        None,
    ),
    "reference.whole_inputs": (steps(labelled("${{ inputs }}")), {}, None),
    "reference.unknown_input": (steps(labelled("${{ inputs.nope }}")), {}, None),
    "reference.unknown_entry": (steps(labelled("${{ inputs.mode.x }}"), mode=STRING), {}, None),
    "reference.nested_input_unknown": (
        steps({"id": "n", "playbook": steps(block("a")), "with": {"solvr": "highs"}}),
        {},
        None,
    ),
    "inputs.unknown": (steps(block("a")), {"nope": 1}, None),
    "inputs.required": (steps(block("a"), size={"type": "string", "required": True}), {}, None),
    "inputs.null": (steps(block("a"), size=STRING), {"size": None}, None),
    "inputs.not_a_dict": (
        steps(block("a"), group={"type": "dict", "properties": {"a": STRING}}),
        {"group": 1},
        None,
    ),
    "inputs.invalid_value": (steps(block("a"), size=STRING), {"size": 1}, None),
    "inputs.if_unevaluatable": (
        steps(block("a"), mode=STRING, size={"type": "string", "if": "${{ inputs.mode > 1 }}"}),
        {},
        None,
    ),
    "inputs.unevaluatable": (steps(labelled("${{ inputs.size < 1 }}"), size=STRING), {}, None),
    "dims.coordinate_dim_mismatch": (
        steps(
            block("a", select={"period": "${{ inputs.year }}"}),
            year={"type": "coordinate", "dim": "scenario", "default": "low"},
        ),
        {},
        None,
    ),
    "dims.dim_missing": (steps(block("a", "fake_requires_period")), {}, None),
    "dims.dim_selected_away": (
        steps(block("a", "fake_requires_period", select={"period": 2050}), dims=("period",)),
        {},
        None,
    ),
    "dims.dim_excluded": (steps(block("a", "fake_excludes_period"), dims=("period",)), {}, None),
    "dims.member_conflict": (
        steps(block("a", select={"period": 2030}), dims=("period",)),
        {},
        {"period": 2050},
    ),
    "dims.not_selectable": (
        steps(block("a", "fake_unselectable", select={"period": 2050}), dims=("period",)),
        {},
        None,
    ),
    "settings.required": (steps(block("a", "fake_strict_config")), {}, None),
    "settings.unknown_key": (steps(block("a", **{"with": {"lable": "x"}})), {}, None),
    "settings.invalid": (steps(block("a", **{"with": {"label": [1]}})), {}, None),
}
NESTED = steps(
    block("grouped", "fake_nested_settings", **{"with": {"group": {"size": 1}}}),
    block("expressed", **{"with": {"label": "${{ inputs.size }}"}}),
    size=STRING,
)
THREADS = {("group", "size"): 4}
APPLIED = {
    "settings.unknown_step": ({"nope": {}}, None),
    "settings.not_a_mapping": ({"grouped": 1}, None),
    "settings.set_by_expression": ({"expressed": {"label": "b"}}, None),
    "settings.written_out": ({"grouped": {"group": {"size": 2}}}, None),
    "settings.expression_given": ({"grouped": {"other": "${{ inputs.size }}"}}, None),
    "settings.fixed_by_instance": ({"grouped": {"group": None}}, THREADS),
    "settings.instance_conflict": ({}, THREADS),
}


def issues_with(code: str, build_playbook) -> list[PlaybookIssue]:
    if code in APPLIED:
        settings, fixed = APPLIED[code]
        with pytest.raises(PlaybookHasIssuesError) as raised:
            apply_settings(build_playbook(NESTED), settings, fixed)
        return raised.value.issues
    if code == "structure.circular_nesting":
        pb = build_playbook(steps(block("a")))
        pb.steps.append(PlaybookStep(id="loop", playbook=pb))
        return find_playbook_issues(pb, {})
    if code == "environment.conflict":
        relocated = describe_block(FakeOtherEnv).description.model_copy(
            update={"name": "relocated", "manifest": "other/pixi.toml"}
        )
        catalogue = Catalogue(blocks={"relocated": relocated})
        pb = build_playbook(steps(block("a", "fake_other_env"), block("b", "relocated")), catalogue)
        return find_playbook_issues(pb, {})
    doc, inputs, selection = FOUND[code]
    return find_playbook_issues(build_playbook(doc), inputs, selection=selection)


def test_each_code_starts_with_a_kind():
    assert {code.partition(".")[0] for code in PLAYBOOK_ISSUE_CODES} == set(
        get_args(PlaybookIssueKind)
    )


@pytest.mark.parametrize("code", PLAYBOOK_ISSUE_CODES)
def test_each_code_has_a_message_without_python_or_parser_text(build_playbook, code):
    messages = [issue.message for issue in issues_with(code, build_playbook) if issue.code == code]
    assert messages
    assert [message for message in messages if UNREADABLE.search(message)] == []


@pytest.mark.parametrize(
    "message",
    [
        "is \"'2030'\", which is text",
        "is not a <class 'int'>",
        "got NoneType",
        "see https://errors.pydantic.dev/2.11/v/int_type",
        "is <object object at 0x1024>",
        "{'segments': 730, 'n_hours': 3} is valid under each of {...}",
        "None should not be valid under {'type': 'null'}",
    ],
)
def test_a_message_with_python_text_is_caught(message):
    assert UNREADABLE.search(message)


EXACTLY_ONE = "Set exactly one of `n_hours` and `segments`."
DROP_NEEDS_ENTITY = "`ungrouped: drop` needs `entity`."
RULED = {
    "type": "object",
    "properties": dict.fromkeys(("n_hours", "segments", "ungrouped", "entity"), {}),
    "allOf": [
        {
            "description": EXACTLY_ONE,
            "oneOf": [
                {"properties": {name: {"type": "integer"}}, "required": [name]}
                for name in ("n_hours", "segments")
            ],
        },
        {
            "description": DROP_NEEDS_ENTITY,
            "if": {"properties": {"ungrouped": {"const": "drop"}}, "required": ["ungrouped"]},
            "then": {"required": ["entity"]},
        },
    ],
}


@pytest.mark.parametrize(
    ("settings", "message"),
    [
        ({"n_hours": 3, "segments": 730}, EXACTLY_ONE),
        ({"n_hours": None}, EXACTLY_ONE),
        ({}, EXACTLY_ONE),
        ({"n_hours": 3, "ungrouped": "drop"}, DROP_NEEDS_ENTITY),
    ],
)
def test_a_described_rule_of_a_block_gives_its_description_once(build_playbook, settings, message):
    ruled = describe_block(FakeOtherEnv).description.model_copy(
        update={"name": "ruled", "config_schema": RULED}
    )
    catalogue = Catalogue(blocks={"ruled": ruled})
    pb = build_playbook(steps(block("a", "ruled", **{"with": settings})), catalogue)
    issues = find_playbook_issues(pb, {})
    assert [(issue.code, issue.message) for issue in issues] == [("settings.invalid", message)]
