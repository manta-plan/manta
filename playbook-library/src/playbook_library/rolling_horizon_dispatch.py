# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import logging
import math
import threading

import pypsa
from datarecord import Revision
from playbook.blocks.core import BlockDims, SolveError
from pydantic import ConfigDict, Field

from playbook_library.pypsa_configs import (
    LoadSheddingConfig,
    Preparation,
    PyPSAOptimizeBlockConfig,
    PyPSAOptimizeRollingHorizonConfig,
)
from playbook_library.pypsa_helpers import (
    Capacities,
    PyPSABlock,
    decided_capacities,
    fit_capacities,
    investment_periods,
    selected_labels,
    set_framework_log_levels,
    solve_and_write,
    to_network,
    unscope_global_constraints,
    whole_network,
    write_network,
)
from playbook_library.pypsa_spatial_aggregation import STATUS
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


class DispatchPreparation(Preparation):
    add_load_shedding: bool = True
    """Add the configured load-shedding generators. Turn off to keep their settings unused."""

    load_shedding: LoadSheddingConfig | None = Field(
        None, json_schema_extra={"x-manta-enabled-by": "add_load_shedding"}
    )
    """Cost and size of the load-shedding generator at each bus. None adds no load shedding."""


class RollingHorizonDispatchConfig(PyPSAOptimizeBlockConfig):
    model_config = ConfigDict(title="Rolling Horizon Dispatch")

    optimize_config: PyPSAOptimizeRollingHorizonConfig = Field(
        default_factory=PyPSAOptimizeRollingHorizonConfig
    )
    """How PyPSA builds and solves each window of the rolling horizon."""

    preparation: DispatchPreparation = Field(default_factory=DispatchPreparation)
    """Changes applied to the model after aggregation and before solving."""


class RollingHorizonDispatch(PyPSABlock[RollingHorizonDispatchConfig]):
    """Decide how to run a system, one window of time at a time.

    In a model with investment periods, it dispatches every period. A step that selects
    one period has it dispatch that period alone. It runs against the optimal capacities
    of an earlier capacity expansion (`Capacities.FIXED`). Only the results are written, so
    the capacities dispatched against appear as `p_nom_opt` and the like, not as inputs.

    It never solves over investment periods (`multi_investment_periods`), so PyPSA ignores
    the settings that make storage cycle or start afresh in each period, and storage
    carries its state from one period into the next.
    """

    ENV = "pypsa"
    CONFIG = RollingHorizonDispatchConfig
    DIMS = BlockDims(requires=frozenset({"snapshot"}))
    CAPACITIES = Capacities.FIXED

    @staticmethod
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

    def fix_capacities(self, n: pypsa.Network, base: Revision, periods: list[int]) -> None:
        """Fix in `n` the capacities that `base` decided for `periods` (`Capacities.FIXED`).

        A `base` that decided no capacity needs no results: its model dispatches on its
        own, as long as every capacity in it is fixed already. Raises `ValueError` if
        `base` decided capacities but has no results for one of `periods`, or if an asset
        of `n` is left without a decided capacity.
        """
        decided = decided_capacities(base)
        if not decided.empty:
            unsolved = sorted(set(periods).difference(self.solved_periods(base)))
            if unsolved:
                raise ValueError(f"The revision holds no results of the periods {unsolved}.")
        fit_capacities(self, n, base, decided)

    @staticmethod
    def drop_split_global_constraints(n: pypsa.Network, window: dict[str, int]) -> None:
        """Remove the limits over time of `n` other than 0 where its snapshots span several windows.

        A rolling horizon holds each global constraint within each window in full, so a
        limit over the whole horizon, such as on emissions, would apply to every window. A
        limit of 0 holds the same either way, and so does a limit on capacity, so those stay.
        """
        if len(n.snapshots) <= window["horizon"] - window["overlap"]:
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

    def with_load_shedding(self, base: Revision) -> Revision:
        """Add load shedding to the network of `base`, and store it as a child revision of it.

        The load-shedding generators are then part of the stored model, in every
        investment period, so a later results-only write includes their results. They are
        `existing` assets with their carrier as the value of the entity property, so that an
        entity aggregation merges them.
        """
        n = whole_network(base)
        before = n.c.generators.static.index
        n.optimize.add_load_shedding(**self.config.preparation.load_shedding.model_dump())
        added = n.c.generators.static.index.difference(before)
        n.c.generators.static.loc[added, STATUS] = "existing"
        entity = self.config.aggregation.entity
        if entity is not None:
            n.c.generators.static.loc[added, entity] = n.c.generators.static.loc[added, "carrier"]
        return write_network(n, base)

    def refuse_restarting_storage(self, n: pypsa.Network) -> None:
        """Raise `NotImplementedError` for storage of `n` that a window starts afresh.

        The results of each window solved by a time aggregation are expanded as if the
        whole horizon were solved at once. That holds only while each window carries over
        the state the last window ended at. Cyclic storage cycles within each window.
        """
        for ctype, cyclic, *_ in STATES.values():
            restarting = n.components[ctype].static[cyclic]
            if restarting.any():
                raise NotImplementedError(
                    f"Rolling horizon dispatch by a time aggregation of {ctype} "
                    f"{restarting[restarting].index.tolist()}, which each window restarts"
                )

    def window(self, n: pypsa.Network) -> dict[str, int]:
        """Return the `horizon` and `overlap` of PyPSA's rolling horizon, in snapshots of `n`.

        Without a time aggregation, a snapshot lasts the hours of its `stores` weighting,
        the hours that storage carries its state over. With one, `n` is clustered, and
        `horizon_hours` and `overlap_hours` count its clusters as they are. Raises
        `ValueError` if the snapshots do not all last the same hours, or if
        `horizon_hours` or `overlap_hours` is not a whole number of snapshots.
        """
        if self.config.aggregation.snapshot is None:
            length = self.snapshot_hours(n)
            unit = f"snapshots of {length:g} hours"
        else:
            length, unit = 1.0, "clusters"
        config = self.config.optimize_config
        hours = {"horizon": config.horizon_hours, "overlap": config.overlap_hours}
        for key, value in hours.items():
            if not math.isclose(value / length, round(value / length)):
                raise ValueError(
                    f"`{key}_hours` is {value:g}, which is not a whole number of {unit}. "
                    f"Set it to a multiple of {length:g}."
                )
        return {key: round(value / length) for key, value in hours.items()}

    @staticmethod
    def snapshot_hours(n: pypsa.Network) -> float:
        """Return the hours that each snapshot of `n` lasts, by its `stores` weighting.

        Raises `ValueError` if the snapshots do not all last the same hours.
        """
        lengths = sorted(n.snapshot_weightings["stores"].unique().tolist())
        if len(lengths) != 1:
            raise ValueError(
                f"The snapshots last {lengths} hours, but a rolling horizon in hours needs "
                "every snapshot to last the same. Dispatch a model at uniform resolution."
            )
        (length,) = lengths
        return length

    def optimize(self, n: pypsa.Network) -> pypsa.Network:
        """Solve `n` one window at a time, and return it.

        Each result series then spans every snapshot. PyPSA keeps a series it writes whole
        on each window, such as `Bus.v_ang`, at the last window alone, so the windows before
        it are missing values. Raises `SolveError` at the first window that does not solve,
        which PyPSA itself only logs.
        """
        window = self.window(n)
        self.drop_split_global_constraints(n, window)
        options = self.config.optimize_config.model_dump(exclude={"horizon_hours", "overlap_hours"})
        set_framework_log_levels()
        logger = logging.getLogger("pypsa.optimization.abstract")
        failed = FailedWindows()
        level = logger.level
        logger.setLevel(min(logger.getEffectiveLevel(), logging.WARNING))
        logger.addHandler(failed)
        try:
            n.optimize.optimize_with_rolling_horizon(**options, **window)
        finally:
            logger.removeHandler(failed)
            logger.setLevel(level)
        for c in n.components:
            for attr, series in c.dynamic.items():
                c.dynamic[attr] = series.reindex(n.snapshots)
        return n

    def run(self, base: Revision) -> Revision:
        periods = investment_periods(base)
        n_new = to_network(base)
        self.fix_capacities(n_new, base, periods)
        unscope_global_constraints(n_new)
        if self.config.aggregation.snapshot is not None:
            self.refuse_restarting_storage(n_new)
        preparation = self.config.preparation
        if preparation.add_load_shedding and preparation.load_shedding is not None:
            n_new.optimize.add_load_shedding(**preparation.load_shedding.model_dump())
            base = self.with_load_shedding(base)

        return solve_and_write(
            n_new, base, self.optimize, self.config, multi_investment_periods=False
        )[1]
