# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from dotenv import load_dotenv
from runner.config import block_threads


def solver_threads() -> int | None:
    """How many threads the solver of a block starts under the CPU limit on block
    containers, `MANTA_BLOCK_CPU_LIMIT`: the whole CPUs of the limit, and at least one.
    None without a limit.

    The provisioner sets the limit on the containers. The backend reads the same setting,
    so the thread count of a run always fits the limit of its containers.
    """
    load_dotenv()
    return block_threads()
