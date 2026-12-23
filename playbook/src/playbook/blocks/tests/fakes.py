# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Stand-in blocks for testing, which need nothing but datarecord installed.

Each one adds 1 to every attribute of the revision it was given, wherever it can see
it, and commits that as a revision labelled with its name and each dimension of the
root it does not see. So the lineage of a finished run reads as a record of which blocks
ran, in what order, and on what, and `x` shows where their results landed.

They are registered here, once, and shared by the tests for both packages: a block
name can only be claimed once per process, so registering them in two places would
clash.
"""

from collections.abc import Mapping
from contextlib import closing
from dataclasses import dataclass, field
from datetime import date
from typing import Annotated, Any

from datarecord import (
    AttributeSpec,
    Dimension,
    RecordLike,
    Revision,
    Schema,
    WorkingRecord,
    Workspace,
)
from duckdb import DuckDBPyConnection, DuckDBPyRelation

from playbook.blocks.core import Block, BlockDims, ConfigSchema, RevisionRef
from playbook.blocks.record_refs import CreatesProperty, RecordDimCoord, RecordProperty
from playbook.blocks.registry import BlockSpec, register
from playbook.blocks.run import NarrowedRevision, open_revision

ROOT_AXES = {"period": [2030, 2050], "scenario": ["low", "high"], "node": ["a"]}
"""The dimensions of the root revision, and the labels of each."""

ROOT_SCHEMA = Schema(
    dimensions={
        "period": Dimension(dtype="int"),
        "scenario": Dimension(dtype="str"),
        "node": Dimension(dtype="str"),
    },
    attributes={
        "x": AttributeSpec(dtype="float", dims=frozenset(ROOT_AXES)),
        "y": AttributeSpec(dtype="float", dims=frozenset({"node"})),
    },
)


@dataclass(frozen=True)
class Empty:
    """A record holding nothing but its schema, to root a store on."""

    schema: Schema = ROOT_SCHEMA

    def axes(self) -> set:
        return set()

    def axis(self, dim: str) -> None:
        return None

    def attributes(self) -> set:
        return set()

    def attribute(self, name: str) -> None:
        return None


def commit_root(store: str) -> RevisionRef:
    """A fresh root revision in `store`, with no steps behind it and every attribute at 0."""
    with closing(Workspace()) as workspace:
        empty = workspace.store(store).commit(Empty(), parent=None)
        root = WorkingRecord(empty.record)
        for dim, labels in ROOT_AXES.items():
            root.add(dim, labels)
        root.set("x", 0.0, **ROOT_AXES)
        root.set("y", 0.0, node=ROOT_AXES["node"])
        return RevisionRef.from_revision(empty.store.commit(root))


@dataclass(frozen=True)
class _Bumped:
    """The attributes of `record`, 1 more wherever they are at the labels `at`, and nothing else.

    An attribute over none of the dimensions of `at` is 1 more everywhere.
    """

    record: RecordLike
    at: Mapping[str, Any] = field(default_factory=dict)

    @property
    def schema(self) -> Schema:
        return self.record.schema

    @property
    def con(self) -> DuckDBPyConnection:
        return self.record.con

    @property
    def dimensions(self) -> Mapping[str, DuckDBPyRelation]:
        return {}

    @property
    def properties(self) -> Mapping[str, DuckDBPyRelation]:
        return {}

    @property
    def attributes(self) -> Mapping[str, DuckDBPyRelation]:
        return {name: self._bumped(name, rel) for name, rel in self.record.attributes.items()}

    def _bumped(self, name: str, rel: DuckDBPyRelation) -> DuckDBPyRelation:
        dims = self.schema.dimensions_of(name)
        at = [f"{dim} = {label!r}" for dim, label in self.at.items() if dim in dims]
        bump = f"CASE WHEN {' AND '.join(at)} THEN 1 ELSE 0 END" if at else "1"
        return rel.project(f"* REPLACE (value + {bump} AS value)")

    def flags(self, **categories: str) -> dict:
        flags = self.record.flags(**categories)
        return {name: flags[name] for name in self.record.attributes}


def commit_step(base: Revision, label: str) -> Revision:
    """A new revision on top of `base`, labelled as the step that made it, with `x` bumped.

    The label names each dimension of the root that `base` lacks.
    """
    gone = sorted(ROOT_AXES.keys() - base.record.schema.dimensions.keys())
    meta = {"label": label + "".join(f"[no {dim}]" for dim in gone)}
    return base.store.commit(_Bumped(base.record), parent=base, meta=meta)


def _steps(revision: Revision) -> list[str]:
    metas = [revision.store.revision(id).meta for id in revision.ancestry()]
    return [meta["label"] for meta in metas if "label" in meta]


def steps(ref: RevisionRef) -> list[str]:
    """The labels of the steps that led from the root to `ref`, oldest first."""
    with closing(Workspace()) as workspace:
        return _steps(open_revision(workspace, ref))


def values(ref: RevisionRef, name: str = "x") -> dict[tuple, float]:
    """The attribute `name` of `ref`, by each root dimension it is over, in root order."""
    dims = [dim for dim in ROOT_AXES if dim in ROOT_SCHEMA.attributes[name].dims]
    with closing(Workspace()) as workspace:
        rows = open_revision(workspace, ref).record.attributes[name]
        rows = rows.project(", ".join([*dims, "value"])).fetchall()
        return {tuple(key): value for *key, value in rows}


class FakeConfig(ConfigSchema):
    label: str = ""


class FakeBlock(Block[FakeConfig]):
    """Commits a labelled revision on top of its input, and nothing else."""

    ENV = "default"
    CONFIG = FakeConfig
    DIMS = BlockDims()

    def run(self, base: Revision) -> Revision:
        return commit_step(base, self.config.label or type(self).__name__)


@register("fake_passthrough")
class FakePassthrough(FakeBlock):
    """Changes no dimensions, so it can be used as often as a playbook likes."""


@register("fake_adds_clustered")
class FakeAddsClustered(FakeBlock):
    DIMS = BlockDims(adds=frozenset({"clustered"}))


@register("fake_requires_period")
class FakeRequiresInvestmentPeriod(FakeBlock):
    DIMS = BlockDims(requires=frozenset({"period"}))


@register("fake_excludes_period")
class FakeExcludesInvestmentPeriod(FakeBlock):
    DIMS = BlockDims(excludes=frozenset({"period"}))


@register("fake_unselectable")
class FakeUnselectable(FakeBlock):
    DIMS = BlockDims(selectable=False)


@register("fake_removes_period")
class FakeRemovesInvestmentPeriod(FakeBlock):
    DIMS = BlockDims(removes=frozenset({"period"}))


@register("fake_removes_bus")
class FakeRemovesBus(FakeBlock):
    DIMS = BlockDims(removes=frozenset({"bus"}))


class FakeNamespace:
    """Holds a block class nested in another class, which a locator names by its qualified name."""

    class Nested(FakeBlock):
        """Not registered: it is reached only through its locator."""


class FakeWritesWhole(FakeBlock):
    """Writes the whole revision a step narrowed, bumped at the selected members alone.

    So the PyPSA tool writes the results of a network built from a selection: over every
    dimension of the record, with the rows at every other member as they were.
    """

    def run(self, base: NarrowedRevision) -> Revision:
        source = _Bumped(base.revision.record, base.labels)
        return base.store.commit(source, parent=base, meta={"label": "whole"})


class StrictConfig(ConfigSchema):
    required_field: int


@register("fake_strict_config")
class FakeStrictConfig(FakeBlock):
    CONFIG = StrictConfig

    def run(self, base: Revision) -> Revision:
        return commit_step(base, f"strict({self.config.required_field})")


class OptionalGroupConfig(ConfigSchema):
    size: int = 1


class NestedSettingsConfig(ConfigSchema):
    group: OptionalGroupConfig | None = None
    start: date | None = None


@register("fake_nested_settings")
class FakeNestedSettings(FakeBlock):
    """Has an optional group of settings, shaped like a real block's solver options."""

    CONFIG = NestedSettingsConfig


@register("fake_other_env")
class FakeOtherEnv(FakeBlock):
    """Claims an environment nothing runs in, for testing hand-off between them."""

    ENV = "elsewhere"


@register("fake_explodes")
class FakeExplodes(FakeBlock):
    """Fails if it is ever run, to prove that something never runs it."""

    def run(self, base: Revision) -> Revision:
        raise AssertionError("this block should never have been run")


class ReadsRecordConfig(ConfigSchema):
    """Settings naming a bus property and carrier coordinates."""

    by: Annotated[str, RecordProperty("bus")] | None = None
    carriers: list[Annotated[str, RecordDimCoord("carrier")]] = []


@register("fake_reads_record")
class FakeReadsRecord(FakeBlock):
    """Names a bus property and carrier coordinates, as an aggregation block does."""

    CONFIG = ReadsRecordConfig


class CreatesBusPropertyConfig(ConfigSchema):
    """Settings naming the bus property a block adds."""

    name: Annotated[str, CreatesProperty("bus")]


@register("fake_creates_bus_property")
class FakeCreatesBusProperty(FakeBlock):
    """Adds a bus property under a name its settings give, as a partition block does."""

    CONFIG = CreatesBusPropertyConfig


class RecordingRunner:
    """Hands back made-up revisions without opening a store, keeping every call."""

    def __init__(self) -> None:
        self.calls: list[dict] = []

    def run_block(
        self,
        block: BlockSpec,
        *,
        step_path: tuple[str, ...],
        config: dict,
        revision: RevisionRef,
    ) -> RevisionRef:
        self.calls.append(
            {"block": block.name, "step_path": step_path, "config": config, "revision": revision}
        )
        return RevisionRef(store=f"{revision.store}/{step_path[-1]}", id=revision.id)
