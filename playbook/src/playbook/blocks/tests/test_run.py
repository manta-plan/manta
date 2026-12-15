# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Running a block on a revision narrowed by a selection.

The block reads the revision without each selected dimension, and what it writes lands
at the selected members, leaving every other label as it was.
"""

from collections.abc import Iterator, Mapping
from contextlib import AbstractContextManager, closing, nullcontext
from dataclasses import dataclass, replace
from datetime import datetime
from pathlib import Path

import pytest
from datarecord import AttributeSpec, Dimension, Revision, Schema, WorkingRecord, Workspace
from duckdb import DuckDBPyRelation

from playbook.blocks.core import DataRecordError
from playbook.blocks.run import narrowed, open_revision, run_block_on
from playbook.blocks.tests.fakes import (
    Empty,
    FakeExcludesInvestmentPeriod,
    FakePassthrough,
    FakeUnselectable,
    FakeWritesWhole,
    _Bumped,
    steps,
    values,
)

EVERY_MEMBER = [(period, scenario) for period in (2030, 2050) for scenario in ("low", "high")]


@pytest.mark.parametrize(
    ("selection", "label", "bumped"),
    [
        ({}, "ran", {(2030, "low"), (2050, "low"), (2030, "high"), (2050, "high")}),
        ({"period": 2050}, "ran[no period]", {(2050, "low"), (2050, "high")}),
        ({"period": 2030, "scenario": "high"}, "ran[no period][no scenario]", {(2030, "high")}),
    ],
)
def test_a_block_sees_no_selected_dimension_and_writes_at_the_selected_members(
    initial_revision, selection, label, bumped
):
    result = run_block_on(
        FakePassthrough, {"label": "ran"}, replace(initial_revision, selection=selection)
    )

    assert steps(result) == [label]
    assert values(result) == {(*key, "a"): float(key in bumped) for key in EVERY_MEMBER}


@pytest.mark.parametrize("selection", [{}, {"period": 2050}, {"scenario": "high"}])
def test_an_attribute_over_no_selected_dimension_is_written_for_every_member(
    initial_revision, selection
):
    result = run_block_on(FakePassthrough, {}, replace(initial_revision, selection=selection))
    assert values(result, "y") == {("a",): 1.0}


def test_a_block_writing_the_whole_revision_keeps_every_other_member(initial_revision):
    revision = replace(initial_revision, selection={"period": 2050, "scenario": "high"})
    result = run_block_on(FakeWritesWhole, {}, revision)

    assert steps(result) == ["whole"]
    assert values(result) == {(*key, "a"): float(key == (2050, "high")) for key in EVERY_MEMBER}


@dataclass(frozen=True)
class _BumpedWhere(_Bumped):
    """The attribute `x` of `record`, bumped at the labels `at`, at the rows `where` alone."""

    where: str = "true"

    @property
    def attributes(self) -> Mapping[str, DuckDBPyRelation]:
        return {"x": super().attributes["x"].filter(self.where)}


@pytest.mark.parametrize(
    ("where", "outcome"),
    [
        pytest.param("period = 2050 AND scenario = 'high'", nullcontext(), id="selected"),
        pytest.param("true", nullcontext(), id="every-label"),
        pytest.param(
            "period = 2050",
            pytest.raises(DataRecordError, match="wrote a whole record at the labels"),
            id="a-second-scenario",
        ),
    ],
)
def test_a_whole_record_is_written_at_the_selected_labels_or_at_every_label(
    initial_revision, where: str, outcome: AbstractContextManager
):
    labels = {"period": 2050, "scenario": "high"}
    with closing(Workspace()) as workspace:
        base = narrowed(open_revision(workspace, initial_revision), labels)
        source = _BumpedWhere(base.revision.record, base.labels, where)
        with outcome:
            base.store.commit(source, parent=base)


@pytest.mark.parametrize(
    ("selection", "match"),
    [
        ({"weather_year": 2010}, "no dimension 'weather_year'"),
        ({"period": 2045}, "names a label the axis lacks"),
        ({"period": "later"}, "'later' is no label of dimension 'period'"),
    ],
)
def test_a_selection_the_revision_lacks_is_refused(initial_revision, selection, match):
    with pytest.raises(DataRecordError, match=match):
        run_block_on(FakePassthrough, {}, replace(initial_revision, selection=selection))


def test_a_block_is_refused_the_dimensions_it_excludes(initial_revision):
    with pytest.raises(DataRecordError, match="select one member of each on its step"):
        run_block_on(FakeExcludesInvestmentPeriod, {}, initial_revision)


def test_a_block_runs_where_the_dimensions_it_excludes_are_selected(initial_revision):
    revision = replace(initial_revision, selection={"period": 2030})
    result = run_block_on(FakeExcludesInvestmentPeriod, {}, revision)
    assert steps(result) == ["FakeExcludesInvestmentPeriod[no period]"]


def test_a_block_that_is_not_selectable_is_refused_a_selection(initial_revision):
    revision = replace(initial_revision, selection={"period": 2030})
    with pytest.raises(DataRecordError, match="run it on a step without a select"):
        run_block_on(FakeUnselectable, {}, revision)


AXES = {
    "year": Dimension(dtype="int"),
    "weight": Dimension(dtype="float"),
    "start": Dimension(dtype="datetime"),
    "node": Dimension(dtype="str"),
    "kind": Dimension(dtype="str", one_of=["wind", "solar"]),
}
PAIR = Dimension(over={"y": "year", "n": "node"})
LABELS = {
    "year": [2030],
    "weight": [0.5],
    "start": [datetime(2030, 1, 1, 6)],
    "node": ["a"],
    "kind": ["wind", "solar"],
}


@pytest.fixture
def typed_revision(tmp_path: Path) -> Iterator[Revision]:
    """A revision with a dimension of each type of axis, and an attribute over each but `pair`."""
    attributes = {
        "x": AttributeSpec(dtype="float", dims=frozenset(AXES)),
        "z": AttributeSpec(dtype="float", dims=frozenset({"pair"})),
    }
    schema = Schema(dimensions={**AXES, "pair": PAIR}, attributes=attributes)
    with closing(Workspace()) as workspace:
        empty = workspace.store(str(tmp_path / "typed")).commit(Empty(schema), parent=None)
        root = WorkingRecord(empty.record)
        for dim, labels in LABELS.items():
            if AXES[dim].one_of is None:
                root.add(dim, labels)
        root.add("pair", [{"y": 2030, "n": "a"}])
        root.set("x", 0.0, **LABELS)
        yield empty.store.commit(root)


@pytest.mark.parametrize(
    ("dim", "member", "label"),
    [
        ("year", 2030, 2030),
        ("weight", "0.5", 0.5),
        ("start", "2030-01-01T06:00:00", datetime(2030, 1, 1, 6)),
        ("node", "a", "a"),
        ("kind", "solar", "solar"),
    ],
)
def test_a_member_is_read_as_a_label_of_its_axis(typed_revision, dim, member, label):
    assert narrowed(typed_revision, {dim: member}).labels == {dim: label}


@pytest.mark.parametrize(
    ("dim", "member", "match"),
    [
        ("year", "later", "'later' is no label of dimension 'year'"),
        ("year", "2030", "'2030' is no label of dimension 'year', whose labels are of type BIGINT"),
        ("node", 1, "1 is no label of dimension 'node', whose labels are of type VARCHAR"),
        ("start", 2030, "2030 is no label of dimension 'start'"),
        ("start", "dawn", "'dawn' is no label of dimension 'start'"),
        ("pair", "2030-a", "Dimension 'pair' has labels of type STRUCT"),
    ],
)
def test_a_member_that_names_no_label_of_its_axis_is_refused(typed_revision, dim, member, match):
    with pytest.raises(DataRecordError, match=match):
        narrowed(typed_revision, {dim: member})
