# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from typing import Annotated, Literal, Self

from playbook.blocks import ConfigSchema, RecordProperty
from pydantic import ConfigDict, Field, model_validator

from playbook_library import linopy_configs


def is_set(name: str) -> dict[str, object]:
    """Return a JSON schema that settings fit only if `name` is set to a value other than null."""
    return {"required": [name], "properties": {name: {"not": {"type": "null"}}}}


class _PyPSAOptimizeTransmissionLossesSchema(ConfigSchema):
    model_config = ConfigDict(title="Transmission Losses")

    mode: Literal["tangents"] = "tangents"
    """How PyPSA approximates the losses, which grow with the square of the flow. Currently
    only `tangents`: straight lines that touch the loss curve, which underestimate the
    losses between the points they touch."""

    segments: int = Field(2, ge=1, le=10)
    """Number of straight lines per flow direction. Each adds two constraints per line or
    transformer and snapshot, so fewer segments give a smaller model but a rougher
    approximation. A line that carries less than 1/(2 x `segments`) of its largest
    possible flow has no losses: with 2 segments, less than a quarter."""


class PyPSAOptimizeSchema(ConfigSchema):
    # TODO: dynamically generate this schema from the PyPSA optimize function
    # signature, so that we don't have to maintain it manually.
    model_config = ConfigDict(title="Optimisation")

    transmission_losses: _PyPSAOptimizeTransmissionLossesSchema | None = None
    """Add the power lost on AC lines and transformers, approximated by straight lines.
    An extendable line or transformer then needs a finite `s_nom_max`. None leaves losses out
    (see https://go.pypsa.org/transmission-losses)."""

    assign_all_duals: bool = False
    """Keep the dual value (shadow price) of every constraint in the results, not only those
    PyPSA stores by default, such as the marginal price at each bus."""

    solver_name: Literal["highs"] = "highs"
    """The solver to use. Currently only HiGHS."""

    include_objective_constant: bool = True
    """Include the capital cost of existing assets in the objective. It does not change the
    optimal capacities or dispatch; leaving it out can help the solver numerically."""

    solver_options: linopy_configs.HighsOptions = Field(default_factory=linopy_configs.HighsOptions)
    """Settings passed to the HiGHS solver."""


class PyPSAOptimizeRollingHorizonConfig(PyPSAOptimizeSchema):
    # TODO: dynamically generate this schema from the PyPSA
    # optimize.optimize_with_rolling_horizon function signature, so that we don't have
    # to maintain it manually.
    model_config = ConfigDict(title="Rolling Horizon Optimisation")

    horizon_hours: int = Field(default=336, gt=0, le=8784)
    """Hours of each window to solve at once.

    It must be a whole number of snapshots of the network solved. Solved by a time
    aggregation, whose clusters can last different hours, it counts clusters instead,
    and must be a whole number.
    """

    overlap_hours: int = Field(default=168, ge=0)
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


DROP_NEEDS_ENTITY = "`ungrouped: drop` needs `entity`. Set `entity`, or set `ungrouped` to `keep`."


class Aggregation(ConfigSchema):
    model_config = ConfigDict(
        title="Model Aggregation",
        json_schema_extra={
            "allOf": [
                {
                    "description": DROP_NEEDS_ENTITY,
                    "if": {
                        "required": ["ungrouped"],
                        "properties": {"ungrouped": {"const": "drop"}},
                    },
                    "then": is_set("entity"),
                }
            ]
        },
    )

    snapshot: Annotated[str, RecordProperty("snapshot")] | None = None
    """Time aggregation to solve by: the `name` of an earlier `time_partition` step.
    None solves every snapshot."""

    bus: Annotated[str, RecordProperty("bus")] | None = None
    """Bus property to merge buses of one carrier by, such as `country`.
    None keeps every bus."""

    entity: Annotated[str, RecordProperty("entity")] | None = None
    """Asset property to merge assets at one bus by, such as `carrier`.
    None keeps every asset."""

    ungrouped: Literal["keep", "drop"] = "keep"
    """What to do with an asset that has no value for the `entity` property: `keep` solves it
    on its own, `drop` leaves it out. Applies to the entity aggregation only."""

    @model_validator(mode="after")
    def drop_needs_entity(self: Self) -> Self:
        if self.ungrouped == "drop" and self.entity is None:
            raise ValueError(DROP_NEEDS_ENTITY)
        return self


class Preparation(ConfigSchema):
    model_config = ConfigDict(title="Model Preparation")

    clip_p_max_pu: float | None = Field(None, ge=0.0, le=1.0, title="Clip `p_max_pu`")
    """Clip `p_max_pu`, `p_min_pu` and storage inflows: set each time-varying value whose
    absolute value is at or below this threshold to zero. This removes tiny values that slow
    the solver. Choose None to leave these values unchanged."""


class PyPSAOptimizeBlockConfig(ConfigSchema):
    model_config = ConfigDict(title="Optimisation & Aggregation")

    aggregation: Aggregation = Field(default_factory=Aggregation)
    """Merge snapshots, buses and assets before solving, so the solver handles a smaller
    model. Results cover the full model."""

    preparation: Preparation = Field(default_factory=Preparation)
    """Changes applied to the model after aggregation and before solving."""

    optimize_config: PyPSAOptimizeSchema = Field(default_factory=PyPSAOptimizeSchema)
    """How PyPSA builds and solves the optimisation problem."""


class LoadSheddingConfig(ConfigSchema):
    model_config = ConfigDict(title="Load Shedding")

    marginal_cost: float = Field(1.0e5, gt=0.0, le=1.0e7)
    """Cost of shedding load, in the model's currency per MWh."""
