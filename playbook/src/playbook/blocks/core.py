# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""What a block is: its data handle, its dimension bookkeeping, and its base class.

A block is one unit of work on a model. It reads a datarecord `Revision`, does
something with it, and returns the new `Revision` holding the result. Between
processes a revision travels as a `RevisionRef`, a pointer that needs no datarecord
installed to pass along. The environment a block needs, its settings, and the
dimensions it works on are all defined on the class, so that other tools can read them
without running the block.

Nothing in a block depends on what runs it. Running one is a plain method call, and
whatever schedules that call (e.g. a workflow engine, a container, or a test) lives
outside this package, such that it can be swapped without touching a block.
"""

from abc import ABC, abstractmethod
from dataclasses import replace
from typing import TYPE_CHECKING, ClassVar, cast
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StrictInt, StrictStr
from pydantic.dataclasses import dataclass

if TYPE_CHECKING:
    from datarecord import Revision

Label = StrictStr | StrictInt
"""A label of a dimension, as a selection names it: text or a whole number."""

Selection = dict[str, Label]
"""The member of each named dimension that a revision is narrowed to."""


class BlockDefinitionError(Exception):
    """Raised when a block class is written in a way that cannot work.

    These are mistakes in the block's own definition, caught as soon as the class is
    created rather than when someone tries to run it.
    """


class BlockRunError(Exception):
    """Raised by a block when a run fails for a reason its user can act on.

    Anything else a block raises is a fault in the block itself. Subclasses name the
    reason, so whoever started the run can report it without reading the message.
    """


class SolveError(BlockRunError):
    """Raised when a model a block built could not be solved to optimality."""


class DataRecordError(BlockRunError):
    """Raised when a block could not read a model from, or write one to, a revision."""


@dataclass(frozen=True)
class RevisionRef:
    """Where a block's data lives, as it travels between processes.

    It is only ever a pointer to a data record revision, never the data itself,
    because it is passed between processes and machines, which a loaded model could
    not survive. `store` and `id`, the fields a `datarecord` `Revision` serialises to,
    name a data record (either a local directory or an `s3://` address) and one
    revision in that data record.
    `selection` narrows the revision to one member of each named dimension, as the
    `select` of a step names it.
    """

    store: str
    id: UUID
    selection: Selection = Field(default_factory=dict)

    def __hash__(self) -> int:
        return hash((self.store, self.id, frozenset(self.selection.items())))

    def select(self, dim: str, member: Label) -> "RevisionRef":
        """This pointer narrowed to `member` of `dim`.

        Raises:
            ValueError: If `dim` is already narrowed to another member.
        """
        held = self.selection.get(dim, member)
        if held != member:
            raise ValueError(
                f"dimension {dim!r} is narrowed to {held!r}, so it cannot be narrowed to {member!r}"
            )
        return replace(self, selection={**self.selection, dim: member})

    def to_dict(self) -> dict:
        """Turn this pointer into plain data, for sending to another process."""
        selection = {"selection": dict(self.selection)} if self.selection else {}
        return {"store": self.store, "id": str(self.id), **selection}

    @classmethod
    def from_dict(cls, data: dict) -> "RevisionRef":
        """Rebuild a pointer from the plain data `to_dict` produced."""
        return cls(**data)

    @classmethod
    def from_revision(cls, revision: "Revision") -> "RevisionRef":
        """The pointer that carries `revision` to another process."""
        return cls(store=revision.store.uri, id=revision.id)


class BlockDims(BaseModel):
    """Dimensions a block requires on, adds to, and removes from the model data.

    `excludes` names the dimensions a block must not receive: a step running it selects
    one member of each, so the block gets the data without that dimension. A block that
    writes dimensions or properties is not `selectable`: what it writes cannot land at
    the selected members, so it runs on no selection.
    """

    model_config = ConfigDict(frozen=True)

    requires: frozenset[str] = frozenset()
    adds: frozenset[str] = frozenset()
    removes: frozenset[str] = frozenset()
    excludes: frozenset[str] = frozenset()
    selectable: bool = True

    def apply(self, dims: frozenset[str]) -> frozenset[str]:
        """The dimensions left after this block has run on `dims`."""
        return (dims - self.removes) | self.adds


class ConfigSchema(BaseModel):
    """Base class for a block's settings.

    Settings can always be given by field name, even where a field also has a
    friendlier display name for the user interface to show.

    In the block's JSON schema, a setting's title is generated from its field name
    (`marginal_cost` becomes "Marginal Cost"), unless its `Field` sets a `title`. A title
    may put an attribute name between backticks, which the user interface shows as code.
    The title is for display only: the setting is still written by its field name. The
    docstring under a setting is its description, which the user interface shows as
    help, so write one for every setting.

    A setting the block does not have is refused rather than ignored, so a misspelt
    name is reported instead of silently leaving the default in place. The block's
    JSON schema says the same (`additionalProperties: false`), so this is caught even
    where the block cannot be imported.
    """

    model_config = ConfigDict(
        populate_by_name=True,
        extra="forbid",
        use_attribute_docstrings=True,
    )


class Block[CONFIG_T: ConfigSchema](ABC):
    """Base class for every block.

    To write a block, subclass this, point `CONFIG` at your settings class, and put
    the work in `run`.

    Give your settings class as the type parameter too, e.g.
    `class MyBlock(Block[MyBlockConfig]): CONFIG = MyBlockConfig`, so that
    `self.config` is known to be `MyBlockConfig` throughout the subclass.
    """

    ENV: ClassVar[str]
    """The named environment this block needs in order to run."""

    MANIFEST: ClassVar[str | None] = None
    """Third-party blocks only: where to find the environment named by `ENV`.

    `None` means the environment is one the orchestrator already provides.
    """

    CONFIG: ClassVar[type[ConfigSchema]]
    """The settings class for this block."""

    DIMS: ClassVar[BlockDims] = BlockDims()
    """The dimensions this block requires, adds, removes, and must not receive."""

    def __init_subclass__(cls, **kwargs: object) -> None:
        """Check a new block class makes sense, as soon as it is written.

        Only classes that actually implement `run` are checked; a subclass that
        leaves `run` abstract is a shared base for other blocks, not a block itself.
        """
        super().__init_subclass__(**kwargs)

        if getattr(cls.run, "__isabstractmethod__", False):
            return

        if not hasattr(cls, "ENV"):
            raise BlockDefinitionError(
                f"No environment is defined in {cls.__name__}. Set "
                "`ENV` to the name of an environment."
            )
        if not hasattr(cls, "CONFIG"):
            raise BlockDefinitionError(
                f"No configuration is defined in {cls.__name__}. Set "
                "`CONFIG` to a `ConfigSchema` subclass."
            )

    def __init__(self, config: CONFIG_T | dict) -> None:
        self.config: CONFIG_T = cast(
            CONFIG_T,
            config if isinstance(config, self.CONFIG) else self.CONFIG.model_validate(config),
        )

    @abstractmethod
    def run(self, base: "Revision") -> "Revision":
        """Do this block's work on `base`, returning the revision holding the result.

        The result is committed through `base.store`, as a new revision in the input's
        own data record, so the caller never has to say where it should go. On a step
        that selects a member of a dimension, `base` lacks that dimension. What the
        block commits lands at that member.
        """
