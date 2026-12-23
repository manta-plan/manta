# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Merging the settings a run gives into the `with` of the steps of a playbook."""

from copy import deepcopy

import pytest

from playbook.playbooks.settings import apply_settings

DOC = {
    "name": "outer",
    "inputs": {"size": {"type": "number", "default": 1}},
    "steps": [
        {
            "id": "grouped",
            "block": "fake_nested_settings",
            "with": {"group": {"size": "${{ inputs.size }}"}},
        },
        {"id": "label", "block": "fake_passthrough"},
        {
            "id": "inner",
            "playbook": {"name": "child", "steps": [{"id": "leaf", "block": "fake_passthrough"}]},
        },
    ],
}
SETTINGS = {
    "grouped": {"group": {"extra": 2}, "other": [1]},
    "label": {"label": "x"},
    "inner/leaf": {"label": "y"},
}


def test_settings_are_merged_into_with_and_written_out(build_playbook):
    applied, issues = apply_settings(build_playbook(DOC), SETTINGS)
    assert issues == []
    written = applied.to_doc().model_dump(mode="json", by_alias=True, exclude_unset=True)
    grouped, label, inner = written["steps"]
    assert grouped["with"] == {"group": {"size": "${{ inputs.size }}", "extra": 2}, "other": [1]}
    assert label["with"] == {"label": "x"}
    assert inner["playbook"]["steps"][0]["with"] == {"label": "y"}


def test_applying_settings_leaves_the_playbook_and_the_settings_as_they_were(build_playbook):
    pb = build_playbook(DOC)
    settings = {"grouped": deepcopy(SETTINGS["grouped"])}
    grouped, label, _ = apply_settings(pb, settings)[0].steps
    grouped.with_["other"].append(2)
    grouped.with_["group"]["size"] = 0
    label.with_["label"] = "z"
    assert pb == build_playbook(DOC)
    assert settings == {"grouped": SETTINGS["grouped"]}


@pytest.mark.parametrize(
    ("settings", "step_path", "setting_path", "code"),
    [
        ({"nope": {}}, ("nope",), None, "settings.unknown_step"),
        ({"inner": {}}, ("inner",), None, "settings.unknown_step"),
        ({"inner/nope": {}}, ("inner", "nope"), None, "settings.unknown_step"),
        ({"leaf": {}}, ("leaf",), None, "settings.unknown_step"),
        (
            {"grouped": {"group": {"size": 3}}},
            ("grouped",),
            ("group", "size"),
            "settings.set_by_expression",
        ),
        ({"grouped": {"group": None}}, ("grouped",), ("group",), "settings.set_by_expression"),
        ({"grouped": {"other": [2]}}, ("grouped",), ("other",), "settings.written_out"),
        ({"grouped": {"other": {"a": 1}}}, ("grouped",), ("other",), "settings.written_out"),
        (
            {"grouped": {"group": {"extra": 2}}},
            ("grouped",),
            ("group", "extra"),
            "settings.written_out",
        ),
        ({"label": {"label": "${{ oops"}}, ("label",), ("label",), "settings.expression_given"),
        (
            {"inner/leaf": {"label": ["${{ inputs.size }}"]}},
            ("inner", "leaf"),
            ("label", 0),
            "settings.expression_given",
        ),
    ],
)
def test_a_setting_that_cannot_be_applied_is_reported_and_left_out(
    build_playbook, settings, step_path, setting_path, code
):
    doc = deepcopy(DOC)
    doc["steps"][0]["with"] = {"group": {"size": "${{ inputs.size }}", "extra": 1}, "other": [1]}
    pb = build_playbook(doc)
    applied, [issue] = apply_settings(pb, settings)
    assert applied == pb
    assert (issue.code, issue.step_path, issue.setting_path) == (code, step_path, setting_path)


@pytest.mark.parametrize(
    ("settings", "message"),
    [
        ({"grouped": {"group": {"size": 3}}}, "Set the input 'size' instead"),
        ({"label": {"label": "${{ oops"}}, "contains an expression"),
        ({"inner": {}}, "path 'inner'. Use one of 'grouped', 'label', 'inner/leaf'"),
    ],
)
def test_a_setting_that_cannot_be_applied_says_what_to_do(build_playbook, settings, message):
    _, [issue] = apply_settings(build_playbook(DOC), settings)
    assert message in issue.message


def test_the_other_settings_of_a_run_are_applied_beside_the_ones_left_out(build_playbook):
    settings = {
        "nope": {},
        "grouped": {"group": {"size": 3, "extra": 2}, "other": {"a": "${{ x }}", "b": 1}},
    }
    applied, issues = apply_settings(build_playbook(DOC), settings)
    assert [(issue.step_path, issue.setting_path) for issue in issues] == [
        (("nope",), None),
        (("grouped",), ("group", "size")),
        (("grouped",), ("other", "a")),
    ]
    assert applied.steps[0].with_ == {
        "group": {"size": "${{ inputs.size }}", "extra": 2},
        "other": {"b": 1},
    }


THREADS = ("group", "size")
FIXED_DOC = {
    "name": "fixed",
    "steps": [
        {"id": "grouped", "block": "fake_nested_settings"},
        {"id": "label", "block": "fake_passthrough"},
        {
            "id": "inner",
            "playbook": {
                "name": "child",
                "steps": [{"id": "leaf", "block": "fake_nested_settings"}],
            },
        },
    ],
}


def test_a_value_the_instance_fixes_is_set_on_each_block_that_has_the_setting(build_playbook):
    settings = {"grouped": {"other": 1}}
    applied, issues = apply_settings(build_playbook(FIXED_DOC), settings, {THREADS: 4})
    assert issues == []
    grouped, label, inner = applied.steps
    assert grouped.with_ == {"group": {"size": 4}, "other": 1}
    assert label.with_ == {}
    assert inner.playbook.steps[0].with_ == {"group": {"size": 4}}


@pytest.mark.parametrize(
    ("settings", "setting_path"),
    [
        ({"grouped": {"group": {"size": 8}}}, ("group", "size")),
        ({"grouped": {"group": None}}, ("group",)),
        ({"inner/leaf": {"group": {"size": 8}}}, ("group", "size")),
    ],
)
def test_a_run_cannot_set_a_value_the_instance_fixes(build_playbook, settings, setting_path):
    _, [issue] = apply_settings(build_playbook(FIXED_DOC), settings, {THREADS: 4})
    assert (issue.code, issue.setting_path) == ("settings.fixed_by_instance", setting_path)


@pytest.mark.parametrize(
    "written",
    [
        {"group": {"size": 2}},
        {"group": {"size": "${{ inputs.size }}"}},
        {"group": "${{ inputs.size }}"},
    ],
)
def test_a_playbook_cannot_set_a_value_the_instance_fixes(build_playbook, written):
    doc = deepcopy(DOC)
    doc["steps"][0]["with"] = written
    _, [issue] = apply_settings(build_playbook(doc), {}, {THREADS: 4})
    assert (issue.code, issue.step_path, issue.setting_path) == (
        "settings.instance_conflict",
        ("grouped",),
        THREADS,
    )
