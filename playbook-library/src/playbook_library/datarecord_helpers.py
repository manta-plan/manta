# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""What block settings can name in a datarecord revision."""

from collections.abc import Iterable

from datarecord import Revision
from playbook.blocks import RecordContents


def record_contents(rev: Revision, coordinate_dims: Iterable[str]) -> RecordContents:
    """Read the names in `rev` that block settings can refer to.

    Property names come from the record schema alone (i.e., the revision manifest).
    Coordinates are read from the record data, so only those of `coordinate_dims` are read.

    Args:
        rev (Revision): revision to read.
        coordinate_dims (Iterable[str]):
            dimensions whose coordinates to read (e.g., `carrier`).
            Use `playbook.blocks.record_refs.referenced_dims` to find those a block needs.

    Returns:
        RecordContents: property names of every dimension and coordinates of `coordinate_dims`,
            each coordinate written with `str` (e.g., the period `2030` as `"2030"`).

    Raises:
        TypeError: If a dimension of `coordinate_dims` has multi-part coordinates
            (e.g., `snapshot` with investment periods), since a setting cannot name them yet.
    """
    base = rev.record
    return RecordContents(
        coordinates={dim: _coordinate_texts(rev, dim) for dim in coordinate_dims},
        properties={dim: frozenset(names) for dim, names in base.schema.properties.items()},
    )


def _coordinate_texts(rev: Revision, dim: str) -> frozenset[str]:
    """Read the coordinates of `dim` as text, which a multi-part coordinate has no form for yet."""
    coords = [coord for (coord,) in rev.record.dimensions[dim].fetchall()]
    multi = next((coord for coord in coords if isinstance(coord, dict)), None)
    if multi is not None:
        raise TypeError(
            f"settings cannot name multi-part coordinates yet, but {dim!r} has coordinates "
            f"like {multi!r}"
        )
    return frozenset(str(coord) for coord in coords)
