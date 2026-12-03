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

from collections.abc import Callable

import numpy as np
import pypsa
from datarecord import Revision
from datarecord.tools.base import UnsupportedRecordError
from datarecord.tools.pypsa import PyPSA
from playbook.blocks import Selection
from playbook.blocks.core import DataRecordError, SolveError

from playbook_library.datarecord_helpers import selected
from playbook_library.pypsa_configs import PyPSAOptimizeSchema
from playbook_library.pypsa_time_aggregation import (
    PYPSA_LABELS,
    cluster_network,
    write_expanded_results,
)
from playbook_library.time_aggregation import carry_time_properties

BUILT_COMPONENTS = ["Generator", "Link", "StorageUnit", "Store", "Line", "Transformer"]
"""The components whose capacity is built in one investment period and lasts into later ones."""


def nominal_attr(component_name: str) -> str:
    """The name of a component's nominal capacity: stores hold energy, the rest power."""
    return {"Store": "e_nom", "Line": "s_nom", "Transformer": "s_nom"}.get(component_name, "p_nom")


def to_network(
    rev: Revision, selection: Selection | None = None, periods: list[int] | None = None
) -> pypsa.Network:
    """Build the network stored in `rev`, narrowed to `selection` and to `periods`, if any.

    Every call builds the network from the store again, so a block gets a network of
    its own and never has to copy one.
    """
    record = selected(rev, selection)
    try:
        return PyPSA.build(record.select(period=periods) if periods else record)
    except UnsupportedRecordError as exc:
        raise DataRecordError(str(exc)) from exc


def investment_periods(rev: Revision, selection: Selection | None = None) -> list[int]:
    """The investment periods of the network in `rev` within `selection`, read without building it.

    A network without investment periods has none.
    """
    record = selected(rev, selection)
    if "period" not in record.dimensions:
        return []
    return [period for (period,) in record.dimensions["period"].fetchall()]


def write_network(n: pypsa.Network, parent: Revision, results_only: bool = False) -> Revision:
    """Store `n` as a child revision of `parent`.

    Over a network with investment periods, `n` may have one period of it, and its
    results are written to that period alone. The child keeps the snapshot properties of
    `parent` that `n` does not declare, such as time aggregations.
    """
    con = parent.store.workspace.con
    source = PyPSA.to_datarecord(n, con, results_only=results_only, base=parent.record)
    source = carry_time_properties(source, parent.record, con, PYPSA_LABELS)
    return parent.store.commit(source, parent=parent)


def remove_unbuilt_cohorts(n: pypsa.Network) -> None:
    """Remove the cohorts `n` could only have built before its one investment period.

    A cohort is an extendable asset of a finite lifetime. One of an earlier build year
    that is active in the period but still extendable was not built in an earlier period
    solved, if there was one, so it has no capacity to bring. An asset of an infinite
    lifetime, such as a line, is not a cohort: it stays, and can still be built.
    """
    (period,) = n.investment_periods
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
    (period,) = n.investment_periods
    scoped = n.c.global_constraints.static["investment_period"]
    n.remove("GlobalConstraint", scoped.index[scoped.notna() & (scoped != period)])
    n.c.global_constraints.static["investment_period"] = np.nan


def optimize_network(
    n: pypsa.Network, config: PyPSAOptimizeSchema, **overrides: object
) -> pypsa.Network:
    """Optimise `n` with the given settings, overriding individual ones if asked.

    Overrides are passed straight through rather than folded into `config`, so a block
    can set what only makes sense to PyPSA for that block - solving across investment
    periods, say - without it having to be a setting a user could change.

    A solve that does not end optimal raises, so no block writes the results of one.
    """
    status, condition = n.optimize(**{**config.model_dump(), **overrides})
    if condition != "optimal":
        raise SolveError(f"PyPSA could not solve the network: {status} ({condition})")
    return n


def solve_and_write(
    n: pypsa.Network,
    rev: Revision,
    optimize: Callable[[pypsa.Network], pypsa.Network],
    time_aggregation: str | None,
    multi_investment_periods: bool,
) -> tuple[pypsa.Network, Revision]:
    """Solve `n`, built from `rev`, with `optimize`, and store its results under `rev`.

    The results form a child revision of `rev`. Only the results are written, so the
    inputs of `rev` stay as they are. With a
    `time_aggregation`, `optimize` solves `n` clustered by `snapshot.<time_aggregation>`
    of `rev`, and the results are expanded to every snapshot.
    `multi_investment_periods` sets whether the expansion treats the solve as one over
    investment periods. Without a time aggregation, `optimize` solves `n` as it is.
    Returns the solved network and the new revision.
    """
    if time_aggregation is None:
        solved = optimize(n)
        return solved, write_network(solved, rev, results_only=True)
    solved = optimize(cluster_network(n, rev, time_aggregation))
    written = write_expanded_results(solved, n, rev, time_aggregation, multi_investment_periods)
    return solved, written
