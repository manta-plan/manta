# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import logging
import threading
from functools import partial

import pypsa
from datarecord import Revision
from playbook.blocks.core import BlockDims, MantaBlock, SolveError
from pydantic import ConfigDict, Field

from playbook_library.pypsa_configs import (
    Aggregation,
    PyPSAFixedCapacityBlockConfig,
    PyPSAOptimizeRollingHorizonConfig,
)
from playbook_library.pypsa_helpers import (
    fixed_capacity_model,
    restarting_storage,
    solve_and_write,
)
from playbook_library.pypsa_time_aggregation import STATES

LIMITS_OVER_TIME = ["primary_energy", "operational_limit"]


class FailedWindows(logging.Handler):
    """A log handler that raises `SolveError` at the first window PyPSA could not solve.

    A rolling horizon solves the snapshots one window at a time. PyPSA logs a message for
    a window that does not solve, and moves on to the next. Only messages logged by the
    thread that created the handler count.
    """

    def __init__(self) -> None:
        super().__init__(logging.WARNING)
        self.thread = threading.get_ident()

    def emit(self, record: logging.LogRecord) -> None:
        message = record.getMessage()
        if record.thread == self.thread and message.startswith("Optimization failed"):
            raise SolveError(f"PyPSA could not solve a window: {message}")


def drop_split_global_constraints(
    n: pypsa.Network, config: PyPSAOptimizeRollingHorizonConfig
) -> None:
    """Remove the limits over time of `n` other than 0 where `n` takes more than one window.

    A rolling horizon holds each global constraint within each window in full, so a
    limit over the whole horizon, such as on emissions, would apply to every window. A
    limit of 0 holds the same either way, and so does a limit on capacity, so those stay.
    """
    if len(n.snapshots) <= config.horizon - config.overlap:
        return
    static = n.c.global_constraints.static
    over_time = static["type"].isin(LIMITS_OVER_TIME) & (static["constant"] != 0)
    split = static.index[over_time].unique("name")
    if split.empty:
        return
    n.remove("GlobalConstraint", split)
    logging.getLogger(__name__).warning(
        "Rolling horizon dispatch leaves out the global constraints %s: their limit holds "
        "over the whole horizon, which a rolling horizon would apply to each window in full.",
        split.tolist(),
    )


def optimize_rolling_horizon(
    n: pypsa.Network, config: PyPSAOptimizeRollingHorizonConfig
) -> pypsa.Network:
    """Solve `n` one window at a time by `config`, and return it.

    Each result series then spans every snapshot. PyPSA keeps a series it writes whole
    on each window, such as `Bus.v_ang`, at the last window alone, so the windows before
    it are missing values. Raises `SolveError` at the first window that does not solve,
    which PyPSA itself only logs. Limits over time that the windows would split are left
    out first, as `drop_split_global_constraints` sets out.
    """
    drop_split_global_constraints(n, config)
    logger = logging.getLogger("pypsa.optimization.abstract")
    failed = FailedWindows()
    level = logger.level
    logger.setLevel(min(logger.getEffectiveLevel(), logging.WARNING))
    logger.addHandler(failed)
    try:
        n.optimize.optimize_with_rolling_horizon(**config.model_dump())
    finally:
        logger.removeHandler(failed)
        logger.setLevel(level)
    for c in n.components:
        for attr, series in c.dynamic.items():
            c.dynamic[attr] = series.reindex(n.snapshots)
    return n


class RollingHorizonDispatchConfig(PyPSAFixedCapacityBlockConfig):
    model_config = ConfigDict(title="Rolling Horizon Dispatch")

    optimize_config: PyPSAOptimizeRollingHorizonConfig = Field(
        default_factory=PyPSAOptimizeRollingHorizonConfig
    )
    aggregation: Aggregation = Field(default_factory=Aggregation)
    """Merge buses, assets and snapshots before dispatch. Results cover the full model."""


class RollingHorizonDispatch(MantaBlock[RollingHorizonDispatchConfig]):
    """Decide how to run a system, one window of time at a time.

    Only the results are written, whichever periods are dispatched. So the capacities
    dispatched against appear as `p_nom_opt` and the like, not as inputs.
    """

    ENV = "pypsa"
    CONFIG = RollingHorizonDispatchConfig
    DIMS = BlockDims(requires=frozenset({"snapshot"}))

    def refuse_restarting_storage(self, n: pypsa.Network) -> None:
        """Raise `NotImplementedError` for storage of `n` that a window starts afresh.

        The results of each window solved by a time aggregation are expanded as if the
        whole horizon were solved at once. That holds only while each window carries over
        the state the last window ended at, which `restarting_storage` sets out.
        """
        multi_investment_periods = self.config.optimize_config.multi_investment_periods
        for state, (ctype, *_) in STATES.items():
            static = n.components[ctype].static
            restarting = restarting_storage(static, state, multi_investment_periods)
            if restarting.any():
                raise NotImplementedError(
                    f"Rolling horizon dispatch by a time aggregation of {ctype} "
                    f"{restarting[restarting].index.tolist()}, which each window restarts"
                )

    def run(self, base: Revision) -> Revision:
        optimize_config = self.config.optimize_config
        base, n_new = fixed_capacity_model(base, self.config)
        if self.config.aggregation.snapshot is not None:
            self.refuse_restarting_storage(n_new)

        return solve_and_write(
            n_new,
            base,
            partial(optimize_rolling_horizon, config=optimize_config),
            self.config.aggregation,
            multi_investment_periods=optimize_config.multi_investment_periods,
        )[1]
