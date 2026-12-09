# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import pypsa
from datarecord import Revision
from playbook.blocks.core import BlockDims
from pydantic import ConfigDict

from playbook_library.pypsa_configs import PyPSAOptimizeBlockConfig
from playbook_library.pypsa_helpers import (
    Capacities,
    PyPSABlock,
    fit_capacities,
    optimize_network,
    solve_and_write,
    to_network,
)


class OvernightCapacityExpansionConfig(PyPSAOptimizeBlockConfig):
    model_config = ConfigDict(title="Overnight Capacity Expansion")


class OvernightCapacityExpansion(PyPSABlock[OvernightCapacityExpansionConfig]):
    """Decide what to build, treating the whole model as one moment in time.

    It cannot run on a model with investment periods: a step running it selects one
    period, and the block then builds for that period from what exists alone. It ignores
    the optimal capacities of earlier revisions (`Capacities.EXPAND`), so the cohorts of
    an earlier build year that are extendable are left out, and runs on two periods are
    independent.

    Each cohort is an entity of its own build year, so runs on two periods never write
    the same cohort. An asset of an infinite lifetime, such as a line, has one optimal
    capacity across every period: a run on a second period overwrites the first one's,
    and the last run wins.
    """

    ENV = "pypsa"
    CONFIG = OvernightCapacityExpansionConfig
    DIMS = BlockDims(requires=frozenset({"snapshot"}), excludes=frozenset({"period"}))
    CAPACITIES = Capacities.EXPAND

    def optimize(self, n: pypsa.Network) -> pypsa.Network:
        # TODO (post-MVP): one period solves without multi_investment_periods, so PyPSA
        # ignores e_cyclic_per_period and cyclic_state_of_charge_per_period, and storage
        # cycles only where e_cyclic / cyclic_state_of_charge is set (as in HRV-SVN).
        # Treat the per-period flags as cyclic here, as PyPSA does with multiple periods.
        return optimize_network(n, self.config.optimize_config)

    def run(self, base: Revision) -> Revision:
        n = to_network(base)
        fit_capacities(self, n, base)
        return solve_and_write(n, base, self.optimize, self.config, False)[1]
