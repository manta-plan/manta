# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import pytest

from manta.config.block_limit_config import solver_threads


@pytest.mark.parametrize(
    ("cpu_limit", "threads"),
    [("4", 4), ("2.5", 2), ("0.5", 1), ("0", None)],
    ids=["whole", "fraction", "below-one", "no-limit"],
)
def test_the_solver_threads_are_the_whole_cpus_of_the_block_cpu_limit(
    monkeypatch: pytest.MonkeyPatch, cpu_limit: str, threads: int | None
) -> None:
    # Given
    monkeypatch.setenv("MANTA_BLOCK_CPU_LIMIT", cpu_limit)

    # When / Then
    assert solver_threads() == threads
