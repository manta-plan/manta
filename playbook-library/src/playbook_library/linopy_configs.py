# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from typing import Literal

from playbook.blocks.core import ConfigSchema
from pydantic import ConfigDict, Field


class HighsOptions(ConfigSchema):
    # TODO: dynamically generate this schema from the given Highs version, so that we
    # don't have to maintain it manually.
    model_config = ConfigDict(title="HiGHS Solver Options")

    solver: Literal["simplex", "ipx", "hipo"] = "hipo"
    """The HiGHS algorithm: the simplex method, or the IPX or HiPO interior point method."""

    parallel: Literal["on", "off"] = "on"
    """Let HiGHS use several CPU threads, where its algorithm can."""

    # TODO(post-MVP): decide on an upper bound, if needed.
    # Currently unbounded as we set it at the playbook level.
    threads: int = Field(0, ge=0)
    """The most CPU threads HiGHS starts. 0 lets HiGHS choose from the cores of the machine."""

    primal_feasibility_tolerance: float = Field(1.0e-05, ge=1.0e-10, le=1.0e-03)
    """Largest amount by which the solution may break a constraint or bound. Smaller values
    give a more exact solution but a slower solve."""

    dual_feasibility_tolerance: float = Field(1.0e-05, ge=1.0e-10, le=1.0e-03)
    """Largest error HiGHS accepts in the optimality conditions on the dual values (shadow
    prices). Smaller values give more exact prices but a slower solve."""

    random_seed: int = Field(123, ge=0, le=2147483647)
    """Seed for the random choices HiGHS makes, such as breaking ties between equally good
    steps. Any whole number from 0 to 2147483647."""

    run_crossover: Literal["on", "off"] = "off"
    """After an interior point solve (`ipx` or `hipo`), turn the solution into a corner
    (basic) solution, as the simplex method finds. Slower, but the result is more exact."""
