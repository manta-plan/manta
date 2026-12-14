# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The committed catalogue of this library's blocks.

The file exists so that environments which cannot import the blocks - Manta's
backend, anything driving a playbook from outside - can still describe them and check
how a playbook wires them up. So most checks here run without PyPSA. The freshness
check - does the file still match what the blocks actually declare - can only run
where the blocks import, so it carries the pypsa marker.
"""

import pytest
from playbook.blocks import available_blocks

from playbook_library import library_catalogue


def library_block_names() -> set[str]:
    """The blocks this library registered, told apart from any others in the process."""
    return {
        name
        for name, locator in available_blocks().items()
        if locator.startswith("playbook_library.")
    }


def test_the_committed_catalogue_describes_exactly_the_registered_blocks():
    assert set(library_catalogue().blocks) == library_block_names()


def test_the_committed_catalogue_loads_without_pypsa():
    # Nothing in this module imports PyPSA, and the catalogue still reads.
    assert library_catalogue().blocks["time_partition"].env == "pypsa"


def test_the_committed_catalogue_carries_enough_to_offer_a_blocks_settings():
    for name, description in library_catalogue().blocks.items():
        assert description.env, name
        assert "properties" in description.config_schema, name


def test_load_shedding_depends_on_a_boolean_in_the_same_group():
    schema = library_catalogue().blocks["rolling_horizon_dispatch"].config_schema
    preparation = schema["$defs"]["DispatchPreparation"]["properties"]
    switch = preparation["load_shedding"]["x-manta-enabled-by"]
    assert switch == "add_load_shedding"
    assert preparation[switch]["type"] == "boolean"
    assert preparation[switch]["default"] is True


def test_every_settings_group_has_a_display_title():
    for name, description in library_catalogue().blocks.items():
        schema = description.config_schema
        assert " " in schema["title"], name
        for def_name, definition in schema.get("$defs", {}).items():
            assert definition["title"] != def_name, (name, def_name)


@pytest.mark.pypsa
def test_the_committed_catalogue_is_not_stale():
    # Regenerate with: pixi run -e pypsa catalogue
    pytest.importorskip("pypsa", reason="describing the blocks means importing them")

    from playbook.blocks import catalogue

    names = library_block_names()
    fresh = {name: entry for name, entry in catalogue().blocks.items() if name in names}
    assert library_catalogue().blocks == fresh
    for name, entry in fresh.items():
        committed = library_catalogue().blocks[name].config_schema["properties"]
        assert list(committed) == list(entry.config_schema["properties"]), (
            f"{name} keeps its settings in the order the block declares them"
        )
