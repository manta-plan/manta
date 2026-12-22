# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Blocks and playbooks that do no modelling, for the backend's integration tests.

The test stack names this package in `MANTA_BLOCK_SOURCES` and runs its blocks in a
slim image (docker/test-block-image.Dockerfile), so a playbook run takes seconds
instead of a PyPSA solve. Regenerate `catalogue.json` after changing a block:

    PYTHONPATH=tests/integration/block_library PLAYBOOK_ENV=test \\
        uv run python -m playbook.blocks manta_test_blocks \\
        > tests/integration/block_library/manta_test_blocks/catalogue.json
"""

from playbook.blocks import register_lazy

register_lazy("stamp", "manta_test_blocks.blocks:Stamp")
register_lazy("fail_on_purpose", "manta_test_blocks.blocks:FailOnPurpose")
