# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import pandas as pd
import pypsa
from datarecord import Revision
from playbook.blocks.core import BlockDims
from pydantic import ConfigDict

from playbook_library.pypsa_configs import PyPSAOptimizeBlockConfig
from playbook_library.pypsa_helpers import (
    BUILT_COMPONENTS,
    Capacities,
    PyPSABlock,
    fit_capacities,
    investment_periods,
    nominal_attr,
    optimize_network,
    prepare_network,
    remove_other_period_constraints,
    remove_unbuilt_cohorts,
    to_network,
    write_aggregated_results,
)
from playbook_library.pypsa_spatial_aggregation import (
    is_result,
    output_attrs,
    remove_unbound_limits,
)
from playbook_library.pypsa_time_aggregation import STATES

Results = dict[tuple[str, str], pd.Series | pd.DataFrame]


class MyopicCapacityExpansionConfig(PyPSAOptimizeBlockConfig):
    model_config = ConfigDict(title="Myopic Foresight Capacity Expansion")


class MyopicCapacityExpansion(PyPSABlock[MyopicCapacityExpansionConfig]):
    """Decide what to build one investment period at a time, in order.

    Each period sees only what came before it, so decisions are made without
    knowledge of later periods - closer to how investment actually happens. No period
    keeps a cohort of an earlier build year that an earlier period solved did not build,
    so the first period starts from what exists alone. Only what this block built in the
    periods before counts as built: it ignores the optimal capacities of earlier
    revisions (`Capacities.EXPAND`). Storage starts each period afresh, or cycles within it.

    The network is merged by the aggregation once, and every period is solved on the
    merged network. The results of all periods are then expanded to every bus, asset and
    snapshot, and written as one child revision of the revision read. A network without
    investment periods is refused.

    A global constraint not scoped to one investment period is solved in every period,
    and keeps the shadow price of the last. Its full constant applies to each period
    alone, so an emissions budget meant for the whole horizon is not shared between
    periods: scope one constraint to each period instead.
    """

    ENV = "pypsa"
    CONFIG = MyopicCapacityExpansionConfig
    DIMS = BlockDims(requires=frozenset({"snapshot", "period"}))
    CAPACITIES = Capacities.EXPAND

    @staticmethod
    def add_brownfield(n: pypsa.Network, previous: pypsa.Network) -> None:
        """Carry what `previous` built into `n`, the network of the next investment period.

        Every extendable asset of an earlier build year that was active in the investment
        period of `previous` keeps the capacity built there and can no longer be extended,
        whatever its lifetime. Its minimum capacity becomes that capacity too, so it never
        meets a minimum above what was built.
        """
        (period,) = n.investment_periods
        for c in n.components[BUILT_COMPONENTS]:
            attr = nominal_attr(c.name)
            static = c.static
            active = previous.c[c.name].get_active_assets(previous.investment_periods)
            before = previous.c[c.name].static[active]
            earlier = static.index[static[attr + "_extendable"] & (static.build_year < period)]
            fixed = earlier.intersection(before.index)
            built = before.loc[fixed, attr + "_opt"]
            static.loc[fixed, attr] = built
            static.loc[fixed, attr + "_min"] = built
            static.loc[fixed, attr + "_extendable"] = False

    @staticmethod
    def storage_per_period(n: pypsa.Network) -> None:
        """Make each storage of `n` start each investment period as a solve of it alone does.

        Storage that cycles does so within each period, and any other starts each period
        at its initial state.
        """
        for ctype, cyclic, cycles_per_period, starts_per_period, _ in STATES.values():
            static = n.components[ctype].static
            cycles = static[cyclic] | static[cycles_per_period]
            static[cycles_per_period] = cycles
            static[starts_per_period] = ~cycles
            static[cyclic] = False

    @staticmethod
    def period_network(n: pypsa.Network, period: int) -> pypsa.Network:
        """Return the investment period `period` of `n`, with only the assets active in it.

        The global constraints of other periods are left out.
        """
        n_period = n.copy(investment_periods=[period])
        for c in n_period.components[BUILT_COMPONENTS]:
            n_period.remove(c.name, c.static.index[~c.get_active_assets(period)])
        remove_other_period_constraints(n_period)
        return n_period

    @staticmethod
    def results(n: pypsa.Network) -> Results:
        """Return the results of `n`, solved, by component and attribute."""
        held: Results = {}
        for c in n.components:
            outputs = output_attrs(c)
            for attr in outputs.intersection(c.static.columns):
                if is_result(attr):
                    held[c.name, attr] = c.static[attr]
            for attr in outputs.intersection(list(c.dynamic)):
                held[c.name, attr] = c.dynamic[attr]
        return held

    @staticmethod
    def store_results(n: pypsa.Network, periods: list[Results]) -> None:
        """Give `n` the results of each of its investment periods solved, `periods` in order.

        A series takes each period's values at its snapshots. A static result takes the
        value of the last period an asset is solved in. Where no period solved an asset,
        its built capacity is its nominal capacity, as for a fixed asset never active, and
        any other result is 0.
        """
        built = [(name, nominal_attr(name) + "_opt") for name in BUILT_COMPONENTS]
        for name, attr in dict.fromkeys([*built, *(key for results in periods for key in results)]):
            c = n.components[name]
            held = [results[name, attr] for results in periods if (name, attr) in results]
            values = pd.concat(held) if held else pd.Series(dtype=float)
            if attr in c.dynamic:
                c.dynamic[attr] = values.reindex(n.snapshots).fillna(0.0)
            else:
                latest = values[~values.index.duplicated(keep="last")]
                nominal = nominal_attr(name)
                unsolved = c.static[nominal] if attr == nominal + "_opt" else 0.0
                c.static[attr] = latest.reindex(c.static.index).fillna(unsolved)
        n.calculate_dependent_values()
        n.determine_network_topology()

    def optimize(self, n: pypsa.Network) -> pypsa.Network:
        return optimize_network(n, self.config.optimize_config, multi_investment_periods=True)

    def run(self, base: Revision) -> Revision:
        if not investment_periods(base):
            raise ValueError(
                "Myopic capacity expansion needs investment periods, and the network has none"
            )
        n = to_network(base)
        self.storage_per_period(n)
        n_agg = prepare_network(n, base, self.config)
        previous = None
        periods: list[Results] = []
        for period in n_agg.investment_periods:
            n_period = self.period_network(n_agg, period)
            if previous is not None:
                self.add_brownfield(n_period, previous)
            fit_capacities(self, n_period, base)
            remove_unbuilt_cohorts(n_period, period)
            remove_unbound_limits(n_period)
            previous = self.optimize(n_period)
            periods.append(self.results(previous))
        self.store_results(n_agg, periods)
        return write_aggregated_results(n_agg, n, base, self.config.aggregation, True)[1]
