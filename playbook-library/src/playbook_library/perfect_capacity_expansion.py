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


class PerfectCapacityExpansionConfig(PyPSAOptimizeBlockConfig):
    model_config = ConfigDict(title="Perfect Foresight Capacity Expansion")


class PerfectCapacityExpansion(PyPSABlock[PerfectCapacityExpansionConfig]):
    """Decide what to build in every investment period at once, with perfect foresight.

    All periods are solved as one problem, so each decision knows about every later
    period. It ignores the optimal capacities of earlier revisions
    (`Capacities.EXPAND`).
    """

    ENV = "pypsa"
    CONFIG = PerfectCapacityExpansionConfig
    DIMS = BlockDims(requires=frozenset({"snapshot", "period"}))
    CAPACITIES = Capacities.EXPAND

    def optimize(self, n: pypsa.Network) -> pypsa.Network:
        return optimize_network(n, self.config.optimize_config, multi_investment_periods=True)

    def run(self, base: Revision) -> Revision:
        n = to_network(base)
        fit_capacities(self, n, base)
        return solve_and_write(n, base, self.optimize, self.config, True)[1]
