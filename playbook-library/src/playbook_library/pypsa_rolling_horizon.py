# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Solve a network one window of snapshots at a time, reusing the model of each window shape.

PyPSA's `optimize_with_rolling_horizon` builds a new model for every window. Here PyPSA
builds a model once per window shape, and each later window of that shape only changes
its data: variable bounds, coefficients, right-hand sides and the objective. One model
over all snapshots, built once, holds that data. A HiGHS model kept per window shape takes
the changes in place.

The first snapshot of a window carries over the state the window before it ended at. Its
data comes from `CARRIED_OVER`, as PyPSA would build it, not from the model over all
snapshots. A network whose windows cannot reuse a model is solved by PyPSA's
`optimize_with_rolling_horizon` instead.
"""

import logging
import threading
from collections.abc import Callable
from dataclasses import dataclass

import numpy as np
import pandas as pd
import pypsa
import scipy.sparse
import xarray as xr
from linopy import LinearExpression, Model
from linopy.persistent import ModelDiff
from linopy.solvers import Solver
from playbook.blocks.core import SolveError
from pypsa import options
from pypsa.optimization.window import SNAPSHOT_LEVELS, SnapshotWindow

from playbook_library.pypsa_configs import PyPSAOptimizeRollingHorizonConfig
from playbook_library.pypsa_time_aggregation import STATES

BUILD_SETTINGS = {"transmission_losses", "include_objective_constant"}
QUADRATIC_COSTS = ["Generator", "Link", "Process", "StorageUnit", "Store"]
CONSISTENCY = ["unknown_buses", "maintenance", "phase_shift_bounds"]
INITIAL_STATES = {
    f"{ctype}-energy_balance": (ctype, attrs[-1]) for ctype, *attrs in STATES.values()
}
ExtraFunctionality = Callable[[pypsa.Network, pd.Index], None]


@dataclass
class Row:
    """The first snapshot of a window's constraint group."""

    rhs: np.ndarray
    coeffs: np.ndarray
    template_coeffs: np.ndarray
    full_coeffs: np.ndarray
    carried: np.ndarray
    names: np.ndarray


def initial_state_rhs(n: pypsa.Network, name: str, row: Row, start: int) -> np.ndarray:
    """Return the right-hand side of a storage balance at the first snapshot of a window.

    A storage that does not cycle starts from its initial state, which the window before
    set. Its term of the state before the window is 0. A cyclic storage keeps the term,
    weighted by the standing loss of the full model at that snapshot. The right-hand side
    is built from the data of `n` as PyPSA builds it, since the full model may itself
    start the storage at that snapshot, from the initial state it was built with.
    """
    ctype, attr = INITIAL_STATES[name]
    restarts = (row.carried & (row.template_coeffs == 0)).any(axis=-1)
    row.coeffs[row.carried] = np.where(row.template_coeffs == 0, 0, row.full_coeffs)[row.carried]
    initial = np.where(restarts, n.components[ctype].static.loc[row.names, attr].to_numpy(), 0)
    if ctype == "Store":
        return -initial
    inflow = n.get_switchable_as_dense(ctype, "inflow").iloc[start][row.names].to_numpy()
    return -inflow * n.snapshot_weightings.stores.iloc[start] - initial


def ramp_rhs(n: pypsa.Network, name: str, row: Row, start: int) -> np.ndarray:
    """Return the right-hand side of a ramp limit at the first snapshot of a window.

    The dispatch at the snapshot before the window is a constant there, on the right-hand
    side, not a variable.
    """
    c = n.components[name.split("-")[0]]
    attr = "p0" if c.name in n.branch_components else "p"
    dispatch = c.dynamic[attr].loc[n.snapshots[start - 1]].reindex(row.names).fillna(0)
    return row.rhs + dispatch.to_numpy()


RAMP_LIMITS = [
    f"{ctype}-p-{limit}"
    for ctype in ("Generator", "Link", "Process")
    for limit in ("ramp_limit_up", "ramp_limit_down")
]
CARRIED_OVER: dict[str, Callable[[pypsa.Network, str, Row, int], np.ndarray]] = {
    **dict.fromkeys(INITIAL_STATES, initial_state_rhs),
    **dict.fromkeys(RAMP_LIMITS, ramp_rhs),
}


def build_model(
    n: pypsa.Network,
    snapshots: object,
    config: PyPSAOptimizeRollingHorizonConfig,
    extra_functionality: ExtraFunctionality | None,
) -> Model:
    """Build the model of `n` over `snapshots` by PyPSA, with the settings of `config`.

    `extra_functionality` then changes the model, as PyPSA's `optimize` has it.
    """
    settings = config.model_dump(include=BUILD_SETTINGS)
    model = n.optimize.create_model(snapshots, consistency_check=False, **settings)
    if extra_functionality is not None:
        extra_functionality(n, n.optimize._window.model_index)
    return model


class FailedWindows(logging.Handler):
    """A log handler that raises `SolveError` at the first window PyPSA could not solve.

    PyPSA logs a message for a window that does not solve, and moves on to the next. Only
    messages logged by the thread that created the handler count.
    """

    def __init__(self) -> None:
        super().__init__(logging.WARNING)
        self.thread = threading.get_ident()

    def emit(self, record: logging.LogRecord) -> None:
        message = record.getMessage()
        if record.thread == self.thread and message.startswith("Optimization failed"):
            raise SolveError(f"PyPSA could not solve a window: {message}")


def reaches_back(n: pypsa.Network) -> bool:
    """Return whether `n` has assets whose state reaches further back than a snapshot.

    Unit commitment carries minimum up and down times, and a link with a delay carries
    energy over several snapshots. A window reusing a model cannot carry either over.
    """
    for c in n.components[["Generator", "Link", "Process"]]:
        delayed = (c.static.filter(regex="^delay") != 0).any(axis=1)
        if (delayed | c.static.get("committable", False)).any():
            return True
    return False


def is_quadratic(n: pypsa.Network) -> bool:
    """Return whether `n` prices any dispatch quadratically, which a reused model cannot take."""
    costs = (n.get_switchable_as_dense(c, "marginal_cost_quadratic") for c in QUADRATIC_COSTS)
    return any(cost.to_numpy().any() for cost in costs)


def optimize_by_pypsa(
    n: pypsa.Network,
    config: PyPSAOptimizeRollingHorizonConfig,
    window: dict[str, int],
    extra_functionality: ExtraFunctionality | None,
) -> None:
    """Solve `n` by PyPSA's `optimize_with_rolling_horizon`, building a model for every window.

    Raises `SolveError` at the first window that does not solve, which PyPSA itself only logs.
    """
    logger = logging.getLogger("pypsa.optimization.abstract")
    failed = FailedWindows()
    level = logger.level
    logger.setLevel(min(logger.getEffectiveLevel(), logging.WARNING))
    logger.addHandler(failed)
    try:
        options = config.model_dump(exclude={"horizon_hours", "overlap_hours"})
        n.optimize.optimize_with_rolling_horizon(
            **options, **window, extra_functionality=extra_functionality
        )
    finally:
        logger.removeHandler(failed)
        logger.setLevel(level)


def windowed(da: xr.DataArray, start: int, length: int, *dims: str) -> np.ndarray:
    """Return the values of `da` over `length` snapshots from position `start`, in `dims` order."""
    if "snapshot" in da.dims:
        da = da.isel(snapshot=slice(start, start + length))
    return da.transpose(*dims).values


def same_mask(own: np.ndarray, theirs: np.ndarray) -> bool:
    """Return whether two label arrays have the same shape and the same masked entries."""
    return own.shape == theirs.shape and np.array_equal(own == -1, theirs == -1)


def variable_map(model: Model, full: Model, start: int, length: int) -> np.ndarray | None:
    """Return the label in `full` of each variable label of `model`, a window from `start`.

    Returns None if the variables of the two models do not match in shape or mask.
    """
    if list(model.variables) != list(full.variables):
        return None
    labels = np.full(model._xCounter, -1, dtype=np.int64)
    for name, var in model.variables.items():
        own = var.labels.values
        theirs = windowed(full.variables[name].labels, start, length, *var.labels.dims)
        if not same_mask(own, theirs):
            return None
        labels[own[own != -1]] = theirs[own != -1]
    return labels


def update_bounds(model: Model, full: Model, start: int, length: int) -> None:
    """Set the bounds of each variable of `model` to those of `full` over the window."""
    for name, var in model.variables.items():
        source = full.variables[name]
        lower = windowed(source.lower, start, length, *var.lower.dims)
        upper = windowed(source.upper, start, length, *var.upper.dims)
        if not (
            np.array_equal(lower, var.lower.values) and np.array_equal(upper, var.upper.values)
        ):
            var.update(lower=var.lower.copy(data=lower), upper=var.upper.copy(data=upper))


def summed_coefficients(
    own_vars: np.ndarray,
    full_vars: np.ndarray,
    full_coeffs: np.ndarray,
    labels: np.ndarray,
    columns: int,
) -> np.ndarray | None:
    """Return the coefficients of `own_vars` in the rows of a group without snapshots.

    Each row of `full` sums over all snapshots, each row of a window over its own, so a
    coefficient is looked up by the variable it multiplies. A variable repeated in a row
    takes the summed coefficient at its first term and 0 at the others. Returns None if
    a row of `full` has a term in the window that the window's row lacks.
    """
    rows = own_vars.shape[0]
    valid = full_vars != -1
    summed = scipy.sparse.csr_array(
        (full_coeffs[valid], (np.nonzero(valid)[0], full_vars[valid])), shape=(rows, columns)
    )
    row = np.repeat(np.arange(rows), own_vars.shape[1])
    mapped = np.where(own_vars == -1, -1, labels[own_vars]).ravel()
    key = row * columns + mapped
    terms = np.flatnonzero(mapped != -1)
    first = terms[np.unique(key[terms], return_index=True)[1]]
    coeffs = np.zeros(key.size)
    coeffs[first] = summed[row[first], mapped[first]]
    inside = np.zeros(columns, dtype=bool)
    inside[labels[labels != -1]] = True
    coo = summed.tocoo()
    needed = (coo.row * columns + coo.col)[inside[coo.col] & (coo.data != 0)]
    if not np.isin(needed, key[terms]).all():
        return None
    return coeffs.reshape(own_vars.shape)


def update_constraints(
    n: pypsa.Network, model: Model, full: Model, labels: np.ndarray, start: int, length: int
) -> bool:
    """Set the coefficients and right-hand sides of `model` to those of `full` over the window.

    A group over snapshots matches `full` term by term, and its first snapshot takes the
    state carried over from the window before by `CARRIED_OVER`. Returns False, with
    `model` unchanged, if the groups do not match in shape, mask or the variables of their
    terms, or if the first snapshot of a group not in `CARRIED_OVER` differs.
    """
    if list(model.constraints) != list(full.constraints):
        return False
    updates = {}
    for name, con in model.constraints.items():
        source = full.constraints[name]
        dims = sorted(con.labels.dims, key=lambda dim: dim != "snapshot")
        own_labels = con.labels.transpose(*dims).values
        if not same_mask(own_labels, windowed(source.labels, start, length, *dims)):
            return False
        own_vars = con.vars.transpose(*dims, "_term").values
        full_vars = windowed(source.vars, start, length, *dims, "_term")
        full_coeffs = windowed(source.coeffs, start, length, *dims, "_term")
        rhs = windowed(source.rhs, start, length, *dims).copy()
        if "snapshot" not in dims:
            rows = own_labels.size
            flat = (a.reshape(rows, -1) for a in (own_vars, full_vars, full_coeffs))
            coeffs = summed_coefficients(*flat, labels, full._xCounter)
            if coeffs is None:
                return False
            updates[name] = (dims, coeffs.reshape(own_vars.shape), rhs)
            continue
        if own_vars.shape != full_vars.shape:
            return False
        own_coeffs = con.coeffs.transpose(*dims, "_term").values
        mapped = np.where(own_vars == -1, -1, labels[own_vars])
        differ = (mapped != full_vars) & (own_labels != -1)[..., None]
        if differ[1:].any():
            return False
        coeffs = np.where(differ, own_coeffs, full_coeffs)
        if differ[0].any():
            if name not in CARRIED_OVER:
                return False
            names = con.labels.coords["name"].values
            row = Row(rhs[0], coeffs[0], own_coeffs[0], full_coeffs[0], differ[0], names)
            rhs[0] = CARRIED_OVER[name](n, name, row, start)
        updates[name] = (dims, coeffs, rhs)
    for name, (dims, coeffs, rhs) in updates.items():
        con = model.constraints[name]
        new_coeffs = con.coeffs.transpose(*dims, "_term").copy(data=coeffs)
        con.update(coeffs=new_coeffs, rhs=con.rhs.transpose(*dims).copy(data=rhs))
    return True


def update_objective(model: Model, full: Model, labels: np.ndarray) -> None:
    """Set the objective of `model` to the terms of `full` whose variables are in the window."""
    expression = full.objective.expression
    full_vars = expression.vars.values.ravel()
    valid = full_vars != -1
    weights = expression.coeffs.values.ravel()[valid]
    costs = np.bincount(full_vars[valid], weights=weights, minlength=full._xCounter)
    window = np.full(full._xCounter, -1, dtype=np.int64)
    own = np.flatnonzero(labels != -1)
    window[labels[own]] = own
    priced = np.flatnonzero(costs)
    priced = priced[window[priced] != -1]
    terms = {"coeffs": ("_term", costs[priced]), "vars": ("_term", window[priced])}
    data = xr.Dataset({**terms, "const": model.objective.expression.const})
    model.objective = LinearExpression(data, model)


def relabel(model: Model, window: SnapshotWindow) -> None:
    """Label the snapshots of `model` by those of `window`, with their periods and timesteps.

    `Model.assign_coords` of linopy 0.10 turns flat `(period, timestep)` labels into a
    `MultiIndex` and fails. So this sets each group's labels as it would, but directly, and
    sets the period and timestep of each snapshot too, which it would leave as they were.
    """
    index = window.network_index
    flat = window.is_flat
    levels = {lv: ("snapshot", index.get_level_values(lv)) for lv in SNAPSHOT_LEVELS if flat}
    for item in model._coordinate_carriers():
        if "snapshot" in item.dims:
            item._assign_coords(snapshot=window.model_index)
            if levels:
                item._data = item.data.assign_coords(levels)


def ramps_into_period(n: pypsa.Network, model: Model, start: int) -> bool:
    """Return whether `model` limits ramps and the snapshot at `start` starts a new period.

    PyPSA ramps the first snapshot of a window from the dispatch before it, also into a
    new investment period. The model over all snapshots does not ramp into a period, so
    it lacks the ramp limits of that snapshot.
    """
    if not n.has_periods or set(RAMP_LIMITS).isdisjoint(model.constraints):
        return False
    periods = n.snapshots.get_level_values("period")
    return periods[start] != periods[start - 1]


def follow(n: pypsa.Network, model: Model, full: Model, start: int, length: int) -> bool:
    """Change the data of `model` to the window of `full` from `start`, and return True.

    Returns False, with `model` unchanged, if the window does not fit the structure of
    `model`, such as a window limiting ramps that starts an investment period.
    """
    if ramps_into_period(n, model, start):
        return False
    labels = variable_map(model, full, start, length)
    if labels is None or not update_constraints(n, model, full, labels, start, length):
        return False
    update_bounds(model, full, start, length)
    update_objective(model, full, labels)
    window = SnapshotWindow.build(
        n, n.snapshots[start : start + length], options.optimization.model_snapshot_index
    )
    relabel(model, window)
    n._optimize_window = window
    n._model = model
    return True


def refuse_unlike_fresh(
    n: pypsa.Network,
    model: Model,
    config: PyPSAOptimizeRollingHorizonConfig,
    extra_functionality: ExtraFunctionality | None,
) -> None:
    """Raise `NotImplementedError` if `model` differs from a fresh build of its window by PyPSA.

    A fresh build replaces the model of `n`, so `model` is put back afterwards.
    """
    window = n._optimize_window
    fresh = build_model(n, window.network_index, config, extra_functionality)
    n._optimize_window = window
    n._model = model
    diff = ModelDiff.from_models(fresh, model, ignore_dims=["snapshot"])
    if not isinstance(diff, ModelDiff):
        groups = diff.value
    elif diff.is_empty:
        return
    else:
        spans = {name: (s.coef, s.rhs, s.sign) for name, s in diff.con_slices.items()}
        changed = [name for name, span in spans.items() if any(s.stop > s.start for s in span)]
        groups = changed or "the objective or variable bounds"
    raise NotImplementedError(
        f"Rolling horizon dispatch cannot reuse a model: it differs from a fresh build by "
        f"PyPSA in {groups}"
    )


def solver_for(model: Model, config: PyPSAOptimizeRollingHorizonConfig) -> Solver:
    """Return a HiGHS model of `model` that takes later changes of `model` in place."""
    solver_options = config.solver_options.model_dump()
    if options.params.optimize.log_to_console is not None:
        solver_options["log_to_console"] = options.params.optimize.log_to_console
    return Solver.from_name(
        config.solver_name, model=model, io_api="direct", options=solver_options, track_updates=True
    )


def carry_storage_state(n: pypsa.Network, before: object) -> None:
    """Start each storage of `n` at the state it held at the snapshot `before`, as PyPSA does."""
    n.c.stores.static.e_initial = n.c.stores.dynamic.e.loc[before].values
    soc = n.c.storage_units.dynamic.state_of_charge.loc[before].values
    n.c.storage_units.static.state_of_charge_initial = soc


def solve_windows(
    n: pypsa.Network,
    config: PyPSAOptimizeRollingHorizonConfig,
    window: dict[str, int],
    extra_functionality: ExtraFunctionality | None,
) -> None:
    """Solve `n` window by window, keeping one model per window length while windows fit it.

    The first window that reuses a model is checked against a fresh build by PyPSA, and
    raises `NotImplementedError` if they differ. Raises `SolveError` at the first window
    that does not solve.
    """
    snapshots = n.snapshots
    full = build_model(n, snapshots, config, extra_functionality)
    models: dict[int, tuple[Model, Solver]] = {}
    checked = False
    try:
        horizon = window["horizon"]
        for start in range(0, len(snapshots), horizon - window["overlap"]):
            length = min(horizon, len(snapshots) - start)
            if start:
                carry_storage_state(n, snapshots[start - 1])
            cached = models.get(length)
            if cached is not None and follow(n, cached[0], full, start, length):
                model, solver = cached
                if not checked:
                    refuse_unlike_fresh(n, model, config, extra_functionality)
                    checked = True
            else:
                if cached is not None:
                    cached[1].close()
                model = build_model(
                    n, snapshots[start : start + length], config, extra_functionality
                )
                solver = solver_for(model, config)
                models[length] = (model, solver)
            solver.solver_model.clearSolver()
            solver.solve(model=model, assign=True, ignore_dims=["snapshot"])
            if model.status != "ok":
                condition = model.termination_condition
                raise SolveError(f"PyPSA could not solve a window: {model.status} ({condition})")
            n.optimize.assign_solution()
            n.optimize.assign_duals(config.assign_all_duals)
            n.optimize.post_processing()
    finally:
        for _, solver in models.values():
            solver.close()


def optimize_rolling_horizon(
    n: pypsa.Network,
    config: PyPSAOptimizeRollingHorizonConfig,
    window: dict[str, int],
    extra_functionality: ExtraFunctionality | None = None,
) -> pypsa.Network:
    """Solve `n` one window at a time by `config`, and return it.

    `extra_functionality` changes the model of every window, as PyPSA's `optimize` has it.

    A window solves the `horizon` snapshots of `window`, the next starts `horizon - overlap`
    later, and a later window's results replace the earlier one's, as PyPSA's
    `optimize_with_rolling_horizon` does. Each result series then spans every snapshot.
    PyPSA keeps a series it writes whole on each window, such as `Bus.v_ang`, at the last
    window alone, so the windows before it are missing values.

    The models label investment periods by flat `(period, timestep)` snapshots, as linopy
    moves a model to the next window only by an index of that kind. A network with assets
    whose state reaches further back than a snapshot, or with quadratic costs, is solved by
    `optimize_by_pypsa` instead.
    """
    if reaches_back(n) or is_quadratic(n):
        optimize_by_pypsa(n, config, window, extra_functionality)
    else:
        n.consistency_check(strict=CONSISTENCY)
        with pypsa.option_context("optimization.model_snapshot_index", "flat"):
            solve_windows(n, config, window, extra_functionality)
    for c in n.components:
        for attr, series in c.dynamic.items():
            c.dynamic[attr] = series.reindex(n.snapshots)
    return n
