# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import logging
import time
from collections.abc import Mapping
from dataclasses import dataclass, field

from datarecord import Revision, Schema
from duckdb import DuckDBPyConnection, DuckDBPyRelation
from playbook.blocks.core import Block, ConfigSchema
from playbook.blocks.run import NarrowedRevision

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class _Unchanged:
    """A layer with no rows: committed on a parent, it leaves the parent's data as it is."""

    schema: Schema
    con: DuckDBPyConnection
    dimensions: Mapping[str, DuckDBPyRelation] = field(default_factory=dict)
    properties: Mapping[str, DuckDBPyRelation] = field(default_factory=dict)
    attributes: Mapping[str, DuckDBPyRelation] = field(default_factory=dict)

    def flags(self, **categories: str) -> dict:
        return {}


class StampConfig(ConfigSchema):
    label: str = "stamped"
    """What the revision this block commits is labelled with."""
    wait_seconds: float = 0
    """How long to wait before committing, to keep a run active while a test looks at it."""


class Stamp(Block[StampConfig]):
    """Commits a labelled revision on top of its input, naming the dimensions it read."""

    ENV = "test"
    CONFIG = StampConfig

    def run(self, base: Revision | NarrowedRevision) -> Revision | NarrowedRevision:
        record = base.record
        sizes = {dim: rel.shape[0] for dim, rel in record.dimensions.items()}
        logger.info("Read %d dimensions: %s", len(sizes), sizes)
        time.sleep(self.config.wait_seconds)
        meta = {"label": self.config.label, "dims": sorted(sizes)}
        revision = base.store.commit(_Unchanged(record.schema, record.con), parent=base, meta=meta)
        logger.info("Committed %s", meta)
        return revision


class FailOnPurposeConfig(ConfigSchema):
    message: str = "failed on purpose"
    """The message the block fails with."""


class FailOnPurpose(Block[FailOnPurposeConfig]):
    """Fails with the message it is given, without reading or writing anything."""

    ENV = "test"
    CONFIG = FailOnPurposeConfig

    def run(self, base: Revision | NarrowedRevision) -> Revision:
        raise RuntimeError(self.config.message)
