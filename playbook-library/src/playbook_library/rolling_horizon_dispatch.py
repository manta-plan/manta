# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import logging
import threading

import pandas as pd
import pypsa
from datarecord import Revision
from playbook.blocks.core import BlockDims, MantaBlock, SolveError
from pydantic import Field

from playbook_library.pypsa_configs import (
    LoadSheddingConfig,
    PyPSAOptimizeBlockConfig,
    PyPSAOptimizeRollingHorizonConfig,
)
from playbook_library.pypsa_helpers import (
    BUILT_COMPONENTS,
    investment_periods,
    nominal_attr,
    remove_unbuilt_cohorts,
    solve_and_write,
    to_network,
    unscope_global_constraints,
    write_network,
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


class RollingHorizonDispatchConfig(PyPSAOptimizeBlockConfig):
    optimize_config: PyPSAOptimizeRollingHorizonConfig = Field(
        default_factory=PyPSAOptimizeRollingHorizonConfig
    )
    periods: list[int] | None = Field(default=None, min_length=1)
    """The investment periods to dispatch, in a model with investment periods.

    An investment period is one of the years in which the model builds capacity. None
    dispatches every one in the selection. A period outside it is refused, and so is an
    empty list.
    """

    add_load_shedding: bool = False
    """Whether each bus may shed load at a cost, so demand the capacities cannot meet is shed.

    True adds a load-shedding generator at every bus, set by `load_shedding`, before the
    block dispatches. False adds none, which leaves any load shedding to the model.
    """

    load_shedding: LoadSheddingConfig = Field(default_factory=LoadSheddingConfig)
    """The cost and size of the load shedding that `add_load_shedding` adds."""

    time_aggregation: str | None = None
    """The time aggregation to solve by: the `name` given to an earlier `time_partition` block.

    A time aggregation groups the snapshots into clusters, which can last different
    hours. With one, `horizon_hours` and `overlap_hours` count clusters, not hours, so
    each must be a whole number. The results are spread over every
    snapshot. A model without that time aggregation is refused. So is a model with
    storage that each window cycles or starts afresh. None solves at full resolution.
    """


class RollingHorizonDispatch(MantaBlock[RollingHorizonDispatchConfig]):
    """Decide how to run a system, one window of time at a time.

    Only the results are written, whichever periods are dispatched. So the capacities
    dispatched against appear as `p_nom_opt` and the like, not as inputs.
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
        periods = investment_periods(base, self.selection)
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

    @staticmethod
    def drop_split_global_constraints(n: pypsa.Network, window: dict[str, int]) -> None:
        """Remove the limits over time of `n` other than 0 where `n` takes more than one `window`.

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

        The load-shedding generators are then part of the stored model, so a later
        results-only write includes their results.
        """
        n = to_network(base)
        n.optimize.add_load_shedding(**self.config.load_shedding.model_dump())
        return write_network(n, base)

    def refuse_restarting_storage(self, n: pypsa.Network) -> None:
        """Raise `NotImplementedError` for storage of `n` that a window starts afresh.

        The results of each window solved by a time aggregation are expanded as if the
        whole horizon were solved at once. That holds only while each window carries over
        the state the last window ended at. Cyclic storage cycles within each window. Over
        investment periods, storage that cycles or starts afresh per period does so within
        each window too.
        """
        multi_investment_periods = self.config.optimize_config.multi_investment_periods
        for ctype, cyclic, cycles_per_period, starts_per_period, _ in STATES.values():
            static = n.components[ctype].static
            per_period = static[cycles_per_period] | static[starts_per_period]
            restarting = static[cyclic] | (multi_investment_periods & per_period)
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
        `ValueError` if the snapshots of `n` do not all last the same hours, or if
        `horizon_hours` or `overlap_hours` is not a whole number of snapshots.
        """
        if self.config.time_aggregation is None:
            length = self.snapshot_hours(n)
            unit = f"snapshots of {length:g} hours"
        else:
            length, unit = 1.0, "clusters"
        config = self.config.optimize_config
        hours = {"horizon": config.horizon_hours, "overlap": config.overlap_hours}
        for key, value in hours.items():
            if not (value / length).is_integer():
                raise ValueError(
                    f"`{key}_hours` is {value:g}, which is not a whole number of {unit}. "
                    f"Set it to a multiple of {length:g}."
                )
        return {key: int(value / length) for key, value in hours.items()}

    @staticmethod
    def snapshot_hours(n: pypsa.Network) -> float:
        """Return the hours that every snapshot of `n` lasts, by its `stores` weighting.

        Raises `ValueError` if the snapshots of `n` do not all last the same hours.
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
        periods = self.selected_periods(base)
        n_new = to_network(base, self.selection, periods)
        decided = self.decided_capacities(base)
        if not decided.empty:
            self.fix_capacities(n_new, base, decided, periods)
        if not self.config.optimize_config.multi_investment_periods:
            unscope_global_constraints(n_new)
        if self.config.time_aggregation is not None:
            self.refuse_restarting_storage(n_new)
        if self.config.add_load_shedding:
            n_new.optimize.add_load_shedding(**self.config.load_shedding.model_dump())
            base = self.with_load_shedding(base)

        return solve_and_write(
            n_new,
            base,
            self.optimize,
            self.config.time_aggregation,
            multi_investment_periods=self.config.optimize_config.multi_investment_periods,
        )[1]
