# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Blocks: single units of work on a model, and everything needed to describe them."""

from playbook.blocks.core import (
    Block,
    BlockDefinitionError,
    BlockDims,
    BlockRunError,
    ConfigSchema,
    DataRecordError,
    RevisionRef,
    Selection,
    SolveError,
)
from playbook.blocks.environments import EnvironmentConflictError, EnvironmentSpec, current_env
from playbook.blocks.record_refs import (
    CreatesProperty,
    RecordContents,
    RecordDimCoord,
    RecordProperty,
    record_schema,
)
from playbook.blocks.registry import (
    BlockDescription,
    BlockNotRegisteredError,
    BlockRegistrationError,
    BlockSpec,
    BlockUnavailableError,
    Catalogue,
    available_blocks,
    catalogue,
    describe_block,
    get_block,
    import_block,
    known_catalogue,
    library_catalogue,
    load_block_sources,
    merge_catalogues,
    register,
    register_lazy,
    resolve_block,
)

__all__ = [
    "BlockDefinitionError",
    "BlockDescription",
    "BlockDims",
    "BlockNotRegisteredError",
    "BlockRegistrationError",
    "BlockRunError",
    "BlockSpec",
    "BlockUnavailableError",
    "Catalogue",
    "ConfigSchema",
    "CreatesProperty",
    "DataRecordError",
    "EnvironmentConflictError",
    "EnvironmentSpec",
    "Block",
    "RecordContents",
    "RecordDimCoord",
    "RecordProperty",
    "RevisionRef",
    "Selection",
    "SolveError",
    "available_blocks",
    "catalogue",
    "current_env",
    "describe_block",
    "get_block",
    "import_block",
    "known_catalogue",
    "library_catalogue",
    "load_block_sources",
    "merge_catalogues",
    "record_schema",
    "register",
    "register_lazy",
    "resolve_block",
]
