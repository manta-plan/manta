# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from collections.abc import Sequence
from typing import Any, Literal, Self

from playbook.blocks.core import ConfigSchema
from pydantic import Field, computed_field, model_validator

from playbook_library import linopy_configs

try:
    # `pypsa.optimize.piecewise` only exists on an as-yet-unreleased pypsa feature
    # branch; fall back to `Any` until it lands in a released version.
    from pypsa.optimize.piecewise import PiecewiseOptions
except ImportError:
    PiecewiseOptions = Any


class _PyPSAOptimizeTransmissionLossesSchema(ConfigSchema):
    # TODO: separate into different pydantic models per mode, which we can switch between
    mode: Literal["secant", "tangent"] = "secant"
    """Linear approximation method."""

    atol: float = 1.0
    """Absolute tolerance in `secant` mode."""

    rtol: float = 0.1
    """Relative tolerance in `secant` mode."""

    max_segments: int = 20
    """Maximum number of segments in `secant` mode."""

    segments: int | None = None
    """Exact number of segments in `tangent` mode"""

    @model_validator(mode="after")
    def tangent_mode_must_have_segments(self: Self) -> Self:
        if self.mode == "tangent" and self.segments is None:
            raise ValueError("Must define number of segments in `tangent` mode.")
        return self


class PyPSAOptimizeSchema(ConfigSchema):
    # TODO: dynamically generate this schema from the PyPSA optimize function
    # signature, so that we don't have to maintain it manually.
    snapshots: Sequence | None = None
    """A list of snapshots to optimise, must be a subset of n.snapshots, defaults to n.snapshots"""

    multi_investment_periods: bool = False
    """Whether to optimise as a single investment period or to optimise in multiple investment
    periods.

    If multiple investment periods requested, the `period` dimension must exist in the
    model data.
    """

    transmission_losses: _PyPSAOptimizeTransmissionLossesSchema | None = None
    """Include piecewise linear approximation of transmission losses for passive branches

    See `https://go.pypsa.org/transmission-losses` for details.
    """

    linearized_unit_commitment: bool = False
    """Whether to optimise using the linearised unit commitment formulation or not."""

    model_kwargs: linopy_configs.LinopyModelSchema = Field(
        default_factory=linopy_configs.LinopyModelSchema
    )
    """Keyword arguments passed to the `linopy` `Model` instantiation."""

    # extra_functionality: Callable | None = None # we do not allow this in blocks

    assign_all_duals: bool = False
    """Whether to assign all dual values or only those that already have a designated place in the
    network."""

    solver_name: Literal["highs"] = "highs"
    """Name of the solver to use."""

    # log_to_console: bool | None = None, # we do not allow this in blocks

    # compute_infeasibilities: bool = False # we do not allow this in MVP blocks

    include_objective_constant: bool = True
    """Whether to include the objective constant (capital costs of existing infrastructure) as a
    variable in the objective function.

    Setting to False improves LP numerical conditioning, but the objective then leaves out the
    capital costs of what already exists."""

    committable_big_m: float | None = None
    """Big-M value for committable+extendable constraints.

    If None, PyPSA infers a scale from the network (e.g. peak load).
    Otherwise this numeric bound is used when no component-specific limit (p_nom_max) is available.
    """

    meshed_thresholds: Sequence[int] = Field(default_factory=lambda: [30, 100, 400])
    """Thresholds for splitting buses into nodal-balance constraint groups by bus connectivity
    count."""

    piecewise_options: list[PiecewiseOptions] = Field(default_factory=list)
    """Options to override defaults in piecewise constraint formulation.

    Each operator is interpreted as ``y operator f(x)``.
    """

    @computed_field
    def solver_options(self) -> linopy_configs.HighsOptions:
        """Settings to pass to the solver."""
        return linopy_configs.HighsOptions()


class PyPSAOptimizeRollingHorizonConfig(PyPSAOptimizeSchema):
    # TODO: dynamically generate this schema from the PyPSA
    # optimize.optimize_with_rolling_horizon function signature, so that we don't have
    # to maintain it manually.
    horizon_hours: float = Field(default=120, gt=0)
    """Hours of each window to solve at once.

    It must be a whole number of snapshots of the network solved. Solved by a time
    aggregation, whose clusters can last different hours, it counts clusters instead,
    and must be a whole number.
    """

    overlap_hours: float = Field(default=96, ge=0)
    """Hours that each window shares with the next, so each window moves forward by
    `horizon_hours` less this.

    It must be a whole number of snapshots of the network solved. Solved by a time
    aggregation, it counts clusters instead, as `horizon_hours` does. Results of the
    overlapping snapshots are superseded by those of the next window.
    """

    @model_validator(mode="after")
    def overlap_must_be_shorter_than_horizon(self: Self) -> Self:
        if self.overlap_hours >= self.horizon_hours:
            raise ValueError("`overlap_hours` must be smaller than `horizon_hours`.")
        return self


class PyPSAOptimizeBlockConfig(ConfigSchema):
    optimize_config: PyPSAOptimizeSchema = Field(default_factory=PyPSAOptimizeSchema)
    time_aggregation: str | None = None
    """The time aggregation to solve by: the `name` given to an earlier `time_partition` block.

    A time aggregation groups the snapshots into clusters, and the block solves one
    snapshot per cluster. The results cover every snapshot, spread over the cluster each
    falls in. A model without that time aggregation is refused. None solves at full
    resolution. A time aggregation cannot be combined with `optimize_config.snapshots`.
    """

    @model_validator(mode="after")
    def snapshots_are_not_chosen_with_a_time_aggregation(self: Self) -> Self:
        if self.time_aggregation is not None and self.optimize_config.snapshots is not None:
            raise ValueError(
                "`optimize_config.snapshots` cannot be set together with `time_aggregation`."
            )
        return self


class LoadSheddingConfig(ConfigSchema):
    marginal_cost: float = 100.0
    """The cost of shedding one unit of load, in the unit `sign` sets."""

    p_nom: float = 1e9
    """The most load each bus can shed, in the unit `sign` sets."""

    sign: float = 1e-3
    """The scale of shed load against the model's power unit.

    With power in MW, 1e-3 counts shed load in kW.
    """
