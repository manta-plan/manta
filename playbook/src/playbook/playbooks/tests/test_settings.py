# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Merging the settings a run gives into the `with` of the steps of a playbook."""

from copy import deepcopy

import pytest

from playbook.playbooks.issues import PlaybookHasIssuesError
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
    "inner": {"leaf": {"label": "y"}},
}


def test_settings_are_merged_into_with_and_written_out(build_playbook):
    applied = apply_settings(build_playbook(DOC), SETTINGS)
    written = applied.to_doc().model_dump(mode="json", by_alias=True, exclude_unset=True)
    grouped, label, inner = written["steps"]
    assert grouped["with"] == {"group": {"size": "${{ inputs.size }}", "extra": 2}, "other": [1]}
    assert label["with"] == {"label": "x"}
    assert inner["playbook"]["steps"][0]["with"] == {"label": "y"}


def test_applying_settings_leaves_the_playbook_and_the_settings_as_they_were(build_playbook):
    pb = build_playbook(DOC)
    settings = {"grouped": deepcopy(SETTINGS["grouped"])}
    grouped, label, _ = apply_settings(pb, settings).steps
    grouped.with_["other"].append(2)
    grouped.with_["group"]["size"] = 0
    label.with_["label"] = "z"
    assert pb == build_playbook(DOC)
    assert settings == {"grouped": SETTINGS["grouped"]}


@pytest.mark.parametrize(
    ("settings", "step_path", "setting_path", "code"),
    [
        ({"nope": {}}, ("nope",), None, "settings.unknown_step"),
        ({"inner": {"nope": {}}}, ("inner", "nope"), None, "settings.unknown_step"),
        ({"label": None}, ("label",), (), "settings.not_a_mapping"),
        ({"label": [1]}, ("label",), (), "settings.not_a_mapping"),
        ({"inner": None}, ("inner",), (), "settings.not_a_mapping"),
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
            {"inner": {"leaf": {"label": ["${{ inputs.size }}"]}}},
            ("inner", "leaf"),
            ("label", 0),
            "settings.expression_given",
        ),
    ],
)
def test_a_setting_that_cannot_be_applied_is_reported(
    build_playbook, settings, step_path, setting_path, code
):
    doc = deepcopy(DOC)
    doc["steps"][0]["with"] = {"group": {"size": "${{ inputs.size }}", "extra": 1}, "other": [1]}
    with pytest.raises(PlaybookHasIssuesError) as raised:
        apply_settings(build_playbook(doc), settings)
    [issue] = raised.value.issues
    assert (issue.code, issue.step_path, issue.setting_path) == (code, step_path, setting_path)


def test_a_setting_set_through_an_expression_names_the_input_to_set(build_playbook):
    with pytest.raises(PlaybookHasIssuesError) as raised:
        apply_settings(build_playbook(DOC), {"grouped": {"group": {"size": 3}}})
    [issue] = raised.value.issues
    assert issue.message.endswith("Set the input 'size' instead")


def test_every_setting_that_cannot_be_applied_is_reported_at_once(build_playbook):
    with pytest.raises(PlaybookHasIssuesError) as raised:
        apply_settings(build_playbook(DOC), {"nope": {}, "label": None})
    assert [issue.step_path for issue in raised.value.issues] == [("nope",), ("label",)]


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
    applied = apply_settings(build_playbook(FIXED_DOC), {"grouped": {"other": 1}}, {THREADS: 4})
    grouped, label, inner = applied.steps
    assert grouped.with_ == {"group": {"size": 4}, "other": 1}
    assert label.with_ == {}
    assert inner.playbook.steps[0].with_ == {"group": {"size": 4}}


@pytest.mark.parametrize(
    ("settings", "setting_path"),
    [
        ({"grouped": {"group": {"size": 8}}}, ("group", "size")),
        ({"grouped": {"group": None}}, ("group",)),
        ({"inner": {"leaf": {"group": {"size": 8}}}}, ("group", "size")),
    ],
)
def test_a_run_cannot_set_a_value_the_instance_fixes(build_playbook, settings, setting_path):
    with pytest.raises(PlaybookHasIssuesError) as raised:
        apply_settings(build_playbook(FIXED_DOC), settings, {THREADS: 4})
    [issue] = raised.value.issues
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
    with pytest.raises(PlaybookHasIssuesError) as raised:
        apply_settings(build_playbook(doc), {}, {THREADS: 4})
    [issue] = raised.value.issues
    assert (issue.code, issue.step_path, issue.setting_path) == (
        "settings.instance_conflict",
        ("grouped",),
        THREADS,
    )
