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

import re
from collections.abc import Callable, Iterator
from contextlib import contextmanager, nullcontext
from pathlib import Path
from typing import Any

import linopy.io
import numpy as np
import pypsa
from datarecord import Revision
from datarecord.schema.meta import Meta
from datarecord.tools.base import UnsupportedRecordError
from datarecord.tools.pypsa import PyPSA
from linopy.common import format_coord
from playbook.blocks.core import DataRecordError, SolveError

from playbook_library.debug_files import DebugFolder
from playbook_library.pypsa_configs import (
    Aggregation,
    PyPSAOptimizeBlockConfig,
    PyPSAOptimizeSchema,
)
from playbook_library.pypsa_spatial_aggregation import (
    aggregate_network,
    dropped_assets,
    expand_network,
)
from playbook_library.pypsa_time_aggregation import PYPSA_LABELS, write_expanded_results
from playbook_library.time_aggregation import carry_time_properties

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


def to_network(rev: Revision, select: dict[str, Any] | None = None) -> pypsa.Network:
    """Build the network stored in `rev`.

    Every call builds the network from the store again, so a block gets a network of
    its own and never has to copy one. `select` narrows what is built, such as a
    single investment period.
    """
    try:
        return PyPSA.build(rev.record.select(**select) if select else rev.record)
    except UnsupportedRecordError as exc:
        raise DataRecordError(str(exc)) from exc


def investment_periods(rev: Revision) -> list[int]:
    """The investment periods of the network in `rev`, read without building it.

    A network without investment periods has none.
    """
    if "period" not in rev.record.dimensions:
        return []
    return [period for (period,) in rev.record.dimensions["period"].fetchall()]


def write_network(
    n: pypsa.Network, parent: Revision, results_only: bool = False, meta: Meta | None = None
) -> Revision:
    """Store `n` as a child revision of `parent`, with `meta`.

    Over a network with investment periods, `n` may have one period of it, and its
    results are written to that period alone. The child keeps the snapshot properties of
    `parent` that `n` does not declare, such as time aggregations.
    """
    con = parent.store.workspace.con
    source = PyPSA.to_datarecord(n, con, results_only=results_only, base=parent.record)
    source = carry_time_properties(source, parent.record, con, PYPSA_LABELS)
    return parent.store.commit(source, parent=parent, meta=meta)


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


def lp_safe(text: str) -> str:
    """`text` with every character that an LP file does not allow in a name replaced by `_`.

    ASCII letters, digits and `_.(),` stay. HiGHS does not read an LP file with a name
    that has a space, a character outside ASCII or one of `:+-*^<>=[]` in it, and reads
    `\\` as the start of a comment.
    """
    return re.sub(r"[^A-Za-z0-9_.(),]", "_", text)


def lp_safe_coord(coord: dict[str, Any]) -> str:
    """The coordinates `coord` of a variable or constraint, as part of its name in an LP file.

    They are in brackets, with a comma between them: `(2030_01_01_00_00_00,gen)`.
    """
    brackets = str.maketrans("[]", "()")
    return lp_safe(format_coord(coord).replace(", ", ",").translate(brackets))


@contextmanager
def lp_safe_names() -> Iterator[None]:
    """Make linopy write names that an LP file allows, until this closes.

    With `explicit_coordinate_names`, linopy names a variable or constraint of the LP
    file `<name>(<coordinates>)#<label>`. It cleans neither part of every character an LP
    file does not allow, so a snapshot such as `2030-01-01 00:00:00` gives a file that
    HiGHS cannot read. linopy has no setting for this, so this replaces the two functions
    of `linopy.io` that clean the parts, and puts them back.
    """
    originals = linopy.io.clean_name, linopy.io.format_coord
    linopy.io.clean_name, linopy.io.format_coord = lp_safe, lp_safe_coord
    try:
        yield
    finally:
        linopy.io.clean_name, linopy.io.format_coord = originals


@contextmanager
def solve_options(config: PyPSAOptimizeSchema, solver_dir: Path | None) -> Iterator[dict[str, Any]]:
    """Give the keyword arguments of a solve by `config`, to solve with before this closes.

    With a `solver_dir`, the model goes to the solver by an LP file, and the LP file and
    the full solver log are kept there, named after `solver_dir`: `<name>.lp` and
    `<name>.log`. The LP file names each variable and constraint after what it is in the
    model, such as `Generator_p(2030_01_01_00_00_00,gen)#1`, by `lp_safe_names`.
    """
    options = config.model_dump()
    if solver_dir is None:
        yield options
        return
    kept = {
        "model_kwargs": {"solver_dir": str(solver_dir)},
        "io_api": "lp",
        "explicit_coordinate_names": True,
        "keep_files": True,
        "problem_fn": str(solver_dir / f"{solver_dir.name}.lp"),
        "log_fn": str(solver_dir / f"{solver_dir.name}.log"),
    }
    with lp_safe_names():
        yield {**options, **kept}


def optimize_network(
    n: pypsa.Network,
    config: PyPSAOptimizeSchema,
    solver_dir: Path | None = None,
    **overrides: object,
) -> pypsa.Network:
    """Optimise `n` with the given settings, overriding individual ones if asked.

    Overrides are passed straight through rather than folded into `config`, so a block
    can set what only makes sense to PyPSA for that block - solving across investment
    periods, say - without it having to be a setting a user could change. `solver_dir`
    is that of `solve_options`.

    A solve that does not end optimal raises, so no block writes the results of one.
    """
    with solve_options(config, solver_dir) as options:
        status, condition = n.optimize(**{**options, **overrides})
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
    meta: Meta | None = None,
) -> tuple[pypsa.Network, Revision]:
    """Store the results of `n_c` at every label of `rev`, as one child revision of it.

    `n_c` is `n`, built from `rev`, merged by `aggregation` and solved. It was solved
    over investment periods if `multi_investment_periods`. Buses and assets are expanded
    first, by `expand_network`, then snapshots, by `write_expanded_results`, which holds the
    results of the assets the aggregation left out. Returns `n_c`
    with its buses and assets expanded, and the new revision, with `meta`.
    """
    expanded = expand_network(n_c, n, rev, aggregation)
    if aggregation.snapshot is None:
        return expanded, write_network(expanded, rev, results_only=True, meta=meta)
    left_out = dropped_assets(n, rev, aggregation)
    written = write_expanded_results(
        expanded, n, rev, aggregation.snapshot, multi_investment_periods, left_out, meta
    )
    return expanded, written


def solve_and_write(
    n: pypsa.Network,
    rev: Revision,
    optimize: Callable[[pypsa.Network, Path | None], pypsa.Network],
    config: PyPSAOptimizeBlockConfig,
    multi_investment_periods: bool,
    debug: DebugFolder | None = None,
    label: str = "model",
) -> tuple[pypsa.Network, Revision]:
    """Solve `n`, built from `rev`, with `optimize`, and store its results under `rev`.

    The results form a child revision of `rev`. Only the results are written, so the
    inputs of `rev` stay as they are, unclipped. `optimize` solves `n`
    as `prepare_network` prepares it by `config`, and the results are expanded to every
    bus, asset and snapshot of `rev`. `multi_investment_periods` sets whether the
    expansion treats the solve as one over investment periods. Without any aggregation
    or clipping, `optimize` solves `n` as it is. Returns the solved network, with
    its buses and assets expanded, and the new revision.

    `optimize` also takes the `solver_dir` of `solve_options`. With `debug`, it is one
    named `label`, whose files `debug` keeps, and the new revision names `debug` in its
    `meta`. Without, it is None.
    """
    n_c = prepare_network(n, rev, config)
    with nullcontext() if debug is None else debug.solver_dir(rev, label) as solver_dir:
        solved = optimize(n_c, solver_dir)
    meta = None if debug is None else debug.meta
    aggregation = config.aggregation
    return write_aggregated_results(solved, n, rev, aggregation, multi_investment_periods, meta)
