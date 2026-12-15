# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Opening a revision, inside the process that runs a block on it.

The only module of `playbook` that imports datarecord, and so the only one that
needs the `playbook[run]` extra. Whatever merely passes revisions along, such as an
orchestrator or a web backend, imports `RevisionRef` from `playbook.blocks` instead
and never installs datarecord.

Whatever runs a block opens one `Workspace` for that run: every revision the block
reads or writes shares its database, so manifests are read and owner maps folded once
per run rather than once per helper call.

A revision narrowed by a selection reaches a block as a `NarrowedRevision`: the block
reads the revision with each selected dimension removed, and everything it commits is
written back at the selected labels.
"""

from collections.abc import Callable, Iterable, Mapping
from contextlib import closing
from dataclasses import dataclass
from datetime import datetime
from functools import cached_property
from typing import Any
from uuid import UUID

from datarecord import RecordLike, Revision, Schema, Selection, Store, WorkingRecord, Workspace
from duckdb import DuckDBPyRelation

from playbook.blocks.core import ConfigSchema, DataRecordError, Label, MantaBlock, RevisionRef
from playbook.blocks.core import Selection as Members


def open_revision(workspace: Workspace, ref: RevisionRef) -> Revision:
    """The revision `ref` points at, opened on `workspace`."""
    try:
        return workspace.store(ref.store).revision(ref.id)
    except KeyError as exc:
        raise DataRecordError(exc.args[0]) from exc


def _squeezed(selection: Selection) -> frozenset[str]:
    """The dimensions of the record `selection` is of that it removes."""
    return frozenset(selection.base.schema.dimensions.keys() - selection.schema.dimensions.keys())


def _lifted(source: RecordLike, parent: Revision, selection: Selection) -> WorkingRecord:
    """The attributes of `source`, read over `selection` of `parent`, as edits of `parent`.

    Each attribute row is put back at the labels `selection` squeezes, and replaces only
    the rows of `parent` it covers. So the rows of an attribute declared over a squeezed
    dimension stay as they are at every other label. An attribute over no squeezed
    dimension has one row for every label, which the last run writes: the capacity of a
    line, say, which has one row across every period, whereas each cohort of an asset is
    an entity of its own.

    Raises:
        DataRecordError: If `source` writes dimensions or properties, which cannot be put
            back at the squeezed labels, or an attribute the record does not declare or
            declares with breakpoints.
    """
    schema = selection.base.schema
    declared = schema.attributes
    restated = sorted({*source.dimensions, *source.properties})
    undeclared = sorted(
        name for name in source.attributes if name not in declared or declared[name].breakpoints
    )
    if restated or undeclared:
        raise DataRecordError(
            f"A block run on a selection of {sorted(_squeezed(selection))} wrote what cannot "
            f"be put back at the selected labels: the dimensions and properties {restated}, "
            f"and the attributes {undeclared} the record does not declare without breakpoints"
        )
    edits = WorkingRecord(parent.record)
    for name, rel in source.attributes.items():
        lifted = selection.lift(name, rel)
        edits.set(name, lifted.select(*schema.dimensions_of(name), "value"))
    return edits


def _held_labels(rels: Iterable[DuckDBPyRelation], schema: Schema, dim: str) -> set[Any]:
    """The labels of `dim` the rows of `rels` name, in its own column or in a multi-dimension's."""
    columns = {dim: f'"{dim}"'}
    for multi in schema.multi_dimensions:
        for field, of in schema.dimensions[multi].over.items():
            if of == dim:
                columns[multi] = f'"{multi}"."{field}"'
    labels = set()
    for rel in rels:
        for name in columns.keys() & set(rel.columns):
            held = rel.project(f"{columns[name]} AS label").distinct().fetchall()
            labels.update(label for (label,) in held if label is not None)
    return labels


def _refuse_other_labels(source: RecordLike, parent: "NarrowedRevision") -> None:
    """Refuse a `source` that would overwrite some labels other than those `parent` selects.

    A source written whole holds rows at the selected label of every squeezed dimension
    alone and restates no axis with it, as the results of a network built from `parent`
    do. Or it holds every label of every squeezed dimension that the revision `parent`
    narrows holds, as a whole record such as the PyPSA tool writes with every period.
    Any other source would replace the rows at some other labels and keep the rest, or
    drop them with the axis it restates.

    Raises:
        DataRecordError: If `source` is neither.
    """
    whole = parent.revision.record
    confined, complete, held_by_dim = True, True, {}
    for dim, label in parent.labels.items():
        restated = _held_labels(source.dimensions.values(), source.schema, dim)
        held = restated | _held_labels(source.attributes.values(), source.schema, dim)
        confined &= held <= {label} and not restated
        complete &= held >= _held_labels([whole.dimensions[dim]], whole.schema, dim)
        held_by_dim[dim] = sorted(held)
    if not (confined or complete):
        raise DataRecordError(
            f"A block run on the selection {dict(parent.labels)} wrote a whole record at the "
            f"labels {held_by_dim}: write rows at the selected labels alone and restate no "
            "axis, or write every label of each selected dimension"
        )


@dataclass(frozen=True)
class NarrowedStore:
    """The store of a `NarrowedRevision`, which writes each commit back at its selected labels."""

    store: Store
    labels: Mapping[str, Any]

    @property
    def uri(self) -> str:
        return self.store.uri

    @property
    def workspace(self) -> Workspace:
        return self.store.workspace

    def commit(
        self,
        source: RecordLike,
        *,
        parent: "NarrowedRevision",
        meta: Mapping[str, Any] | None = None,
    ) -> "NarrowedRevision":
        """Write `source`, read over `parent`, as a child of the revision `parent` narrows.

        A source that declares every dimension the selection squeezes is over the record
        already, as the PyPSA tool writes the results of a network built from a
        selection, and is written as it is, once `_refuse_other_labels` accepts it. Its
        rows at an attribute's keys replace the rows `parent` has there: an attribute
        over no squeezed dimension, such as the capacity of a line, has one row for every
        label, so the last run on any label wins. Any other source is over the
        selection, and its attribute rows are written as edits at the selected labels
        (`_lifted`).

        Raises:
            DataRecordError: If a source written whole holds rows at some but not all of
                the other labels of a squeezed dimension, or restates its axis without
                them (`_refuse_other_labels`), or `_lifted` refuses one.
        """
        selection = parent.record
        if _squeezed(selection) <= source.schema.dimensions.keys():
            _refuse_other_labels(source, parent)
            child = self.store.commit(source, parent=parent.revision, meta=meta)
        else:
            with _lifted(source, parent.revision, selection) as edits:
                child = self.store.commit(edits, meta=meta)
        return NarrowedRevision(child, self.labels)


@dataclass(frozen=True)
class NarrowedRevision:
    """A revision with each dimension of `labels` removed, as a block reads it.

    It reads and commits as a `Revision` does: `record` is the revision at `labels`, and
    `store.commit` writes back at `labels` under the revision itself.
    """

    revision: Revision
    labels: Mapping[str, Any]

    @property
    def id(self) -> UUID:
        return self.revision.id

    @property
    def meta(self) -> Mapping[str, Any]:
        return self.revision.meta

    @property
    def store(self) -> NarrowedStore:
        return NarrowedStore(self.revision.store, self.labels)

    @cached_property
    def record(self) -> Selection:
        return self.revision.record.select(**self.labels)

    def ancestry(self) -> list[UUID]:
        return self.revision.ancestry()


def _exactly(kind: type) -> Callable[[Label], Label]:
    """Read a member that is a label of type `kind` already, refusing any other."""

    def read(member: Label) -> Label:
        if type(member) is not kind:
            raise ValueError(f"{member!r} is not of type {kind.__name__}")
        return member

    return read


_TYPED: dict[str, Callable[[Label], Any]] = {
    "bigint": _exactly(int),
    "double": float,
    "timestamp": datetime.fromisoformat,
    "varchar": _exactly(str),
    "enum": _exactly(str),
}
"""How a member is read as a label of an axis of each type: a date from ISO 8601 text."""


def _typed_labels(revision: Revision, selection: Members) -> dict[str, Any]:
    """Each member of `selection` as a label of its dimension's axis in `revision`.

    Raises:
        DataRecordError: If `revision` lacks a selected dimension, its axis has labels
            that no member names, such as structs, or a member is no label of that type.
    """
    schema = revision.record.schema
    labels = {}
    for dim, member in selection.items():
        if dim not in schema.dimensions:
            raise DataRecordError(f"The revision has no dimension {dim!r} to select {member!r} of")
        dtype = schema.duck_type(schema.dimensions[dim])
        if dtype.id not in _TYPED:
            raise DataRecordError(
                f"Dimension {dim!r} has labels of type {dtype}, which a select cannot name"
            )
        try:
            labels[dim] = _TYPED[dtype.id](member)
        except (TypeError, ValueError) as exc:
            raise DataRecordError(
                f"{member!r} is no label of dimension {dim!r}, whose labels are of type {dtype}"
            ) from exc
    return labels


def narrowed(revision: Revision, selection: Members) -> NarrowedRevision:
    """`revision` with each dimension of `selection` removed, at the member it selects.

    Raises:
        DataRecordError: If a selected dimension or member is not in `revision`.
    """
    labels = _typed_labels(revision, selection)
    try:
        revision.record.select(**labels)
    except ValueError as exc:
        raise DataRecordError(str(exc)) from exc
    return NarrowedRevision(revision, labels)


def _holds(record: RecordLike, dim: str) -> bool:
    """Whether `record` has labels of `dim`, which a schema may declare and leave empty."""
    return dim in record.dimensions and bool(record.dimensions[dim].limit(1).fetchall())


def run_block(block: MantaBlock, revision: Revision, selection: Members) -> Revision:
    """Run `block` on `revision` narrowed to `selection`, and return the revision it produced.

    Without a selection the block reads `revision` itself. With one, it reads
    `revision` without the selected dimensions, and what it writes lands at the selected
    members.

    Raises:
        DataRecordError: If the data the block would read has labels of a dimension the
            block excludes, the block is not selectable and `selection` selects a
            member, or a selected dimension or member is not in `revision`.
    """
    if selection and not block.DIMS.selectable:
        raise DataRecordError(
            f"{type(block).__name__} writes dimensions or properties, which cannot land at "
            f"the selected members of {sorted(selection)}: run it on a step without a select"
        )
    base = narrowed(revision, selection) if selection else revision
    excluded = [dim for dim in sorted(block.DIMS.excludes) if _holds(base.record, dim)]
    if excluded:
        raise DataRecordError(
            f"{type(block).__name__} cannot run on data with the dimensions {excluded}: "
            "select one member of each on its step"
        )
    result = block.run(base)
    return result.revision if isinstance(result, NarrowedRevision) else result


def run_block_on(
    block_cls: type[MantaBlock], config: ConfigSchema | dict, revision: RevisionRef
) -> RevisionRef:
    """Run `block_cls` with `config` on `revision`, in this process, as `run_block` does."""
    with closing(Workspace()) as workspace:
        result = run_block(
            block_cls(config), open_revision(workspace, revision), revision.selection
        )
        return RevisionRef.from_revision(result)
