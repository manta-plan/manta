# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from typing import Literal

from playbook.blocks.core import ConfigSchema
from pydantic import ConfigDict, Field


class LinopyModelSchema(ConfigSchema):
    # TODO: dynamically generate this schema from the linopy Model init signature, so
    # that we don't have to maintain it manually.
    model_config = ConfigDict(title="Solver Interface")

    solver_dir: str | None = None
    """Path where temporary files like the lp file or solution file should be stored.
    The default None results in taking the default temporary directory."""

    chunk: int | None = None
    """Chunksize used when assigning data, this can speed up large programs while keeping
    memory-usage low."""

    force_dim_names: bool = False
    """Whether assigned variables, constraints and data should always have custom dimension names,
    i.e. not matching dimension names "dim_0", "dim_1" and so on.
    These help to avoid unintended broadcasting over dimension."""

    auto_mask: bool = False
    """Whether to automatically mask variables and constraints where bounds, coefficients, or RHS
    values contain NaN. """

    freeze_constraints: bool = False
    """Whether constraints added to the model should be frozen to the CSR-backed representation by
    default."""

    set_names_in_solver_io: bool = True
    """Whether direct solver exports should include variable and constraint names by default."""


class HighsOptions(ConfigSchema):
    # TODO: dynamically generate this schema from the given Highs version, so that we
    # don't have to maintain it manually.
    model_config = ConfigDict(title="HiGHS Solver Options")

    solver: Literal["simplex", "ipx", "hipo"] = "hipo"
    """The HiGHS algorithm: the simplex method, or the IPX or HiPO interior point method."""
    parallel: Literal["on", "off"] = "on"
    primal_feasibility_tolerance: float = Field(1.0e-05, ge=1.0e-10)
    dual_feasibility_tolerance: float = Field(1.0e-05, ge=1.0e-10)
    random_seed: int = Field(123, ge=0, le=2147483647)
    run_crossover: Literal["on", "off"] = "off"
