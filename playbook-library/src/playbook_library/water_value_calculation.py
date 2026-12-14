# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from typing import Annotated, Literal

import pandas as pd
import pypsa
from datarecord import Revision
from playbook.blocks import RecordDimCoord
from playbook.blocks.core import BlockDims
from pydantic import ConfigDict, Field

from playbook_library.pypsa_configs import (
    DispatchPreparation,
    PyPSAOptimizeBlockConfig,
    PyPSAOptimizeSchema,
)
from playbook_library.pypsa_helpers import (
    Capacities,
    PyPSABlock,
    fix_capacities,
    investment_periods,
    optimize_network,
    prepare_network,
    selected_labels,
    to_network,
    unscope_global_constraints,
    with_load_shedding,
    write_series,
)
from playbook_library.pypsa_spatial_aggregation import expand_network
from playbook_library.pypsa_time_aggregation import snapshot_map


class WaterValueOptimizeSchema(PyPSAOptimizeSchema):
    linearized_unit_commitment: Literal[True] = True
    """Use the linearised unit commitment formulation. Binary status variables would make the
    problem mixed integer, and a mixed integer solve gives no marginal prices."""


class WaterValueCalculationConfig(PyPSAOptimizeBlockConfig):
    model_config = ConfigDict(title="Water Value Calculation")

    optimize_config: WaterValueOptimizeSchema = Field(default_factory=WaterValueOptimizeSchema)
    """How PyPSA builds and solves each investment period."""

    preparation: DispatchPreparation = Field(default_factory=DispatchPreparation)
    """Changes applied to the model after aggregation and before solving."""

    carriers: list[Annotated[str, RecordDimCoord("carrier")]] = Field(min_length=1)
    """Carriers of the stores to value, such as `H2`."""


class WaterValueCalculation(PyPSABlock[WaterValueCalculationConfig]):
    """Price the energy in long-duration stores, so a rolling horizon dispatch keeps it for later.

    Each investment period is solved whole, with the capacities a solve of the record
    decided (`Capacities.FIXED`), and gives the marginal price at each store's bus: the
    value of energy kept in the store, its water value. A step that selects one period
    has it value that period alone. Each valued store cycles over the period, from and
    to a level the solve chooses. Solved by a coarse time aggregation, such as one
    snapshot a month, it stands for an owner who knows only a rough forecast of the year.
    A solve of the whole period holds every global constraint of the period in full, such
    as a limit on emissions, which a rolling horizon dispatch leaves out, so the water
    values carry its cost. Each store of `carriers` then takes its water value as its
    `marginal_cost` at every snapshot, the one input this block writes. A rolling horizon
    dispatch of the result sees what energy in the store is worth beyond each of its own
    windows. Each store keeps its own `marginal_cost` at the snapshots of the other
    periods.
    Solved by an aggregation, the prices of a merged bus apply to each of its buses,
    and those of a time cluster to each of its snapshots. With
    `preparation.load_shedding`, the solve sheds load as a dispatch of the same setting
    does, and the written revision holds the water values alone, without the
    load-shedding generators.
    """

    ENV = "pypsa"
    CONFIG = WaterValueCalculationConfig
    DIMS = BlockDims(requires=frozenset({"snapshot"}))
    CAPACITIES = Capacities.FIXED

    def valued_stores(self, n: pypsa.Network) -> pd.Series:
        """Return the bus of each store of `n` of `carriers`, by store name.

        Raises `ValueError` if a carrier has no store, or a store of them is cyclic. Each
        window of the rolling horizon dispatch that uses the values would restart it by
        itself, so its water value would not carry its energy beyond a window.
        """
        stores = n.stores[n.stores.carrier.isin(self.config.carriers)]
        missing = sorted(set(self.config.carriers) - set(stores.carrier))
        if missing:
            raise ValueError(f"The model has no stores of the carriers {missing}.")
        restarting = stores.index[stores.e_cyclic]
        if not restarting.empty:
            raise ValueError(
                f"The stores {restarting.tolist()} restart: a rolling horizon dispatch restarts "
                "them within each window, so a water value gives them no seasonal behaviour."
            )
        return stores.bus

    def marginal_prices(self, n: pypsa.Network, rev: Revision) -> pd.DataFrame:
        """Solve `n`, built from `rev`, by `aggregation` in one go; return bus prices.

        The prices cover every bus and snapshot of `n`, per unit of energy.
        """
        aggregation = self.config.aggregation
        solved = optimize_network(prepare_network(n, rev, self.config), self.config.optimize_config)
        prices = expand_network(solved, n, rev, aggregation).buses_t.marginal_price
        if aggregation.snapshot is None:
            return prices
        representatives = snapshot_map(n, rev, aggregation.snapshot)
        return prices.loc[representatives.to_numpy()].set_axis(representatives.index)

    def period_values(self, model: Revision, base: Revision, period: int | None) -> pd.DataFrame:
        """Return the water value of each store of `carriers` over `period` of `model`.

        `model` is `base` with any load shedding. None values the whole model.
        """
        periods = None if period is None else [period]
        n = to_network(model, periods)
        fix_capacities(self, n, base, investment_periods(base) if periods is None else periods)
        unscope_global_constraints(n)
        buses = self.valued_stores(n)
        n.stores.loc[buses.index, "e_cyclic"] = True
        return self.marginal_prices(n, model)[buses].set_axis(buses.index, axis=1)

    def run(self, base: Revision) -> Revision:
        load_shedding = self.config.preparation.load_shedding
        model = base
        if load_shedding is not None:
            model = with_load_shedding(base, load_shedding, self.config.aggregation.entity)
        labels = selected_labels(base)
        periods = [None] if "period" in labels else investment_periods(base) or [None]
        values = pd.concat([self.period_values(model, base, period) for period in periods])
        if "period" in labels:
            values.index = pd.MultiIndex.from_product([[labels["period"]], values.index])
        return write_series(base, "Store", "marginal_cost", values)
