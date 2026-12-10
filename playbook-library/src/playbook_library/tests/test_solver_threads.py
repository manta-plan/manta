# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""How many threads HiGHS starts: the `threads` solver option, or its own choice without one."""

import subprocess
import sys

import pytest

pypsa = pytest.importorskip("pypsa", reason="the PyPSA blocks need PyPSA installed")

from playbook_library.pypsa_configs import PyPSAOptimizeRollingHorizonConfig, PyPSAOptimizeSchema

pytestmark = pytest.mark.pypsa


@pytest.mark.parametrize("schema", [PyPSAOptimizeSchema, PyPSAOptimizeRollingHorizonConfig])
def test_highs_chooses_its_threads_unless_a_step_sets_them(schema):
    assert schema().model_dump()["solver_options"]["threads"] == 0, "0 leaves the count to HiGHS"


SOLVES_WITH_TWO_THREADS = """
import pandas as pd
import pypsa

from playbook_library import pypsa_helpers
from playbook_library.pypsa_configs import PyPSAOptimizeRollingHorizonConfig, PyPSAOptimizeSchema

TWO_THREADS = {"threads": 2}

def network():
    n = pypsa.Network()
    n.set_snapshots(pd.date_range("2030-01-01", periods=24, freq="h"))
    n.add("Bus", "bus")
    n.add("Generator", "gen", bus="bus", p_nom=100.0, marginal_cost=10.0)
    n.add("Load", "load", bus="bus", p_set=50.0)
    return n

whole = pypsa_helpers.optimize_network(network(), PyPSAOptimizeSchema(solver_options=TWO_THREADS))
windows = network()
config = PyPSAOptimizeRollingHorizonConfig(solver_options=TWO_THREADS)
options = config.model_dump(exclude={"horizon_hours", "overlap_hours"})
windows.optimize.optimize_with_rolling_horizon(**options, horizon=12, overlap=0)
print(whole.objective, windows.generators_t.p["gen"].sum())
"""


def test_highs_solves_once_and_window_by_window_with_a_set_thread_count():
    """In a process of its own, so that no earlier solve of this test run has started
    HiGHS with another thread count."""
    done = subprocess.run(  # noqa: S603
        [sys.executable, "-c", SOLVES_WITH_TWO_THREADS],
        capture_output=True,
        text=True,
        check=False,
    )

    assert done.returncode == 0, done.stderr[-2000:]
    objective, dispatched = (float(value) for value in done.stdout.split()[-2:])
    assert objective == pytest.approx(24 * 50.0 * 10.0), "the single solve is optimal"
    assert dispatched == pytest.approx(24 * 50.0), "every window of the rolling horizon solved"
