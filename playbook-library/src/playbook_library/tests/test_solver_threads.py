# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""How many threads HiGHS is told to use, under the CPU limit of a container and without one."""

import subprocess
import sys
from pathlib import Path

import pytest

pypsa = pytest.importorskip("pypsa", reason="the PyPSA blocks need PyPSA installed")

from playbook_library import pypsa_helpers
from playbook_library.pypsa_configs import PyPSAOptimizeRollingHorizonConfig, PyPSAOptimizeSchema
from playbook_library.pypsa_helpers import read_cpu_limit, solve_settings

pytestmark = pytest.mark.pypsa


@pytest.mark.parametrize(
    ("content", "cpus"),
    [("400000 100000", 4), ("250000 100000", 2), ("50000 100000", 1), ("1600000 100000\n", 16)],
    ids=["whole", "fraction", "below-one", "trailing-newline"],
)
def test_the_cpu_limit_is_the_whole_cpus_of_the_container_limit(
    tmp_path: Path, content: str, cpus: int
):
    limit_file = tmp_path / "cpu.max"
    limit_file.write_text(content)

    assert read_cpu_limit(limit_file) == cpus


@pytest.mark.parametrize(
    "content",
    ["max 100000", "", "400000", "many 100000", "400000 0"],
    ids=["no-limit", "empty", "one-field", "not-a-number", "no-period"],
)
def test_there_is_no_cpu_limit_where_the_file_names_none(tmp_path: Path, content: str):
    limit_file = tmp_path / "cpu.max"
    limit_file.write_text(content)

    assert read_cpu_limit(limit_file) is None


def test_there_is_no_cpu_limit_without_the_file(tmp_path: Path):
    assert read_cpu_limit(tmp_path / "cpu.max") is None


@pytest.mark.parametrize("schema", [PyPSAOptimizeSchema, PyPSAOptimizeRollingHorizonConfig])
def test_highs_is_told_the_threads_of_the_cpu_limit(monkeypatch: pytest.MonkeyPatch, schema):
    monkeypatch.setattr(pypsa_helpers, "cpu_limit", lambda: 4)
    config = schema()

    settings = solve_settings(config)

    assert settings["solver_options"] == {**config.solver_options.model_dump(), "threads": 4}
    assert {**settings, "solver_options": None} == {**config.model_dump(), "solver_options": None}


def test_highs_chooses_its_threads_without_a_cpu_limit(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(pypsa_helpers, "cpu_limit", lambda: None)
    config = PyPSAOptimizeSchema()

    assert solve_settings(config) == config.model_dump()


SOLVES_UNDER_A_LIMIT = """
import pandas as pd
import pypsa

from playbook_library import pypsa_helpers
from playbook_library.pypsa_configs import PyPSAOptimizeRollingHorizonConfig, PyPSAOptimizeSchema

pypsa_helpers.cpu_limit = lambda: 2

def network():
    n = pypsa.Network()
    n.set_snapshots(pd.date_range("2030-01-01", periods=24, freq="h"))
    n.add("Bus", "bus")
    n.add("Generator", "gen", bus="bus", p_nom=100.0, marginal_cost=10.0)
    n.add("Load", "load", bus="bus", p_set=50.0)
    return n

whole = pypsa_helpers.optimize_network(network(), PyPSAOptimizeSchema())
windows = network()
windows.optimize.optimize_with_rolling_horizon(
    **pypsa_helpers.solve_settings(PyPSAOptimizeRollingHorizonConfig(horizon=12))
)
print(whole.objective, windows.generators_t.p["gen"].sum())
"""


def test_highs_solves_once_and_window_by_window_with_the_threads_of_a_cpu_limit():
    """In a process of its own, as HiGHS keeps the thread count of its first solve in a
    process and an earlier test may have solved without one."""
    done = subprocess.run(  # noqa: S603
        [sys.executable, "-c", SOLVES_UNDER_A_LIMIT], capture_output=True, text=True, check=False
    )

    assert done.returncode == 0, done.stderr[-2000:]
    objective, dispatched = (float(value) for value in done.stdout.split()[-2:])
    assert objective == pytest.approx(24 * 50.0 * 10.0), "the single solve is optimal"
    assert dispatched == pytest.approx(24 * 50.0), "every window of the rolling horizon solved"
