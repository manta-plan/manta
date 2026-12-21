# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from collections.abc import Callable

import pytest
from pydantic import Field

from playbook.blocks.core import BlockDefinitionError, ConfigSchema
from playbook.blocks.registry import (
    BlockDescription,
    BlockNotRegisteredError,
    BlockRegistrationError,
    BlockUnavailableError,
    Catalogue,
    available_blocks,
    block_name,
    describe_block,
    get_block,
    import_block,
    load_block_sources,
    register,
    register_lazy,
    resolve_block,
)
from playbook.blocks.tests.fakes import FakeBlock, FakeNamespace, FakePassthrough


def test_get_block_resolves_registered_name():
    assert get_block("fake_passthrough") is FakePassthrough


def test_get_block_raises_on_unknown_name():
    with pytest.raises(BlockNotRegisteredError):
        get_block("does_not_exist")


def test_available_blocks_lists_registered_and_lazy_entries():
    register_lazy("fake_lazy_listed", "nowhere_in_particular:Block")
    blocks = available_blocks()

    assert "fake_passthrough" in blocks  # registered by importing its class
    assert blocks["fake_lazy_listed"] == "nowhere_in_particular:Block"


# --- How a block library announces its blocks ---


def test_a_lazily_registered_block_is_known_without_being_imported():
    # This is the whole contract between the framework and a block library: the name
    # is known everywhere, while the import happens only where the block runs.
    register_lazy("fake_lazy", "playbook.blocks.tests.fakes:FakePassthrough")
    assert "fake_lazy" in available_blocks()
    assert get_block("fake_lazy") is FakePassthrough


def test_registering_the_same_block_twice_is_harmless():
    # A library module is imported freely, so its registrations must not depend on
    # being run exactly once.
    register_lazy("fake_lazy_twice", "playbook.blocks.tests.fakes:FakePassthrough")
    register_lazy("fake_lazy_twice", "playbook.blocks.tests.fakes:FakePassthrough")
    assert get_block("fake_lazy_twice") is FakePassthrough


def test_two_libraries_cannot_claim_one_name():
    register_lazy("fake_lazy_contested", "one:Block")
    with pytest.raises(BlockRegistrationError, match="fake_lazy_contested"):
        register_lazy("fake_lazy_contested", "another:Block")


def test_a_block_whose_environment_is_missing_says_so_when_asked_for():
    register_lazy("fake_lazy_elsewhere", "not_installed_anywhere:Block")
    with pytest.raises(BlockUnavailableError, match="environment"):
        get_block("fake_lazy_elsewhere")


@pytest.mark.parametrize("sources", [[], ["playbook.blocks.tests.fakes"]])
def test_the_block_libraries_named_are_loaded(sources: list[str]) -> None:
    assert load_block_sources(sources) == sources


def test_register_rejects_duplicate_name():
    with pytest.raises(BlockRegistrationError):

        @register("fake_passthrough")
        class Dup(FakeBlock):
            pass


def test_block_name_finds_the_registered_name():
    assert block_name(FakePassthrough) == "fake_passthrough"


def test_block_name_refuses_to_guess_for_an_unregistered_block():
    class NeverRegistered(FakeBlock):
        pass

    # Guessing here would produce a name that nothing could look up, and the mistake
    # would only surface once something tried to run the block.
    with pytest.raises(BlockNotRegisteredError, match="register"):
        block_name(NeverRegistered)


def test_describe_block_reads_what_the_block_declares():
    spec = describe_block(FakePassthrough)
    assert spec.name == "fake_passthrough"
    assert spec.env == "default"
    assert spec.available
    assert spec.block_class() is FakePassthrough


class _Solver(ConfigSchema):
    threads: int = 1


def _block_with_solver_factory(factory: Callable[[], _Solver]) -> type[FakeBlock]:
    class _Group(ConfigSchema):
        solver: _Solver = Field(default_factory=factory)

    class _Config(ConfigSchema):
        group: _Group | None = None

    class _Block(FakeBlock):
        CONFIG = _Config

    return _Block


@pytest.mark.parametrize("factory", [_Solver, lambda: _Solver(threads=1)], ids=["class", "same"])
def test_describe_block_accepts_a_nested_model_defaulting_to_its_own_defaults(
    factory: Callable[[], _Solver],
):
    assert describe_block(_block_with_solver_factory(factory), "factory").config_schema


def test_describe_block_refuses_a_nested_model_defaulting_to_other_values():
    block = _block_with_solver_factory(lambda: _Solver(threads=4))
    with pytest.raises(BlockDefinitionError, match=r"_Group.solver defaults to something other"):
        describe_block(block, "factory")


def test_resolve_block_by_name_gives_a_usable_block():
    spec = resolve_block("fake_passthrough")
    assert spec.block_class() is FakePassthrough


def test_resolve_block_falls_back_to_the_catalogue_for_a_name_nothing_has_registered():
    # A process that never imports any block library (an orchestrator resolving
    # blocks purely from a catalogue passed to it) hits BlockNotRegisteredError, not
    # BlockUnavailableError, for every block it resolves — the catalogue must still
    # cover it.
    catalogue = Catalogue(
        blocks={
            "fake_never_registered_here": BlockDescription(
                name="fake_never_registered_here", env="solver", module="somewhere:FarAway"
            )
        }
    )
    spec = resolve_block("fake_never_registered_here", catalogue)
    assert spec.env == "solver"
    assert not spec.available


def test_resolve_block_raises_when_neither_registered_nor_in_the_catalogue():
    with pytest.raises(BlockNotRegisteredError):
        resolve_block("fake_never_registered_here", Catalogue())


@pytest.mark.parametrize(
    ("qualname", "block"),
    [("FakePassthrough", FakePassthrough), ("FakeNamespace.Nested", FakeNamespace.Nested)],
)
def test_import_block_returns_the_block_class_a_locator_names(qualname: str, block: type) -> None:
    assert import_block(f"playbook.blocks.tests.fakes:{qualname}") is block


def test_a_nested_block_class_round_trips_through_its_described_locator():
    locator = BlockDescription.for_block(FakeNamespace.Nested, "fake_nested").module
    assert import_block(locator) is FakeNamespace.Nested


@pytest.mark.parametrize(
    "name", ["Missing", "ROOT_AXES", "FakeConfig", "FakeNamespace", "FakeNamespace.Missing"]
)
def test_import_block_refuses_a_locator_that_names_no_block_class(name: str):
    with pytest.raises(BlockUnavailableError, match=f"no block class called '{name}'"):
        import_block(f"playbook.blocks.tests.fakes:{name}")
