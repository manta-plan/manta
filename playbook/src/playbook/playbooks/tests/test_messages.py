# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Each issue code, and a message for it that a user can read without knowing Python."""

import re
from typing import get_args

import pytest

from playbook.blocks import RecordContents
from playbook.playbooks.issues import (
    PLAYBOOK_ISSUE_CODES,
    PlaybookIssue,
    PlaybookIssueKind,
)
from playbook.playbooks.playbook import PlaybookStep
from playbook.playbooks.settings import apply_settings
from playbook.playbooks.tests.specs import RELOCATED, STRING, block, steps, with_period
from playbook.playbooks.validation import find_playbook_issues

UNREADABLE = re.compile(
    r"""NoneType|<class |object at 0x|https?://|['"]['"]\w|\w['"]['"]|valid under"""
)


def labelled(expression: str) -> dict:
    return block("a", **{"with": {"label": expression}})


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
        with_period(steps(block("a", "fake_requires_period", select={"period": 2050}))),
        {},
        None,
    ),
    "dims.dim_excluded": (with_period(steps(block("a", "fake_excludes_period"))), {}, None),
    "dims.member_conflict": (
        with_period(steps(block("a", select={"period": 2030}))),
        {},
        {"period": 2050},
    ),
    "dims.not_selectable": (
        with_period(steps(block("a", "fake_unselectable", select={"period": 2050}))),
        {},
        None,
    ),
    "dims.member_missing": (steps(block("a", select={"period": 2031})), {}, None),
    "dims.member_type": (steps(block("a", select={"period": "2030"})), {}, None),
    "dims.multi_dimension": (steps(block("a", select={"snapshot": 2030})), {}, None),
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
    "settings.set_by_expression": ({"expressed": {"label": "b"}}, None),
    "settings.written_out": ({"grouped": {"group": {"size": 2}}}, None),
    "settings.expression_given": ({"grouped": {"other": "${{ inputs.size }}"}}, None),
    "settings.fixed_by_instance": ({"grouped": {"group": None}}, THREADS),
    "settings.instance_conflict": ({}, THREADS),
}


RECORD = RecordContents(
    dims={"period": "bigint", "snapshot": "struct"},
    coordinates={"period": frozenset({2030, 2050})},
    struct_fields={"snapshot": {"period": "period", "timestep": "timestep"}},
)
NEED_A_RECORD = {"dims.member_missing", "dims.member_type", "dims.multi_dimension"}


def issues_with(code: str, build_playbook) -> list[PlaybookIssue]:
    if code in APPLIED:
        settings, fixed = APPLIED[code]
        return apply_settings(build_playbook(NESTED), settings, fixed)[1]
    if code == "structure.circular_nesting":
        pb = build_playbook(steps(block("a")))
        pb.steps.append(PlaybookStep(id="loop", playbook=pb))
        return find_playbook_issues(pb, {})
    if code == "environment.conflict":
        pb = build_playbook(steps(block("a", "fake_other_env"), block("b", "relocated")), RELOCATED)
        return find_playbook_issues(pb, {})
    doc, inputs, selection = FOUND[code]
    record = RECORD if code in NEED_A_RECORD else None
    return find_playbook_issues(build_playbook(doc), inputs, record, selection)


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
