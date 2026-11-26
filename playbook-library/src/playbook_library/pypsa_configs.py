# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from collections.abc import Sequence
from typing import Annotated, Any, Literal, Self

from playbook.blocks import ConfigSchema, RecordProperty
from pydantic import ConfigDict, Field, model_validator

from playbook_library import linopy_configs

try:
    # `pypsa.optimize.piecewise` only exists on an as-yet-unreleased pypsa feature
    # branch; fall back to `Any` until it lands in a released version.
    from pypsa.optimize.piecewise import PiecewiseOptions
except ImportError:
    PiecewiseOptions = Any


class _PyPSAOptimizeTransmissionLossesSchema(ConfigSchema):
    # TODO: separate into different pydantic models per mode, which we can switch between
    model_config = ConfigDict(title="Transmission Losses")

    mode: Literal["secant", "tangent"] = "secant"
    """Linear approximation method."""

    atol: float = Field(1.0, gt=0.0)
    """Absolute tolerance in `secant` mode."""

    rtol: float = Field(0.1, ge=0.0)
    """Relative tolerance in `secant` mode."""

    max_segments: int = Field(20, ge=1)
    """Maximum number of segments in `secant` mode."""

    segments: int | None = Field(None, ge=1)
    """Exact number of segments in `tangent` mode"""

    @model_validator(mode="after")
    def tangent_mode_must_have_segments(self: Self) -> Self:
        if self.mode == "tangent" and self.segments is None:
            raise ValueError("Must define number of segments in `tangent` mode.")
        return self


class PyPSAOptimizeSchema(ConfigSchema):
    # TODO: dynamically generate this schema from the PyPSA optimize function
    # signature, so that we don't have to maintain it manually.
    model_config = ConfigDict(title="Optimisation")

    snapshots: Sequence | None = None
    """Snapshots to solve, a subset of the model's snapshots. None solves all of them."""

    multi_investment_periods: bool = False
    """Solve all investment periods together. Needs a model with a `period` dimension."""

    transmission_losses: _PyPSAOptimizeTransmissionLossesSchema | None = None
    """Approximate transmission losses on passive branches (go.pypsa.org/transmission-losses)."""

    linearized_unit_commitment: bool = False
    """Use the linearised unit commitment formulation."""

    model_kwargs: linopy_configs.LinopyModelSchema = Field(
        default_factory=linopy_configs.LinopyModelSchema
    )
    """Keyword arguments passed to the `linopy` `Model` instantiation."""

    # extra_functionality: Callable | None = None # we do not allow this in blocks

    assign_all_duals: bool = False
    """Keep every dual value, not only those the network has a place for."""

    solver_name: Literal["highs"] = "highs"
    """Name of the solver to use."""

    # log_to_console: bool | None = None, # we do not allow this in blocks

    # compute_infeasibilities: bool = False # we do not allow this in MVP blocks

    include_objective_constant: bool = True
    """Include the capital cost of existing assets in the objective."""

    committable_big_m: float | None = Field(None, gt=0.0)
    """Big-M for committable, extendable assets without `p_nom_max`. None lets PyPSA infer it."""

    meshed_thresholds: Sequence[int] = Field(default_factory=lambda: [30, 100, 400])
    """Bus connectivity thresholds that group the nodal balance constraints."""

    piecewise_options: list[PiecewiseOptions] = Field(default_factory=list)
    """Overrides for piecewise constraints, each read as `y operator f(x)`."""

    solver_options: linopy_configs.HighsOptions = Field(default_factory=linopy_configs.HighsOptions)
    """Settings to pass to the solver."""


class PyPSAOptimizeRollingHorizonConfig(PyPSAOptimizeSchema):
    # TODO: dynamically generate this schema from the PyPSA
    # optimize.optimize_with_rolling_horizon function signature, so that we don't have
    # to maintain it manually.
    model_config = ConfigDict(title="Rolling Horizon Optimisation")

    horizon: int = Field(100, ge=1)
    """Number of snapshots to consider in each iteration."""

    overlap: int = Field(0, ge=0)
    """Snapshots shared by two windows. The later window's results replace the earlier ones."""

    @model_validator(mode="after")
    def overlap_must_be_shorter_than_horizon(self: Self) -> Self:
        if self.overlap >= self.horizon:
            raise ValueError("`overlap` must be smaller than `horizon`.")
        return self


class Aggregation(ConfigSchema):
    model_config = ConfigDict(title="Model Aggregation")

    snapshot: Annotated[str, RecordProperty("snapshot")] | None = None
    """Time aggregation to solve by: the `name` of an earlier `time_partition` step."""

    bus: Annotated[str, RecordProperty("bus")] | None = None
    """Bus property to merge buses of one carrier by, such as `country`."""

    entity: Annotated[str, RecordProperty("entity")] | None = None
    """Entity property to merge assets by, such as `carrier`."""

    ungrouped: Literal["keep", "drop"] = "keep"
    """What to do with an asset that has no `entity` value: solve it alone, or leave it out."""

    clip_p_max_pu: float | None = Field(None, ge=0.0)
    """Set time-varying `p_max_pu` and `p_min_pu` values and storage unit `inflow` at or below
    this threshold, by absolute value, to 0, as PyPSA-Eur does."""

    @model_validator(mode="after")
    def drop_needs_entity(self: Self) -> Self:
        if self.ungrouped == "drop" and self.entity is None:
            raise ValueError("`ungrouped: drop` needs `entity` to be set.")
        return self


class PyPSAOptimizeBlockConfig(ConfigSchema):
    model_config = ConfigDict(title="Optimisation & Aggregation")

    optimize_config: PyPSAOptimizeSchema = Field(default_factory=PyPSAOptimizeSchema)
    aggregation: Aggregation = Field(default_factory=Aggregation)
    """Merge buses, assets and snapshots before solving. Results cover the full model."""

    @model_validator(mode="after")
    def snapshots_are_not_chosen_with_a_time_aggregation(self: Self) -> Self:
        if self.aggregation.snapshot is not None and self.optimize_config.snapshots is not None:
            raise ValueError(
                "`optimize_config.snapshots` cannot be set together with `aggregation.snapshot`."
            )
        return self


class LoadSheddingConfig(ConfigSchema):
    model_config = ConfigDict(title="Load Shedding")

    marginal_cost: float = Field(100.0, ge=0.0)
    """The cost of shedding one unit of load, in the unit `sign` sets."""

    p_nom: float = Field(1e9, ge=0.0)
    """The most load each bus can shed, in the unit `sign` sets."""

    sign: float = Field(1e-3, gt=0.0)
    """Scale of shed load against the model's power unit; 1e-3 turns MW into kW."""
