# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import logging
import threading
from pathlib import Path

import pandas as pd
import pypsa
from datarecord import Revision
from playbook.blocks.core import BlockDims, MantaBlock, SolveError
from pydantic import ConfigDict, Field

from playbook_library.debug_files import debug_folder
from playbook_library.pypsa_configs import (
    LoadSheddingConfig,
    Preparation,
    PyPSAOptimizeBlockConfig,
    PyPSAOptimizeRollingHorizonConfig,
)
from playbook_library.pypsa_helpers import (
    BUILT_COMPONENTS,
    investment_periods,
    nominal_attr,
    remove_unbuilt_cohorts,
    solve_and_write,
    solve_options,
    to_network,
    unscope_global_constraints,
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
    load_shedding: LoadSheddingConfig | None = None
    """Let each bus shed load at a cost, so that demand the capacities cannot meet is shed.

    A value adds a load-shedding generator at every bus, with this cost and size, before
    the block dispatches. None adds no load shedding.
    """


class RollingHorizonDispatchConfig(PyPSAOptimizeBlockConfig):
    model_config = ConfigDict(title="Rolling Horizon Dispatch")

    optimize_config: PyPSAOptimizeRollingHorizonConfig = Field(
        default_factory=PyPSAOptimizeRollingHorizonConfig
    )
    """How PyPSA builds and solves each window of the rolling horizon."""

    preparation: DispatchPreparation = Field(default_factory=DispatchPreparation)
    """Changes applied to the model after aggregation and before solving."""

    periods: list[int] | None = Field(default=None, min_length=1)
    """Investment periods to dispatch. None dispatches all of them."""


class RollingHorizonDispatch(MantaBlock[RollingHorizonDispatchConfig]):
    """Decide how to run a system, one window of time at a time.

    Only the results are written, whichever periods are dispatched. So the capacities
    dispatched against appear as `p_nom_opt` and the like, not as inputs.

    It never solves over investment periods (`multi_investment_periods`), so PyPSA ignores
    the settings that make storage cycle or start afresh in each period, and storage
    carries its state from one period into the next.
    """

    ENV = "pypsa"
    CONFIG = RollingHorizonDispatchConfig
    DIMS = BlockDims(requires=frozenset({"snapshot"}))

    @staticmethod
    def solved_periods(rev: Revision) -> list[int]:
        """Return the investment periods that `rev` has results for, without building a network.

        A revision without the result `p` or without investment periods has none.
        """
        if "p" not in rev.record.attributes or "period" not in rev.record.dimensions:
            return []
        solved = rev.record.attributes["p"].filter("snapshot IS NOT NULL")
        held = solved.project("snapshot.period").distinct()
        return sorted(period for (period,) in held.fetchall())

    @staticmethod
    def decided_capacities(rev: Revision) -> pd.Series:
        """Return the optimised capacity of each asset that `rev` has one for, by asset name.

        It reads the revision, not a network built from it, because a network fills an
        undecided capacity with 0.
        """
        names = {nominal_attr(c) + "_opt" for c in BUILT_COMPONENTS} & set(rev.record.attributes)
        frames = [rev.record.attributes[name].df().set_index("entity")["value"] for name in names]
        return pd.concat(frames) if frames else pd.Series(dtype=float)

    @staticmethod
    def apply_decided_capacities(n: pypsa.Network, decided: pd.Series) -> None:
        """Fix in `n` the capacity of each asset that `decided` has one for, matched by name.

        The rolling horizon dispatch then runs against the capacities that an earlier
        capacity expansion block optimised. Each such asset takes its capacity as given
        and is not extendable, so the dispatch cannot change it. An asset that `decided`
        lacks keeps its settings.
        """
        for c in n.components[BUILT_COMPONENTS]:
            attr = nominal_attr(c.name)
            static = c.static
            fixed = static.index.intersection(decided.index)
            static.loc[fixed, attr] = decided[fixed]
            static.loc[fixed, attr + "_extendable"] = False

    @staticmethod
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

    def selected_periods(self, base: Revision) -> list[int]:
        """Return the investment periods of `base` to dispatch, in model order.

        Raises `ValueError` if `periods` is set and the model has no investment periods,
        or lacks one of those set.
        """
        periods = investment_periods(base)
        if self.config.periods is None:
            return periods
        if not periods:
            raise ValueError("The model has no investment periods to dispatch some of.")
        missing = sorted(set(self.config.periods) - set(periods))
        if missing:
            raise ValueError(f"The model has no investment periods {missing}: {periods}.")
        return [period for period in periods if period in self.config.periods]

    def fix_capacities(
        self, n: pypsa.Network, base: Revision, decided: pd.Series, periods: list[int]
    ) -> None:
        """Fix in `n` the capacities `decided` that `base` holds for `periods`, the periods `n` has.

        Over a single period, overnight expansion removes the cohorts only an earlier period
        could have built. So this removes them too, where `base` has no capacity for them. Raises
        `ValueError` if `base` has no results for one of `periods`, or if an asset of `n`
        is left without a decided capacity.
        """
        unsolved = sorted(set(periods).difference(self.solved_periods(base))) if periods else []
        if unsolved:
            raise ValueError(f"The revision holds no results of the periods {unsolved}.")
        self.apply_decided_capacities(n, decided)
        if len(periods) == 1:
            remove_unbuilt_cohorts(n)
        self.refuse_undecided_capacities(n)

    def drop_split_global_constraints(self, n: pypsa.Network) -> None:
        """Remove the limits over time of `n` other than 0 where `n` takes more than one window.

        A rolling horizon holds each global constraint within each window in full, so a
        limit over the whole horizon, such as on emissions, would apply to every window. A
        limit of 0 holds the same either way, and so does a limit on capacity, so those stay.
        """
        config = self.config.optimize_config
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

    def with_load_shedding(self, base: Revision) -> Revision:
        """Add load shedding to the network of `base`, and store it as a child revision of it.

        The load-shedding generators are then part of the stored model, so a later
        results-only write includes their results. They are `existing` assets with their
        carrier as the value of the entity property, so that an entity aggregation merges them.
        """
        n = to_network(base)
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

    def optimize(self, n: pypsa.Network, solver_dir: Path | None) -> pypsa.Network:
        """Solve `n` one window at a time, and return it.

        Each result series then spans every snapshot. PyPSA keeps a series it writes whole
        on each window, such as `Bus.v_ang`, at the last window alone, so the windows before
        it are missing values. Raises `SolveError` at the first window that does not solve,
        which PyPSA itself only logs.

        With a `solver_dir`, the solver log of every window goes to one file there, and
        each window writes its LP file over that of the last. Once every window has solved,
        `optimize` deletes the LP file, so only the LP file of a failed window is kept.
        """
        self.drop_split_global_constraints(n)
        logger = logging.getLogger("pypsa.optimization.abstract")
        failed = FailedWindows()
        level = logger.level
        logger.setLevel(min(logger.getEffectiveLevel(), logging.WARNING))
        logger.addHandler(failed)
        try:
            with solve_options(self.config.optimize_config, solver_dir) as options:
                n.optimize.optimize_with_rolling_horizon(**options)
        finally:
            logger.removeHandler(failed)
            logger.setLevel(level)
        if solver_dir is not None:
            for problem in solver_dir.glob("*.lp"):
                problem.unlink()
        for c in n.components:
            for attr, series in c.dynamic.items():
                c.dynamic[attr] = series.reindex(n.snapshots)
        return n

    def run(self, base: Revision) -> Revision:
        debug = debug_folder(self, base)
        periods = self.selected_periods(base)
        n_new = to_network(base, select={"period": periods}) if periods else to_network(base)
        decided = self.decided_capacities(base)
        if not decided.empty:
            self.fix_capacities(n_new, base, decided, periods)
        unscope_global_constraints(n_new)
        if self.config.aggregation.snapshot is not None:
            self.refuse_restarting_storage(n_new)
        if self.config.preparation.load_shedding is not None:
            n_new.optimize.add_load_shedding(**self.config.preparation.load_shedding.model_dump())
            base = self.with_load_shedding(base)

        return solve_and_write(
            n_new, base, self.optimize, self.config, multi_investment_periods=False, debug=debug
        )[1]
