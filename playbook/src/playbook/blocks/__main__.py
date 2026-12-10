# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Print a description of the blocks available in this environment, as JSON.

    python -m playbook.blocks <block library module> [...]

The modules named are imported first, so their blocks register themselves. Run it
once per environment and merge the results with `merge_catalogues` to get a
description of every block in the system, including the ones no single environment
could import.
"""

import json
import sys

from playbook.blocks.registry import catalogue, load_block_sources


def main(argv: list[str]) -> int:
    if not argv:
        raise SystemExit("usage: python -m playbook.blocks <block library module> [...]")
    load_block_sources(argv)
    print(json.dumps(catalogue().model_dump(mode="json"), indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
