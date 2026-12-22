# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Time aggregations of a record, computed without building its network.

A time aggregation maps each snapshot to the first snapshot of its cluster. A cluster is a
contiguous stretch of snapshots within one investment period, one of the years a model
builds capacity in. The record keeps each time aggregation as a `snapshot.<name>` property.
The time series stay at full resolution, and an optimisation block names the time
aggregation to solve by.
"""

from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from functools import cache, reduce
from typing import Annotated

import numpy as np
import pandas as pd
import pypsa
from datarecord import PropertySpec, RecordLike, Revision, Schema
from duckdb import ColumnExpression as col
from duckdb import ConstantExpression as lit
from duckdb import DuckDBPyRelation
from duckdb import FunctionExpression as fn
from playbook.blocks import CreatesProperty
from playbook.blocks.core import Block, BlockDims, ConfigSchema
from pydantic import ConfigDict, Field, field_validator, model_validator
from scipy.sparse import diags
from sklearn.cluster import AgglomerativeClustering
from sklearn.preprocessing import MinMaxScaler

from playbook_library.pypsa_configs import is_set
from playbook_library.pypsa_time_aggregation import PYPSA_TIME, has_periods
from playbook_library.time_aggregation import time_relation, widened


@dataclass(frozen=True)
class _SnapshotAxis:
    """A revision layer that restates the `snapshot` axis and nothing else."""

    schema: Schema
    snapshots: DuckDBPyRelation

    def axes(self) -> set[str]:
        return {"snapshot"}

    def axis(self, dim: str) -> DuckDBPyRelation | None:
        return self.snapshots if dim == "snapshot" else None

    def attributes(self) -> set[str]:
        return set()

    def attribute(self, name: str) -> DuckDBPyRelation | None:
        return None


RESERVED = frozenset({"period", "timestep"})
"""The fields of a snapshot, so `snapshot.<name>` would name both a field and a time aggregation."""

ONE_WAY_TO_CLUSTER = (
    "Set exactly one of `n_hours` and `segments`; leave the other empty or set to null."
)
NAME_IS_RESERVED = (
    "`period` and `timestep` are the parts of a snapshot. Give the time aggregation another `name`."
)


def _snapshot_positions(base: RecordLike) -> DuckDBPyRelation:
    """Return the snapshots of `base` with their properties and their positions.

    It adds each snapshot's `_period` (0 without investment periods), its `_step`, the
    label a time aggregation refers to, and its `_position` in axis order.
    """
    rel = time_relation(base, PYPSA_TIME)
    snapshot = col("snapshot")
    period = snapshot["period"] if has_periods(base.schema) else lit(0)
    position = fn("row_number").over() - lit(1)
    return rel.select(
        *map(col, rel.columns),
        period.alias("_period"),
        snapshot["timestep"].alias("_step"),
        position.alias("_position"),
    )


def add_time_aggregation(rev: Revision, name: str, starts: DuckDBPyRelation) -> Revision:
    """Commit the time aggregation `snapshot.<name>` as a child revision of `rev`.

    A cluster starts at each `_position` in `starts`, counting snapshots in axis order,
    and at the first snapshot of each investment period. Each snapshot maps to the first
    of its cluster. The child declares the property in its schema, and restates the
    `snapshot` axis in the order of `rev`. A name that the store declares, but this
    revision leaves unset, can be set again. Raises `ValueError` if `name` is reserved or
    already set.
    """
    base = rev.record
    own = time_relation(base, PYPSA_TIME)
    if name in RESERVED or (
        name in own.columns and own.filter(col(name).isnotnull()).limit(1).fetchall()
    ):
        raise ValueError(f"snapshot.{name} is reserved or already declared")
    snapshots = _snapshot_positions(base)
    marked = starts.select(col("_position").alias("_start")).set_alias("t")
    joined = snapshots.join(marked, col("_position") == col("_start"), how="left")
    by_period = {"partition_by": [col("_period")], "order_by": [col("_position")]}
    runs = fn("count", col("_start")).over(**by_period).alias("_run")
    counted = joined.select(*map(col, snapshots.columns), runs)
    first = fn("first", col("_step")).over(
        partition_by=[col("_period"), col("_run")], order_by=[col("_position")]
    )
    kept = [col(c) for c in own.columns if c != name]
    stored = (
        counted.select(*kept, first.alias(name), col("_position"))
        .order("_position")
        .select(*kept, col(name))
    )
    schema = widened(base.schema, PYPSA_TIME, {name: PropertySpec(one_of=PYPSA_TIME.step)})
    return rev.store.commit(_SnapshotAxis(schema, stored), parent=rev)


def resample_starts(rev: Revision, n_hours: int) -> DuckDBPyRelation:
    """Return the `_position` of each snapshot of `rev` that starts a block of `n_hours` hours.

    Blocks count from midnight of the first day of each investment period, and none
    crosses from one period into the next.
    """
    day = fn("date_trunc", lit("day"), fn("min", col("_step")).over(partition_by=[col("_period")]))
    hours = (fn("epoch", col("_step")) - fn("epoch", day)) / lit(3600 * n_hours)
    blocks = _snapshot_positions(rev.record).select(
        col("_period"), col("_position"), fn("floor", hours).alias("_block")
    )
    first = fn("min", col("_position")).over(partition_by=[col("_period"), col("_block")])
    firsts = blocks.select(col("_position"), first.alias("_first"))
    return firsts.filter(col("_position") == col("_first"))


@cache
def _pypsa_inputs() -> frozenset[str]:
    """Return the names of the attributes that PyPSA reads as inputs, across all components."""
    status = pd.concat([c.defaults.status for c in pypsa.Network().components.values()])
    return frozenset(status.index[status.astype(str).str.startswith("Input")])


def input_series(base: RecordLike) -> list[str]:
    """Return the attributes of `base` that PyPSA reads as input series of floats over snapshots.

    Raises `ValueError` if `base` has none.
    """
    floats = [
        name
        for name in base.attributes
        if name in _pypsa_inputs()
        and "snapshot" in base.schema.dimensions_of(name)
        and base.schema.attributes[name].dtype == "float"
    ]
    if not floats:
        raise ValueError("The record has no float input series over its snapshots")
    return floats


def _labelled(rel: DuckDBPyRelation, name: str) -> DuckDBPyRelation:
    """Return the rows of attribute `name`, each tagged with the name of its time series.

    The name is `name` and the row's other keys, joined by `|`.
    """
    keys = [col(c).cast("VARCHAR") for c in rel.columns if c not in {"snapshot", "value"}]
    series = fn("concat_ws", lit("|"), lit(name), *keys).alias("series")
    return rel.select(series, col("snapshot"), col("value").cast("DOUBLE").alias("value"))


def _distinct_varying(matrix: np.ndarray, period: int) -> np.ndarray:
    """Return the columns of `matrix`, the series of `period`, that vary and are distinct.

    Of identical columns only the first is kept. Raises `ValueError` if a series has no
    value at a snapshot, or if none varies.
    """
    if np.isnan(matrix).any():
        raise ValueError(f"An input series has no value at some snapshots in period {period}")
    matrix = matrix[:, matrix.min(axis=0) < matrix.max(axis=0)]
    if not matrix.shape[1]:
        raise ValueError(
            f"The record has no input series that vary over its snapshots in period {period}"
        )
    _, first = np.unique(matrix, axis=1, return_index=True)
    return matrix[:, np.sort(first)]


def _series_columns(timed: DuckDBPyRelation) -> DuckDBPyRelation:
    """Return each distinct `series` of `timed` with its matrix column `col`, by label order.

    The series are numbered once, not at each of their cells, so no query sorts every
    cell of the record by its label.
    """
    order = fn("row_number").over(order_by=[col("series")]) - lit(1)
    distinct = timed.select(col("series")).distinct()
    return distinct.select(col("series"), order.alias("col")).materialize().set_alias("i")


def _period_matrices(
    base: RecordLike, attributes: Sequence[str]
) -> Iterator[tuple[int, np.ndarray, np.ndarray]]:
    """Yield each investment period, the positions of its snapshots, and its series matrix.

    Positions count the snapshots of `base` in axis order. The matrix has one column per
    series of `attributes` with rows at snapshots, ordered by series label, as
    `_distinct_varying` keeps them. A series' row without a snapshot gives its value at
    every other snapshot, as by the broadcast rule.
    """
    rels = [_labelled(base.attributes[name], name) for name in attributes]
    labelled = reduce(DuckDBPyRelation.union, rels)
    snapshots = _snapshot_positions(base)
    timed = labelled.filter(col("snapshot").isnotnull()).set_alias("a")
    ids = _series_columns(timed)
    cells = (
        timed.join(snapshots.set_alias("s"), col("a", "snapshot") == col("s", "snapshot"))
        .join(ids, col("a", "series") == col("i", "series"))
        .select(col("_position"), col("value"), col("col"))
    )
    fallback = (
        labelled.filter(col("snapshot").isnull())
        .set_alias("a")
        .join(ids, col("a", "series") == col("i", "series"))
        .select(col("i", "col"), col("a", "value"))
        .fetchnumpy()
    )
    wide = np.full((len(snapshots), len(ids)), np.nan)
    wide[:, fallback["col"]] = fallback["value"]
    for batch in cells.to_arrow_reader():
        rows, cols, values = (batch[c].to_numpy() for c in ("_position", "col", "value"))
        wide[rows, cols] = values
    spans = snapshots.aggregate("_period, min(_position) AS start, count(*) AS n", "_period")
    for period, start, n in spans.order("start").fetchall():
        matrix = _distinct_varying(wide[start : start + n], period)
        yield period, np.arange(start, start + n), matrix


def _segment_starts(matrix: np.ndarray, n_segments: int) -> np.ndarray:
    """Split `matrix` into `n_segments` segments, and return the row each starts at.

    A segment is a contiguous stretch of rows with similar values. Rows are merged by
    Ward clustering over min-max scaled columns, each row linked only to its neighbours,
    as tsam segments a single period.
    """
    n = len(matrix)
    chain = diags([np.ones(n - 1), np.ones(n - 1)], [-1, 1])
    clustering = AgglomerativeClustering(n_segments, linkage="ward", connectivity=chain)
    labels = clustering.fit_predict(MinMaxScaler().fit_transform(matrix))
    return np.flatnonzero(np.r_[True, labels[1:] != labels[:-1]])


def segment_starts(rev: Revision, n_segments: int) -> DuckDBPyRelation:
    """Return the `_position` of each snapshot of `rev` that starts one of `n_segments` segments.

    Each period has `n_segments` segments. They are placed by the PyPSA input series of
    `rev` that vary over the period's snapshots. Within a period, a series that
    duplicates another is dropped first, so each profile counts once. The profiles of
    cohorts of one technology are such duplicates. Raises `ValueError` if a period has
    no such series, fewer snapshots than `n_segments`, or if a series has no value at a
    snapshot.
    """
    base = rev.record
    starts: list[np.ndarray] = []
    for period, at, matrix in _period_matrices(base, input_series(base)):
        if len(at) < n_segments:
            raise ValueError(
                f"Period {period} has {len(at)} snapshots, so it cannot be split into "
                f"{n_segments} segments. Set `segments` to at most {len(at)}."
            )
        starts.append(at[_segment_starts(matrix, n_segments)])
    return rev.store.workspace.con.from_df(pd.DataFrame({"_position": np.concatenate(starts)}))


# --8<-- [start:docs-block]
class TimePartitionConfig(ConfigSchema):
    model_config = ConfigDict(
        title="Time Partitioning",
        json_schema_extra={
            "allOf": [
                {
                    "description": ONE_WAY_TO_CLUSTER,
                    "oneOf": [is_set("n_hours"), is_set("segments")],
                },
                {
                    "description": NAME_IS_RESERVED,
                    "properties": {"name": {"not": {"enum": sorted(RESERVED)}}},
                },
            ]
        },
    )

    name: Annotated[str, CreatesProperty("snapshot")]
    """Name later steps use to solve by this time aggregation. Not `period` or `timestep`."""

    n_hours: int | None = Field(default=None, ge=1, le=8784, title="Hours per Block")
    """Group the time series into even blocks of this many hours."""

    segments: int | None = Field(default=None, ge=1, le=8784)
    """Group the snapshots into this many stretches of similar conditions, of varying length."""

    @field_validator("name")
    @classmethod
    def name_is_not_reserved(cls, name: str) -> str:
        if name in RESERVED:
            raise ValueError(f"`name` is {name!r}. {NAME_IS_RESERVED}")
        return name

    @model_validator(mode="after")
    def exactly_one_way_to_cluster(self):
        if (self.segments is None) == (self.n_hours is None):
            raise ValueError(
                f"`n_hours` is {self.n_hours} and `segments` is {self.segments}. "
                f"{ONE_WAY_TO_CLUSTER}"
            )
        return self


class TimePartition(Block[TimePartitionConfig]):
    """Group a model's snapshots into clusters, so later blocks can solve a smaller model.

    A cluster is a contiguous stretch of snapshots within one investment period. The
    record keeps this time aggregation under its `name`, alongside the full time series.
    Only the blocks whose `aggregation.snapshot` names it solve by it, and their results
    cover every snapshot. The time aggregation is a property of `snapshot`, so no step
    can run this block on a selection.
    """

    ENV = "pypsa"
    CONFIG = TimePartitionConfig
    DIMS = BlockDims(requires=frozenset({"snapshot"}), selectable=False)

    def run(self, base: Revision) -> Revision:
        if self.config.segments is not None:
            starts = segment_starts(base, self.config.segments)
        else:
            starts = resample_starts(base, self.config.n_hours)
        return add_time_aggregation(base, self.config.name, starts)


# --8<-- [end:docs-block]
