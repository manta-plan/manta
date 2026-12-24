# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from playbook.blocks import RecordContents

LIBRARY_RECORD = RecordContents(
    dims={
        "bus": "varchar",
        "carrier": "varchar",
        "entity": "varchar",
        "period": "bigint",
        "snapshot": "struct",
        "timestep": "timestamp",
    },
    coordinates={"period": frozenset({2030, 2040, 2050})},
    properties={
        "bus": frozenset({"country"}),
        "entity": frozenset({"technology_group"}),
        "snapshot": frozenset({"seg"}),
    },
    struct_fields={"snapshot": {"period": "period", "timestep": "timestep"}},
)
"""What a data record has that every playbook of the library runs on with its defaults."""
