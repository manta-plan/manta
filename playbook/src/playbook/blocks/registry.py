# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Which blocks exist, and how to describe them without running them.

Blocks are looked up by name so that a playbook can include a block that cannot be imported here:
each block only works inside its own environment, and no single environment has all
of them. That is also why the catalogue exists. Run

    python -m playbook.blocks <block library module>

once per environment and merge the results, and you get a description of every block
in the system (enough to describe it, offer its settings, and check a playbook using it)
without needing an environment that can import them all.

Block libraries (such as `playbook_library`) announce their blocks by calling
`register_lazy` when they are imported, naming the module each block lives in without
importing it. A block library also ships `catalogue.json`, the committed description of
its blocks, and may ship playbooks (see `playbook.playbooks.library`). Whoever drives
this package names the libraries it wants; this package reads no setting to find them.
"""

import importlib
import json
import re
from importlib import util
from importlib.machinery import ModuleSpec, PathFinder
from pathlib import Path
from types import ModuleType
from typing import TYPE_CHECKING, get_args

from pydantic import BaseModel, ConfigDict, Field, field_serializer
from pydantic.fields import FieldInfo

from playbook.blocks.core import Block, BlockDefinitionError, BlockDims, ConfigSchema
from playbook.blocks.environments import EnvironmentSpec, current_env

if TYPE_CHECKING:
    from collections.abc import Iterable

_SNAKE_CASE_RE = re.compile(r"(?<!^)(?=[A-Z])")

CATALOGUE_VERSION = 2
"""Bumped when the catalogue's shape changes, so a reader can tell what it has."""


def _snake_case(name: str) -> str:
    return _SNAKE_CASE_RE.sub("_", name).lower()


def _nested_models(annotation: object) -> list[type[BaseModel]]:
    """The settings models `annotation` names, itself or as one of its type arguments."""
    candidates = (annotation, *get_args(annotation))
    return [c for c in candidates if isinstance(c, type) and issubclass(c, BaseModel)]


def _factory_overrides_defaults(field: FieldInfo, nested: type[BaseModel]) -> bool:
    """Whether `field` is a `nested` model whose default factory builds it with values
    other than its own defaults."""
    if nested is not field.annotation or field.default_factory in (None, nested):
        return False
    return field.get_default(call_default_factory=True) != nested()


def _check_default_factories(
    model: type[BaseModel], seen: frozenset[type[BaseModel]] = frozenset()
) -> None:
    """Refuse a nested settings model whose default factory builds anything but the
    model with its own defaults.

    Pydantic writes no `default` into the JSON schema for a field with a default
    factory. Whoever reads only the schema, such as the runner's output cache, can then
    only take a nested model that is left out to be the model built empty.
    """
    seen = seen | {model}
    for name, field in model.model_fields.items():
        for nested in _nested_models(field.annotation):
            if _factory_overrides_defaults(field, nested):
                raise BlockDefinitionError(
                    f"{model.__name__}.{name} defaults to something other than "
                    f"{nested.__name__}() with its own defaults, which its JSON schema "
                    f"cannot say. Use `default_factory={nested.__name__}` and change "
                    f"the defaults on {nested.__name__} instead."
                )
            if nested not in seen:
                _check_default_factories(nested, seen)


class BlockRegistrationError(Exception):
    """Raised when registering a block under a name that is already taken."""


class BlockNotRegisteredError(Exception):
    """Raised by `get_block` when nothing in this process has registered a name.

    A statement about this process only, not about the name overall: a `Catalogue`
    built somewhere else may still describe it, which is what lets `resolve_block`
    use one as a second, out-of-band source before treating the name as unknown.
    """


class BlockUnavailableError(Exception):
    """Raised when a known block cannot be imported here.

    Usually this means the block's dependencies belong to a different environment
    than the one this process runs in.
    """


class BlockDescription(BaseModel):
    """Everything about a block that can be known without importing it.

    This is enough to add a block to a playbook by name, offer its settings, and
    check them, in a process that cannot import it.
    """

    model_config = ConfigDict(frozen=True)

    name: str
    env: str
    manifest: str | None = None
    module: str
    """Where the block's class lives, as `module:Class`."""
    doc: str = ""
    """The first line of the block's docstring, as a one-line summary."""
    dims: BlockDims = BlockDims()
    config_schema: dict = Field(default_factory=dict)
    """The block's settings, as a JSON schema."""

    @field_serializer("dims")
    def _serialise_dims(self, dims: BlockDims) -> dict[str, list[str] | bool]:
        # Sorted, so that two runs of the same environment produce the same file.
        return {
            "requires": sorted(dims.requires),
            "adds": sorted(dims.adds),
            "removes": sorted(dims.removes),
            "excludes": sorted(dims.excludes),
            "selectable": dims.selectable,
        }

    @classmethod
    def for_block(cls, block: type[Block], name: str) -> "BlockDescription":
        _check_default_factories(block.CONFIG)
        return cls(
            name=name,
            env=block.ENV,
            manifest=block.MANIFEST,
            module=f"{block.__module__}:{block.__qualname__}",
            doc=(block.__doc__ or "").strip().split("\n")[0],
            dims=block.DIMS,
            config_schema=block.CONFIG.model_json_schema(),
        )


class Catalogue(BaseModel):
    """A description of the blocks that could be imported where it was made.

    One environment can rarely import every block, so a full picture is built by
    making a catalogue in each environment and merging them.
    """

    model_config = ConfigDict(frozen=True)

    catalogue_version: int = CATALOGUE_VERSION
    generated_in_env: str | None = None
    blocks: dict[str, BlockDescription] = Field(default_factory=dict)
    environments: dict[str, EnvironmentSpec] = Field(default_factory=dict)


class BlockSpec:
    """A block a playbook can use, whether or not it can be imported here.

    Every step in a playbook holds one of these instead of a block class, so that a
    playbook can be built, read, and dispatched from a process that cannot import its
    blocks. Running a block needs the real class, so asking for a class that
    is not available raises `BlockUnavailableError`, whose message states the
    environment the block needs.
    """

    def __init__(self, description: BlockDescription, block_cls: type[Block] | None = None) -> None:
        self.description = description
        self._block_cls = block_cls

    @property
    def name(self) -> str:
        return self.description.name

    @property
    def env(self) -> str:
        return self.description.env

    @property
    def manifest(self) -> str | None:
        return self.description.manifest

    @property
    def dims(self) -> BlockDims:
        return self.description.dims

    @property
    def config_schema(self) -> dict:
        return self.description.config_schema

    @property
    def label(self) -> str:
        """A short name for this block, for use in messages."""
        return self.description.module.rpartition(":")[2] or self.name

    @property
    def available(self) -> bool:
        """Whether this block can actually be run here."""
        return self._block_cls is not None

    def environment(self) -> EnvironmentSpec:
        return EnvironmentSpec(name=self.env, manifest=self.manifest)

    def config_model(self) -> type[ConfigSchema] | None:
        """The block's settings class, if the block can be imported here."""
        return self._block_cls.CONFIG if self._block_cls is not None else None

    def block_class(self) -> type[Block]:
        """The real block class, for running it."""
        if self._block_cls is None:
            raise BlockUnavailableError(
                f"Block {self.name!r} is described in the catalogue but cannot be "
                f"imported here. It needs the {self.env!r} environment."
            )
        return self._block_cls

    def __eq__(self, other: object) -> bool:
        if not isinstance(other, BlockSpec):
            return NotImplemented
        return self.description == other.description

    def __hash__(self) -> int:
        return hash(self.description)

    def __repr__(self) -> str:
        return f"BlockSpec({self.name!r})"


_REGISTRY: dict[str, type[Block]] = {}
_LAZY: dict[str, str] = {}


def register_lazy(name: str, locator: str) -> None:
    """Register a block as `module:Class` without importing it.

    This is how a block library announces its blocks: the name becomes known in every
    environment, but the import, and with it the library's heavy dependencies,
    happens only where the block runs. Registering the same name with the
    same locator twice is harmless, so a library module can be imported freely.
    """
    if _LAZY.get(name) == locator:
        return
    if name in _REGISTRY or name in _LAZY:
        raise BlockRegistrationError(f"A block is already registered under the name {name!r}")
    _LAZY[name] = locator


def load_block_sources(sources: "Iterable[str]") -> list[str]:
    """Import the block libraries and return their names.

    Importing a library runs its `register_lazy` calls, which is all it takes for its
    blocks to become known here.
    """
    loaded = []
    for module_name in sources:
        importlib.import_module(module_name)
        loaded.append(module_name)
    return loaded


def register(name: str | None = None):
    """Class decorator that registers a block under `name`.

    Without a name, the class name is used in snake_case, so `MyBlock` becomes
    `my_block`.
    """

    def _decorate(cls: type[Block]) -> type[Block]:
        registered_name = name or _snake_case(cls.__name__)
        if registered_name in _REGISTRY or registered_name in _LAZY:
            raise BlockRegistrationError(
                f"A block is already registered under the name {registered_name!r}"
            )
        _REGISTRY[registered_name] = cls
        return cls

    return _decorate


def get_block(name: str) -> type[Block]:
    """The block class registered under `name`, imported now if not already."""
    if name in _REGISTRY:
        return _REGISTRY[name]

    if name in _LAZY:
        block = import_block(_LAZY[name])
        _REGISTRY[name] = block
        return block

    raise BlockNotRegisteredError(
        f"No block registered under {name!r}. Available blocks: {sorted(available_blocks())}"
    )


def import_block(locator: str) -> type[Block]:
    """The block class at `locator`, written `module:Class` as a catalogue has it.

    This needs no block library to be loaded first, so a process told which block to
    run by its catalogue entry imports that block's module and nothing else.

    Raises:
        BlockUnavailableError: If the module cannot be imported here.
    """
    module_name, _, class_name = locator.partition(":")
    try:
        module = importlib.import_module(module_name)
    except ImportError as exc:
        raise BlockUnavailableError(
            f"Block {locator!r} could not be imported ({exc}). Is the "
            "environment providing its ENV active?"
        ) from exc
    found: object = module
    for part in class_name.split("."):
        found = vars(found).get(part) if isinstance(found, ModuleType | type) else None
    if not (isinstance(found, type) and issubclass(found, Block)):
        raise BlockUnavailableError(
            f"Block {locator!r} names no Block subclass: {module_name} has no block "
            f"class called {class_name!r}. Rebuild the catalogue that gave this locator"
        )
    return found


def block_name(cls: type[Block]) -> str:
    """The registered name of a block class.

    A block that was never registered has no name to deploy or dispatch it under, so
    this says so rather than guessing one that nothing could look up.
    """
    for name, registered in _REGISTRY.items():
        if registered is cls:
            return name
    for name, locator in _LAZY.items():
        module_name, _, class_name = locator.partition(":")
        if cls.__module__ == module_name and cls.__qualname__ == class_name:
            return name
    raise BlockNotRegisteredError(
        f"{cls.__name__} is not registered, so it has no name that a playbook could "
        f"refer to it by. Add the `@register(...)` decorator to the class."
    )


def available_blocks() -> dict[str, str]:
    """Every known block name and where its class lives."""
    known = dict(_LAZY)
    known.update({name: f"{cls.__module__}:{cls.__qualname__}" for name, cls in _REGISTRY.items()})
    return known


def describe_block(cls: type[Block], name: str | None = None) -> BlockSpec:
    """Describe an imported block class, for use as a playbook step."""
    resolved = name or block_name(cls)
    return BlockSpec(BlockDescription.for_block(cls, resolved), cls)


def resolve_block(name: str, catalogue: Catalogue | None = None) -> BlockSpec:
    """The block registered under `name`, imported if possible.

    If the block cannot be imported here but `catalogue` describes it, the description
    is used instead. That is enough to build, check, draw, and deploy a playbook; only
    running the block itself needs the real class. This covers a block that is known
    here but whose import failed (`BlockUnavailableError`) as well as one nothing in
    this process has registered at all (`BlockNotRegisteredError`). An orchestrator
    that never imports any block library hits the latter for every block it resolves.
    """
    try:
        return describe_block(get_block(name), name)
    except (BlockUnavailableError, BlockNotRegisteredError):
        if catalogue is not None and name in catalogue.blocks:
            return BlockSpec(catalogue.blocks[name])
        raise


def catalogue() -> Catalogue:
    """Describe every block that can be imported in this environment.

    Blocks belonging to other environments are left out, since nothing here can read
    their settings. Make a catalogue in each environment and merge the results.
    """
    blocks: dict[str, BlockDescription] = {}
    environments: dict[str, EnvironmentSpec] = {}
    for name in sorted(available_blocks()):
        try:
            block = get_block(name)
        except BlockUnavailableError:
            continue
        blocks[name] = BlockDescription.for_block(block, name)
        spec = EnvironmentSpec.for_block(block)
        environments[spec.name] = spec
    return Catalogue(generated_in_env=current_env(), blocks=blocks, environments=environments)


def library_catalogue(library: str) -> Catalogue:
    """The committed `catalogue.json` of a block library, readable in any environment.

    Raises:
        BlockRegistrationError: If the library has no `catalogue.json`.
    """
    path = library_folder(library) / "catalogue.json"
    if not path.is_file():
        raise BlockRegistrationError(
            f"block library {library!r} has no catalogue.json. Write one with "
            f"`python -m playbook.blocks {library}` in each environment its blocks need"
        )
    return Catalogue.model_validate(json.loads(path.read_text(encoding="utf-8")))


def library_folder(library: str) -> Path:
    """The installed folder of a block library, found without importing the library.

    Finding it this way runs none of the library's code, so whoever reads its
    catalogue or playbooks need not trust the library or install what it imports.

    Raises:
        BlockRegistrationError: If `library` is not an installed package.
    """
    spec = _package_spec(library)
    if spec is None or spec.submodule_search_locations is None:
        raise BlockRegistrationError(
            f"block library {library!r} is not an installed package. Install it in "
            "this environment, or remove it from the libraries you name"
        )
    return Path(next(iter(spec.submodule_search_locations)))


def _package_spec(library: str) -> ModuleSpec | None:
    """The import spec of `library`, found one dotted part at a time.

    `importlib.util.find_spec` imports the parents of a dotted name, so each part below
    the first is looked up in its parent's folders instead, running no parent's code.
    """
    head, *rest = library.split(".")
    spec = util.find_spec(head)
    for part in rest:
        if spec is None or spec.submodule_search_locations is None:
            return None
        spec = PathFinder.find_spec(f"{spec.name}.{part}", list(spec.submodule_search_locations))
    return spec


def known_catalogue(libraries: "Iterable[str]") -> Catalogue:
    """The merged catalogues of `libraries`."""
    return merge_catalogues([library_catalogue(library) for library in libraries])


def merge_catalogues(parts: "list[Catalogue] | tuple[Catalogue, ...]") -> Catalogue:
    """Combine catalogues made in different environments into one.

    The same block may appear in more than one part, but only if it is described
    identically, because two different blocks under one name would leave a playbook
    unable to say which it meant.
    """
    blocks: dict[str, BlockDescription] = {}
    environments: dict[str, EnvironmentSpec] = {}
    for part in parts:
        for name, description in part.blocks.items():
            existing = blocks.get(name)
            if existing is not None and existing != description:
                raise BlockRegistrationError(
                    f"Block {name!r} is described differently in two catalogues: "
                    f"{existing.module} and {description.module}"
                )
            blocks[name] = description
        for name, spec in part.environments.items():
            existing_env = environments.get(name)
            if existing_env is not None and existing_env != spec:
                raise BlockRegistrationError(
                    f"Environment {name!r} is described differently in two "
                    f"catalogues: {existing_env!r} and {spec!r}"
                )
            environments[name] = spec
    return Catalogue(blocks=blocks, environments=environments)
