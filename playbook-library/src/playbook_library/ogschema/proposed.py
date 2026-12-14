# SPDX-FileCopyrightText: 2026 Manta contributors
#
# SPDX-License-Identifier: MIT

"""The investment types for carriers that row B5 of our review asks SiennaSchemas for.

No schema file has them, in a release or in pull request 104. Each pairs the fields of the
operations record in `pr104` that it sizes with those every Investments technology has:
capacity limits, a unit size, a capital cost, a lifetime and financial data. The lifetime is
a float and the financial data are optional, as rows E3 and E1 ask. The shapes are ours, and
they go once SiennaSchemas has its own.
"""

from power_openapi_models.core.models import CapitalCost, CostCurve, MinMaxByKey, StorageCost
from power_openapi_models.infrastructure_core.models import MinMax
from power_openapi_models.investments.models import TechnologyFinancialData
from pydantic import BaseModel, ConfigDict, Field

from playbook_library.ogschema.pr104 import LinkPort

TYPES = ("CarrierStoreTechnology", "CarrierSupplyTechnology", "ConversionTechnology")


class _Technology(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: int
    name: str
    available: bool
    power_systems_type: str
    bus: int
    unit_size: float | None = None
    capital_costs: CapitalCost | None = None
    lifetime: float | None = Field(None, description="Units: yr.")
    financial_data: TechnologyFinancialData | None = None


class ConversionTechnology(_Technology):
    """A candidate `Link` of pull request 104, sized by the flow it draws from its input bus."""

    carrier: int | None = None
    output_ports: list[LinkPort] = Field(min_length=1)
    capacity_limits: MinMax | MinMaxByKey | None = Field(None, description="Units: MW.")
    min_load_fraction: float | None = Field(None, description="Units: 1.")
    variable_cost: CostCurve | None = None


class CarrierStoreTechnology(_Technology):
    """A candidate `CarrierStore` of pull request 104, sized by the energy it holds."""

    capacity_limits: MinMax | MinMaxByKey | None = Field(None, description="Units: MWh.")
    self_discharge: float | None = Field(None, description="Units: 1/min.")
    operation_costs: StorageCost | None = None


class CarrierSupplyTechnology(_Technology):
    """A candidate `CarrierSupply` of pull request 104, sized by the flow it delivers."""

    capacity_limits: MinMax | MinMaxByKey | None = Field(None, description="Units: MW.")
    min_load_fraction: float | None = Field(None, description="Units: 1.")
    variable_cost: CostCurve | None = None
