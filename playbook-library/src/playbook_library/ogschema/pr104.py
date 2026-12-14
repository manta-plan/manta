# SPDX-FileCopyrightText: 2026 Manta contributors
#
# SPDX-License-Identifier: MIT

"""The record types of SiennaSchemas pull request 104, which no release has yet.

Each model is taken from a schema file of
https://github.com/Sienna-Platform/SiennaSchemas/pull/104 at commit `8da532b`, named in its
docstring. It has the fields, the types and the units of that file. `power-openapi-models`
0.5.0 has none of these types, so the manifest reads them from here. The module goes once a
release has them.
"""

from power_openapi_models.core.models import CostCurve, EnergyUnitBasis, StorageCost
from power_openapi_models.infrastructure_core.models import MinMax
from pydantic import BaseModel, ConfigDict, Field

COMMIT = "8da532b"
TYPES = ("Carrier", "CarrierBus", "CarrierDemand", "CarrierStore", "CarrierSupply", "Link")
MW = "Units: MW."


class _Record(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: int
    name: str


class Carrier(_Record):
    """`Core/Topology/Carrier.json`: an energy carrier, such as hydrogen or heat."""


class CarrierBus(_Record):
    """`Core/Topology/CarrierBus.json`: a bus for a non-electric energy carrier."""

    available: bool
    carrier: int
    area: int | None = None
    load_zone: int | None = None


class CarrierDemand(_Record):
    """`Operations/SectorCoupling/CarrierDemand.json`: a demand at a carrier bus."""

    available: bool
    bus: int
    max_active_power: float = Field(description=MW)


class CarrierStore(_Record):
    """`Operations/SectorCoupling/CarrierStore.json`: storage of energy at a carrier bus."""

    available: bool
    bus: int
    storage_capacity: float = Field(description="Units: per energy_units — MWH: MWh, MWMIN: MWmin.")
    energy_units: EnergyUnitBasis | None = None
    storage_level_limits: MinMax = Field(description="Units: 1.")
    initial_storage_capacity_level: float = Field(description="Units: 1.")
    self_discharge: float | None = Field(None, description="Units: 1/min.")
    operation_cost: StorageCost | None = None


class CarrierSupply(_Record):
    """`Operations/SectorCoupling/CarrierSupply.json`: a source of energy at a carrier bus."""

    available: bool
    bus: int
    active_power_limits: MinMax = Field(description=MW)
    variable_cost: CostCurve | None = None


class LinkPort(BaseModel):
    """`LinkPort` of `Core/common.json`: an output port, and the flow at it per unit of input."""

    model_config = ConfigDict(extra="forbid")
    bus: int
    efficiency: float = Field(description="Units: 1.")


class Link(_Record):
    """`Operations/SectorCoupling/Link.json`: a conversion from one input bus to output ports."""

    available: bool
    bus: int
    carrier: int | None = None
    output_ports: list[LinkPort] = Field(min_length=1)
    input_active_power_limits: MinMax = Field(description=MW)
    variable_cost: CostCurve | None = None
