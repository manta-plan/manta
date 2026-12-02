# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""A datarecord revision as a block reads it, narrowed to the block's selection."""

from typing import Any

from datarecord import Revision
from datarecord.protocols import RecordLike
from playbook.blocks import Selection
from playbook.blocks.core import DataRecordError


def selected(rev: Revision, selection: Selection | None) -> RecordLike:
    """The record of `rev`, narrowed to the member of each dimension that `selection` names.

    Each narrowed dimension keeps its one label, so a network built from it keeps its
    investment period. Raises `DataRecordError` for a dimension or member the revision lacks.
    """
    record = rev.record
    if not selection:
        return record
    labels = {dim: [_label(record, dim, member)] for dim, member in selection.items()}
    return record.select(**labels)


def _label(record: RecordLike, dim: str, member: str) -> Any:
    """The label of `dim` in `record` that the text `member` writes, such as 2050 for '2050'."""
    if dim not in record.dimensions:
        raise DataRecordError(f"The revision has no dimension {dim!r} to select {member!r} of")
    labels = {str(label): label for (label,) in record.dimensions[dim].fetchall()}
    if member not in labels:
        raise DataRecordError(f"The revision has no {dim} {member!r}: {list(labels.values())}")
    return labels[member]
