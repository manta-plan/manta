# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Block settings that name a property or coordinate of the record a block runs on.

E.g., `Annotated[str, RecordProperty("bus")]` names a bus property (`zone`) and
`Annotated[str, RecordDimCoord("carrier")]` names a carrier (`H2`).
These are checked against a record when it is passed as validation context:
`context={"record": RecordContents(...)}`.
"""

from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from typing import TYPE_CHECKING, ClassVar, Literal

from annotated_types import GroupedMetadata
from jsonschema import Draft202012Validator
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, ValidationInfo
from pydantic.fields import FieldInfo

if TYPE_CHECKING:
    from datarecord import Revision

RECORD_MARKER = "x-record"
"""Marks a setting that names a property or coordinate of a record's dimension."""

SHOWN_OPTIONS = 10
"""Most allowed names an error message lists, since a dimension can have thousands."""

RecordRefKind = Literal["property", "coordinate", "creates"]
"""What a record reference names: an existing property, a coordinate, or a new property."""


class RecordContents(BaseModel):
    """Names in a record that settings can refer to, per dimension.

    Built by `record_contents` where a record can be read, so that a process that cannot
    read it can still check settings against it.
    """

    model_config = ConfigDict(frozen=True)

    coordinates: dict[str, frozenset[str]] = {}
    """Coordinates of each dimension, e.g. `{"carrier": {"AC", "H2"}}`.
    A dimension missing here has no coordinates, so any setting naming one is refused.
    """

    properties: dict[str, frozenset[str]] = {}
    """Property names of each dimension, e.g. `{"bus": {"zone", "x", "y"}}`.
    A dimension missing here has no properties, so any setting naming one is refused.
    """

    def options(self, kind: RecordRefKind, dim: str) -> frozenset[str]:
        """Get the names a setting of `kind` may take for dimension `dim`.

        Args:
            kind (RecordRefKind):
                what the setting names. `property` and `creates` both draw on property names.
            dim (str): dimension the setting refers to (e.g., `bus`).

        Returns:
            frozenset[str]: allowed names. Empty if the record does not describe `dim`.
        """
        names = self.coordinates if kind == "coordinate" else self.properties
        return names.get(dim, frozenset())

    def with_property(self, dim: str, name: str) -> "RecordContents":
        """Add a property to a copy of these contents.

        Used to pass a property created by one playbook step (see `CreatesProperty`)
        on to later steps.

        Args:
            dim (str): dimension that gains the property (e.g., `snapshot`).
            name (str): name of the new property (e.g., `seg_730`).

        Returns:
            RecordContents: copy including the new property.
        """
        properties = {**self.properties, dim: self.options("property", dim) | {name}}
        return self.model_copy(update={"properties": properties})

    def without_dim(self, dim: str) -> "RecordContents":
        """Remove a dimension's coordinates and properties from a copy of these contents.

        Used when a playbook step removes the dimension from the data.

        Args:
            dim (str): dimension to remove (e.g., `bus`).

        Returns:
            RecordContents: copy without `dim`.
        """
        coordinates = {d: c for d, c in self.coordinates.items() if d != dim}
        properties = {d: p for d, p in self.properties.items() if d != dim}
        return self.model_copy(update={"coordinates": coordinates, "properties": properties})


@dataclass(frozen=True)
class _RecordRef(GroupedMetadata):
    """Shared record check and schema marker of the record reference types."""

    dim: str
    KIND: ClassVar[RecordRefKind]

    def __iter__(self) -> Iterator[object]:
        """Yield the validator and schema marker for pydantic to apply to the setting."""
        yield AfterValidator(self._check)
        yield self._marker()

    def _marker(self) -> FieldInfo:
        """Get the JSON schema marker naming this reference's kind and dimension."""
        return Field(json_schema_extra={RECORD_MARKER: {"kind": self.KIND, "dim": self.dim}})

    def _check(self, value: str, info: ValidationInfo) -> str:
        """Check `value` against the record in the validation context, if there is one."""
        if not info.context or "record" not in info.context:
            return value
        options = info.context["record"].options(self.KIND, self.dim)
        if value not in options:
            raise ValueError(
                f"{value!r} is not a {self.KIND} of {self.dim!r} in the record; "
                f"choose from {_some(options)}"
            )
        return value


def _some(options: frozenset[str]) -> str:
    """List up to `SHOWN_OPTIONS` of `options`, and say how many more there are."""
    shown = sorted(options)[:SHOWN_OPTIONS]
    rest = len(options) - len(shown)
    return f"{shown}" + (f" and {rest} more" if rest else "")


class RecordProperty(_RecordRef):
    """Mark a setting as naming a property of dimension `dim` (e.g., `zone` of `bus`).

    Use as `Annotated[str, RecordProperty("bus")]`.
    Without a record in the validation context, any string is accepted.
    """

    KIND = "property"


class RecordDimCoord(_RecordRef):
    """Mark a setting as naming a coordinate of dimension `dim` (e.g., `H2` of `carrier`).

    Use as `Annotated[str, RecordDimCoord("carrier")]`; in a list, each item is checked.
    Without a record in the validation context, any string is accepted.
    """

    KIND = "coordinate"


class CreatesProperty(_RecordRef):
    """Mark a setting as naming a new property that the block adds to dimension `dim`.

    E.g., a time partition block's `name: seg_730` adds the snapshot property `seg_730`,
    which later playbook steps can then refer to with `RecordProperty("snapshot")`.
    The setting itself is not checked against the record, since the name is new.
    """

    KIND = "creates"

    def __iter__(self) -> Iterator[object]:
        """Yield only the schema marker, since a new name has nothing to be checked against."""
        yield self._marker()


def record_schema(schema: dict, contents: RecordContents) -> dict:
    """Replace record references in a block's settings schema with the values a record allows.

    Each `RecordProperty` / `RecordDimCoord` setting becomes `{"type": "string", "enum": [...]}`
    (on `items` for a list), so a form can offer the values without knowing about record markers.
    `CreatesProperty` settings stay free text.

    Args:
        schema (dict): block settings JSON schema, as described in a catalogue. Not modified.
        contents (RecordContents): names available to the playbook step that the schema belongs to.

    Returns:
        dict: copy of `schema` with no `x-record` markers.
    """
    return _with_options(schema, contents)


def _with_options(node: object, contents: RecordContents) -> object:
    """Replace the record reference markers in a JSON schema node and all nodes below it."""
    if isinstance(node, list):
        return [_with_options(item, contents) for item in node]
    if not isinstance(node, dict):
        return node
    if RECORD_MARKER not in node:
        return {key: _with_options(value, contents) for key, value in node.items()}
    marker = node[RECORD_MARKER]
    plain = {key: value for key, value in node.items() if key != RECORD_MARKER}
    if marker["kind"] == "creates":
        return plain
    options = sorted(contents.options(marker["kind"], marker["dim"]))
    return {**plain, "type": "string", "enum": options}


def referenced_dims(schema: object, kind: RecordRefKind) -> frozenset[str]:
    """Find the dimensions that record references of a given kind refer to.

    Used to limit record reads to what the settings need,
    since a dimension can have many thousands of coordinates.

    Args:
        schema (object): block settings JSON schema, or any part of one.
        kind (RecordRefKind): record reference kind to collect.

    Returns:
        frozenset[str]: dimension names. Empty if no setting of `kind` exists.
    """
    if isinstance(schema, list):
        return frozenset().union(*(referenced_dims(item, kind) for item in schema))
    if not isinstance(schema, dict):
        return frozenset()
    marker = schema.get(RECORD_MARKER)
    found = {marker["dim"]} if marker is not None and marker["kind"] == kind else set()
    return frozenset(found).union(*(referenced_dims(value, kind) for value in schema.values()))


def created_properties(schema: dict, values: object) -> Iterator[tuple[str, str]]:
    """Find the properties that a block adds to the record when run with the given settings.

    A `CreatesProperty` setting counts if `values` give it or it has a default.
    Of the branches of a union (`anyOf`), only the first that `values` fit is read.

    Args:
        schema (dict): block settings JSON schema, as described in a catalogue.
        values (object): block settings, as given in a playbook config.

    Yields:
        tuple[str, str]: dimension and name of each new property (e.g., `("snapshot", "seg_730")`).
    """
    definitions = schema.get("$defs", {})

    def fits(node: dict, value: object) -> bool:
        """Check whether `value` is valid against `node`."""
        return Draft202012Validator({**node, "$defs": definitions}).is_valid(value)

    def walk(node: dict, value: object) -> Iterator[tuple[str, str]]:
        """Walk `value` down `node`, following `$ref`, `anyOf`, object properties and list items."""
        if "$ref" in node:
            node = definitions[node["$ref"].rpartition("/")[2]]
        marker = node.get(RECORD_MARKER)
        if marker is not None and marker["kind"] == "creates" and isinstance(value, str):
            yield marker["dim"], value
        branch = next((b for b in node.get("anyOf", []) if fits(b, value)), None)
        if branch is not None:
            yield from walk(branch, value)
        if isinstance(value, dict):
            for key, child in node.get("properties", {}).items():
                if key in value:
                    yield from walk(child, value[key])
                elif "default" in child:
                    yield from walk(child, child["default"])
        if isinstance(value, list) and "items" in node:
            for item in value:
                yield from walk(node["items"], item)

    return walk(schema, values)


def record_contents(rev: "Revision", coordinate_dims: Iterable[str]) -> RecordContents:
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


def _coordinate_texts(rev: "Revision", dim: str) -> frozenset[str]:
    """Read the coordinates of `dim` as text, which a multi-part coordinate has no form for yet."""
    coords = [coord for (coord,) in rev.record.dimensions[dim].fetchall()]
    multi = next((coord for coord in coords if isinstance(coord, dict)), None)
    if multi is not None:
        raise TypeError(
            f"settings cannot name multi-part coordinates yet, but {dim!r} has coordinates "
            f"like {multi!r}"
        )
    return frozenset(str(coord) for coord in coords)
