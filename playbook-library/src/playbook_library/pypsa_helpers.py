# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Shared PyPSA work for the blocks in this library.

This is also where the blocks meet their data, revisions of a datarecord store, locally
or in S3: `to_network` builds a network from a revision, and `write_network` adds the
network a block produced as a child revision of it, through the same store and so the
same workspace. Both are confined to this module, so a change in how networks are stored
only ever changes it.
"""

import logging
from collections.abc import Callable, Mapping
from enum import Enum
from typing import Any, ClassVar

import numpy as np
import pandas as pd
import pypsa
from datarecord import RecordLike, Revision, Selection
from datarecord.tools.base import UnsupportedRecordError
from datarecord.tools.pypsa import PyPSA
from playbook.blocks.core import (
    BlockDefinitionError,
    ConfigSchema,
    DataRecordError,
    MantaBlock,
    SolveError,
)

from playbook_library.pypsa_configs import (
    Aggregation,
    LoadSheddingConfig,
    PyPSAOptimizeBlockConfig,
    PyPSAOptimizeSchema,
)
from playbook_library.pypsa_spatial_aggregation import (
    STATUS,
    aggregate_network,
    dropped_assets,
    expand_network,
)
from playbook_library.pypsa_time_aggregation import (
    PYPSA_LABELS,
    unnarrowed,
    write_expanded_results,
)
from playbook_library.time_aggregation import carry_time_properties

FRAMEWORK_LOG_LEVELS = {"pypsa": logging.INFO, "linopy": logging.INFO}
"""The level PyPSA and linopy log at in a block, whatever level the block's own loggers have."""


def set_framework_log_levels() -> None:
    """Set the loggers of PyPSA and linopy to `FRAMEWORK_LOG_LEVELS`, as a block solves."""
    for framework, level in FRAMEWORK_LOG_LEVELS.items():
        logging.getLogger(framework).setLevel(level)


BUILT_COMPONENTS = ["Generator", "Link", "StorageUnit", "Store", "Line", "Transformer"]
"""The components whose capacity is built in one investment period and lasts into later ones."""

CLIPPED = {
    "Generator": ["p_max_pu", "p_min_pu"],
    "Link": ["p_max_pu", "p_min_pu"],
    "StorageUnit": ["inflow"],
}
"""The time-varying attributes whose small values `clip_p_max_pu` sets to 0, as PyPSA-Eur
clips them before solving."""


def nominal_attr(component_name: str) -> str:
    """The name of a component's nominal capacity: stores hold energy, the rest power."""
    return {"Store": "e_nom", "Line": "s_nom", "Transformer": "s_nom"}.get(component_name, "p_nom")


def _build(record: RecordLike) -> pypsa.Network:
    try:
        return PyPSA.build(record)
    except UnsupportedRecordError as exc:
        raise DataRecordError(str(exc)) from exc


def to_network(rev: Revision, periods: list[int] | None = None) -> pypsa.Network:
    """Build the network stored in `rev`, narrowed to `periods`, if any.

    Every call builds the network from the store again, so a block gets a network of
    its own and never has to copy one.
    """
    return _build(rev.record.select(period=periods) if periods else rev.record)


def whole_network(rev: Revision) -> pypsa.Network:
    """Build the network stored in `rev` with every investment period.

    Where a step narrowed `rev` to one period, this is the network of the revision it
    narrowed, which `write_network` writes whole, every period included. A step that
    narrowed `rev` along another dimension is refused (`unnarrowed`).
    """
    return _build(unnarrowed(rev))


def selected_labels(rev: Revision) -> Mapping[str, Any]:
    """The label of each dimension a step's `select` cut `rev` to, if any."""
    return rev.record.labels if isinstance(rev.record, Selection) else {}


def investment_periods(rev: Revision) -> list[int]:
    """The investment periods of the network in `rev`, read without building it.

    A revision that a step narrowed to one period has that period alone, though the
    network built from it has none. Any other network without investment periods has
    none.
    """
    record = rev.record
    if "period" in record.dimensions:
        return [period for (period,) in record.dimensions["period"].fetchall()]
    labels = selected_labels(rev)
    return [labels["period"]] if "period" in labels else []


def write_network(n: pypsa.Network, parent: Revision, results_only: bool = False) -> Revision:
    """Store `n` as a child revision of `parent`.

    Over a network with investment periods, `n` may have one period of it, and its
    results are written to that period alone. The results of `n` built from a `parent`
    that a step narrowed are written at the members it selected. Anything else is written whole, as
    `whole_network` builds it. The child keeps the snapshot properties of `parent` that
    `n` does not declare, such as time aggregations.
    """
    con = parent.store.workspace.con
    base = parent.record if results_only else unnarrowed(parent)
    source = PyPSA.to_datarecord(n, con, results_only=results_only, base=base)
    source = carry_time_properties(source, base, con, PYPSA_LABELS)
    return parent.store.commit(source, parent=parent)


def with_load_shedding(base: Revision, config: LoadSheddingConfig, entity: str | None) -> Revision:
    """Add load shedding by `config` to the network of `base`, stored as a child revision of it.

    The load-shedding generators are then part of the stored model, in every
    investment period, so a later results-only write includes their results. They are
    `existing` assets, and take their carrier as the value of the entity property
    `entity`, so that an entity aggregation merges them.
    """
    n = whole_network(base)
    before = n.c.generators.static.index
    n.optimize.add_load_shedding(**config.model_dump())
    added = n.c.generators.static.index.difference(before)
    n.c.generators.static.loc[added, STATUS] = "existing"
    if entity is not None:
        n.c.generators.static.loc[added, entity] = n.c.generators.static.loc[added, "carrier"]
    return write_network(n, base)


def write_series(rev: Revision, component: str, attribute: str, values: pd.DataFrame) -> Revision:
    """Store `values` as input `attribute` of `component` in a child revision of `rev`.

    `values` has a column per asset and a row per snapshot it sets, labelled as the
    network `whole_network` builds from `rev` labels them. Each asset keeps its own
    `attribute` at every other snapshot.
    """
    n = whole_network(rev)
    held = n.get_switchable_as_dense(component, attribute)[values.columns]
    held.loc[values.index] = values
    n.components[component].dynamic[attribute][values.columns] = held
    return write_network(n, rev)


class Capacities(Enum):
    """What a block that solves a PyPSA network makes of the capacities of earlier revisions.

    Every such block declares one as `CAPACITIES`, and `fit_capacities` applies it.
    `EXPAND` ignores every optimal capacity (`p_nom_opt` and the like) an earlier
    revision holds, so each run of the block starts from the capacities that exist,
    and two runs on different periods are independent. `FIXED` takes each optimal
    capacity as the asset's fixed capacity, and refuses an asset without one.
    """

    EXPAND = "expand"
    FIXED = "fixed"


def remove_unbuilt_cohorts(n: pypsa.Network, period: int) -> None:
    """Remove the cohorts `n` could only have built before `period`, the one it stands in.

    A cohort is an extendable asset of a finite lifetime. One of an earlier build year
    that is still extendable in `n` was built in no earlier period this block solved,
    whatever an earlier revision holds as its optimal capacity, so it has no capacity
    to bring. An asset of an infinite lifetime, such as a line, is not a cohort: it
    stays, and can still be built. So does a cohort of `period` itself.
    """
    for c in n.components[BUILT_COMPONENTS]:
        static = c.static
        earlier = static[nominal_attr(c.name) + "_extendable"] & (static.build_year < period)
        n.remove(c.name, static.index[earlier & np.isfinite(static.lifetime)])


def unscope_global_constraints(n: pypsa.Network) -> None:
    """Let the global constraints of the one investment period of `n` hold over every snapshot.

    PyPSA solves a network without investment periods only with global constraints of no
    period. Over one period, those of it hold over every snapshot, and those of another
    hold over none, so they are removed. A network of several periods is left as it is.
    """
    if len(n.investment_periods) != 1:
        return
    remove_other_period_constraints(n)
    n.c.global_constraints.static["investment_period"] = np.nan


def remove_other_period_constraints(n: pypsa.Network) -> None:
    """Remove the global constraints of `n` scoped to a period other than its one period."""
    (period,) = n.investment_periods
    scoped = n.c.global_constraints.static["investment_period"]
    n.remove("GlobalConstraint", scoped.index[scoped.notna() & (scoped != period)])


def decided_capacities(rev: Revision) -> pd.Series:
    """Return the optimised capacity of each asset that `rev` has one for, by asset name.

    It reads the revision, not a network built from it, because a network fills an
    undecided capacity with 0.
    """
    names = {nominal_attr(c) + "_opt" for c in BUILT_COMPONENTS} & set(rev.record.attributes)
    frames = [rev.record.attributes[name].df().set_index("entity")["value"] for name in names]
    return pd.concat(frames) if frames else pd.Series(dtype=float)


def pin_capacity(static: pd.DataFrame, attr: str, capacity: pd.Series) -> None:
    """Fix each asset of `static` that `capacity` names at that capacity of `attr`.

    The asset is no longer extendable, so a solve cannot change it. Its minimum and maximum
    capacity become that capacity too, so no bound it was decided within can sit a rounding
    error away from it.
    """
    for column in [attr, attr + "_min", attr + "_max"]:
        static.loc[capacity.index, column] = capacity
    static.loc[capacity.index, attr + "_extendable"] = False


def apply_decided_capacities(n: pypsa.Network, decided: pd.Series) -> None:
    """Pin in `n` the capacity of each asset that `decided` has one for, matched by name.

    An asset that `decided` lacks keeps its settings.
    """
    for c in n.components[BUILT_COMPONENTS]:
        fixed = c.static.index.intersection(decided.index)
        pin_capacity(c.static, nominal_attr(c.name), decided[fixed])


def refuse_undecided_capacities(n: pypsa.Network) -> None:
    """Raise `ValueError` if an asset of `n` is still extendable, its capacity undecided."""
    undecided = {}
    for c in n.components[BUILT_COMPONENTS]:
        static = c.static
        extendable = static.index[static[nominal_attr(c.name) + "_extendable"]]
        if not extendable.empty:
            undecided[c.name] = extendable.tolist()
    if undecided:
        raise ValueError(f"The revision decided no capacity of {undecided}")


class PyPSABlock[CONFIG_T: ConfigSchema](MantaBlock[CONFIG_T]):
    """Base class for a block that solves a PyPSA network.

    A block subclassing it declares `CAPACITIES`, and calls `fit_capacities` on the
    network before it solves it.
    """

    CAPACITIES: ClassVar[Capacities]
    """What this block makes of the capacities of earlier revisions."""

    def __init_subclass__(cls, **kwargs: object) -> None:
        """Refuse a block that declares no `CAPACITIES`, as no default suits every block."""
        super().__init_subclass__(**kwargs)
        if cls.run is not MantaBlock.run and "CAPACITIES" not in dir(cls):
            raise BlockDefinitionError(
                f"{cls.__name__} solves a PyPSA network but declares no `CAPACITIES`: "
                "set it to `Capacities.EXPAND` or `Capacities.FIXED`"
            )


def fit_capacities(
    block: PyPSABlock, n: pypsa.Network, base: Revision, decided: pd.Series | None = None
) -> None:
    """Apply the `Capacities` of `block` to `n`, built from `base`.

    `FIXED` first fixes the capacities `base` decided (`apply_decided_capacities`), or
    `decided` where the block has read them already. Where a step's `select` cut `base`
    to one period, the cohorts left extendable from an earlier build year are then
    removed (`remove_unbuilt_cohorts`). A model of one investment period of its own
    keeps them, as a model of several does. `FIXED` then refuses any asset still
    extendable (`refuse_undecided_capacities`).

    Raises:
        ValueError: If `FIXED` leaves an asset of `n` without a decided capacity.
    """
    fixed = block.CAPACITIES is Capacities.FIXED
    if fixed:
        apply_decided_capacities(n, decided_capacities(base) if decided is None else decided)
    labels = selected_labels(base)
    if "period" in labels:
        remove_unbuilt_cohorts(n, labels["period"])
    if fixed:
        refuse_undecided_capacities(n)


def solved_periods(rev: Revision) -> list[int]:
    """Return the investment periods that `rev` has results for, without building a network.

    A revision without the result `p` or without investment periods has none. One that
    a step narrowed to a period has that period, if it has results there.
    """
    periods = investment_periods(rev)
    if "p" not in rev.record.attributes or not periods:
        return []
    solved = rev.record.attributes["p"].filter("snapshot IS NOT NULL")
    if "period" in selected_labels(rev):
        return periods if solved.limit(1).fetchall() else []
    held = solved.project("snapshot.period").distinct()
    return sorted(period for (period,) in held.fetchall())


def fix_capacities(block: PyPSABlock, n: pypsa.Network, base: Revision, periods: list[int]) -> None:
    """Fix in `n` the capacities that `base` decided for `periods` (`Capacities.FIXED`).

    A `base` that decided no capacity needs no results: its model solves on its own, as
    long as every capacity in it is fixed already. Raises `ValueError` if `base` decided
    capacities but has no results for one of `periods`, or if an asset of `n` is left
    without a decided capacity.
    """
    decided = decided_capacities(base)
    if not decided.empty:
        unsolved = sorted(set(periods).difference(solved_periods(base)))
        if unsolved:
            raise ValueError(f"The revision holds no results of the periods {unsolved}.")
    fit_capacities(block, n, base, decided)


def optimize_network(
    n: pypsa.Network, config: PyPSAOptimizeSchema, **overrides: object
) -> pypsa.Network:
    """Optimise `n` with the given settings, overriding individual ones if asked.

    Overrides are passed straight through rather than folded into `config`, so a block
    can set what only makes sense to PyPSA for that block - solving across investment
    periods, say - without it having to be a setting a user could change.

    A solve that does not end optimal raises, so no block writes the results of one.
    """
    set_framework_log_levels()
    status, condition = n.optimize(**{**config.model_dump(), **overrides})
    if condition != "optimal":
        raise SolveError(f"PyPSA could not solve the network: {status} ({condition})")
    return n


def clip_p_max_pu(n: pypsa.Network, threshold: float) -> None:
    """Set each value of `CLIPPED` in `n` at most `threshold` from 0 to 0, as PyPSA-Eur's
    `solving.options.clip_p_max_pu` does. Static values are left as they are."""
    for name, attrs in CLIPPED.items():
        dynamic = n.components[name].dynamic
        for attr in attrs:
            frame = dynamic[attr]
            dynamic[attr] = frame.where(frame.abs() > threshold, 0.0)


def prepare_network(
    n: pypsa.Network, rev: Revision, config: PyPSAOptimizeBlockConfig
) -> pypsa.Network:
    """Return the network to solve: `n`, built from `rev`, merged by `config.aggregation`.

    Then `clip_p_max_pu` clips it by `config.preparation.clip_p_max_pu`, if set, with or
    without any aggregation. Results split back over merged assets are judged against their
    unclipped values, so a dispatch may fall below an unclipped `p_min_pu` by up to the
    threshold. `n` itself is never changed, and without either it is returned as it is.
    """
    prepared = aggregate_network(n, rev, config.aggregation)
    if config.preparation.clip_p_max_pu is None:
        return prepared
    prepared = n.copy() if prepared is n else prepared
    clip_p_max_pu(prepared, config.preparation.clip_p_max_pu)
    return prepared


def write_aggregated_results(
    n_c: pypsa.Network,
    n: pypsa.Network,
    rev: Revision,
    aggregation: Aggregation,
    multi_investment_periods: bool,
) -> tuple[pypsa.Network, Revision]:
    """Store the results of `n_c` at every label of `rev`, as one child revision of it.

    `n_c` is `n`, built from `rev`, merged by `aggregation` and solved. It was solved
    over investment periods if `multi_investment_periods`. Buses and assets are expanded
    first, by `expand_network`, then snapshots, by `write_expanded_results`, which holds the
    results of the assets the aggregation left out. Returns `n_c`
    with its buses and assets expanded, and the new revision.
    """
    expanded = expand_network(n_c, n, rev, aggregation)
    if aggregation.snapshot is None:
        return expanded, write_network(expanded, rev, results_only=True)
    left_out = dropped_assets(n, rev, aggregation)
    written = write_expanded_results(
        expanded, n, rev, aggregation.snapshot, multi_investment_periods, left_out
    )
    return expanded, written


def solve_and_write(
    n: pypsa.Network,
    rev: Revision,
    optimize: Callable[[pypsa.Network], pypsa.Network],
    config: PyPSAOptimizeBlockConfig,
    multi_investment_periods: bool,
) -> tuple[pypsa.Network, Revision]:
    """Solve `n`, built from `rev`, with `optimize`, and store its results under `rev`.

    The results form a child revision of `rev`. Only the results are written, so the
    inputs of `rev` stay as they are, unclipped. `optimize` solves `n`
    as `prepare_network` prepares it by `config`, and the results are expanded to every
    bus, asset and snapshot of `rev`. `multi_investment_periods` sets whether the
    expansion treats the solve as one over investment periods. Without any aggregation
    or clipping, `optimize` solves `n` as it is. Returns the solved network, with
    its buses and assets expanded, and the new revision.
    """
    solved = optimize(prepare_network(n, rev, config))
    return write_aggregated_results(solved, n, rev, config.aggregation, multi_investment_periods)
