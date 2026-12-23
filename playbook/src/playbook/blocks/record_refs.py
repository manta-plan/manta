# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Block settings that name a property or coordinate of the record a block runs on.

E.g., `Annotated[str, RecordProperty("bus")]` names a bus property (`zone`) and
`Annotated[str, RecordDimCoord("carrier")]` names a carrier (`H2`).
These are checked against a record when it is passed as validation context:
`context={"record": RecordContents(...)}`.
"""

from collections.abc import Iterable, Iterator, Sequence, Set
from dataclasses import dataclass
from datetime import date
from typing import TYPE_CHECKING, ClassVar, Literal

from annotated_types import GroupedMetadata
from jsonschema import Draft202012Validator
from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StrictFloat,
    StrictInt,
    StrictStr,
    ValidationInfo,
)
from pydantic.fields import FieldInfo

if TYPE_CHECKING:
    from datarecord import Revision

RECORD_MARKER = "x-record"
"""Marks a setting that names a property or coordinate of a record's dimension."""

SHOWN_OPTIONS = 10
"""Most allowed names an error message lists, since a dimension can have thousands."""

RecordRefKind = Literal["property", "coordinate", "creates"]
"""What a record reference names: an existing property, a coordinate, or a new property."""


RecordLabel = StrictStr | StrictInt | StrictFloat
"""A label of a dimension of a record: a number, or text. A date is ISO 8601 text."""


class RecordContents(BaseModel):
    """Names in a record that settings can refer to, per dimension.

    Built by `record_contents` where a record can be read, so that a process that cannot
    read it can still check settings against it.
    """

    model_config = ConfigDict(frozen=True)

    dims: dict[str, str] = {}
    """Type of the coordinates of each dimension that the record has data for, as DuckDB
    names it, e.g. `{"period": "bigint", "snapshot": "struct"}`.
    """

    coordinates: dict[str, frozenset[RecordLabel]] = {}
    """Coordinates of each dimension, e.g. `{"carrier": {"AC", "H2"}, "period": {2030}}`.
    A dimension missing here has no coordinates, so any setting naming one is refused.
    """

    properties: dict[str, frozenset[str]] = {}
    """Property names of each dimension, e.g. `{"bus": {"zone", "x", "y"}}`.
    A dimension missing here has no properties, so any setting naming one is refused.
    """

    struct_fields: dict[str, dict[str, str]] = {}
    """Fields of each dimension that combines others, each with the dimension it draws on,
    e.g. `{"snapshot": {"period": "period", "timestep": "timestep"}}`.
    """

    def options(self, kind: RecordRefKind, dim: str) -> frozenset[RecordLabel]:
        """Get the names a setting of `kind` may take for dimension `dim`.

        Args:
            kind (RecordRefKind):
                what the setting names. `property` and `creates` both draw on property names.
            dim (str): dimension the setting refers to (e.g., `bus`).

        Returns:
            frozenset[RecordLabel]: allowed names. Empty if the record does not describe `dim`.
        """
        names = self.coordinates if kind == "coordinate" else self.properties
        return names.get(dim, frozenset())

    def multi_dimension_problem(self, dim: str) -> str | None:
        """Return why nothing can name a coordinate of `dim`, if it combines other dimensions.

        A coordinate of `snapshot` is a period and a timestep, so a setting, an input or a
        `select` names a coordinate of `period` or `timestep` instead. The properties of
        `snapshot` can be named and created like those of any other dimension.

        Args:
            dim (str): dimension that is referred to (e.g., `snapshot`).

        Returns:
            str | None: the problem and the dimensions to use instead. None if there is none.
        """
        if dim not in self.struct_fields:
            return None
        single = sorted(self.dims.keys() & self.struct_fields[dim].values())
        return (
            f"The labels of {dim!r} cannot be named, because {dim!r} combines other dimensions. "
            f"Name a label of one of {some_of(single)}"
        )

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

    def without_dims(self, dims: Set[str]) -> "RecordContents":
        """Remove dimensions, and everything that belongs to them, from a copy of these contents.

        Used when a playbook step selects on the dimensions or removes them from the data.

        Args:
            dims (Set[str]): dimensions to remove (e.g., `{"bus"}`).

        Returns:
            RecordContents: copy without `dims`.
        """
        return RecordContents(
            dims={d: dtype for d, dtype in self.dims.items() if d not in dims},
            coordinates={d: c for d, c in self.coordinates.items() if d not in dims},
            properties={d: p for d, p in self.properties.items() if d not in dims},
            struct_fields={d: f for d, f in self.struct_fields.items() if d not in dims},
        )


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

    def _check(self, value: RecordLabel, info: ValidationInfo) -> RecordLabel:
        """Check `value` against the record in the validation context, if there is one."""
        if not info.context or "record" not in info.context:
            return value
        options = info.context["record"].options(self.KIND, self.dim)
        if value not in options:
            raise ValueError(
                f"{value!r} is not a {self.KIND} of {self.dim!r} in the record; "
                f"choose from {some_of(sorted(options))}"
            )
        return value


def some_of(options: Sequence[object]) -> str:
    """List up to `SHOWN_OPTIONS` of `options`, and say how many more there are."""
    shown = options[:SHOWN_OPTIONS]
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
    `dim` cannot combine other dimensions, as `snapshot` does: name one of those instead
    (e.g., `period`).
    """

    KIND = "coordinate"


class CreatesProperty(_RecordRef):
    """Mark a setting as naming a new property that the block adds to dimension `dim`.

    E.g., a time partition block's `name: seg_730` adds the snapshot property `seg_730`,
    which later playbook steps can then refer to with `RecordProperty("snapshot")`.
    `record_schema` refuses the name of `dim` itself, of a dimension that `dim` combines
    (e.g., `timestep` for `snapshot`), and of a property that `dim` already has. The name of
    any other dimension is accepted, since `bus` can have a property `carrier`.
    """

    KIND = "creates"

    def __iter__(self) -> Iterator[object]:
        """Yield only the schema marker, since `record_schema` has the check of a new name."""
        yield self._marker()


def record_schema(schema: dict, contents: RecordContents) -> dict:
    """Replace record references in a block's settings schema with the values a record allows.

    Each `RecordProperty` / `RecordDimCoord` setting gains an `enum` of the allowed values (on
    `items` for a list), so a form can offer them without knowing about record markers.
    A setting that refers to a dimension that `contents` does not have refuses any value.
    A `CreatesProperty` setting stays free text, but refuses the names that its dimension
    already uses.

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
        return {**plain, "allOf": [*plain.get("allOf", []), *_taken_names(marker["dim"], contents)]}
    options = contents.options(marker["kind"], marker["dim"])
    problem = _nothing_to_name(marker["kind"], marker["dim"], contents)
    if not options and problem is not None:
        return {**plain, "allOf": [{"description": problem, "not": {}}]}
    return {**plain, "enum": sorted(options)}


def _nothing_to_name(kind: RecordRefKind, dim: str, contents: RecordContents) -> str | None:
    """Return why `contents` can have nothing of `kind` for `dim`, if there is a reason."""
    if dim not in contents.dims:
        return (
            f"This step receives no {dim!r} dimension, for example because it runs on a "
            f"selection of {dim!r}. Remove the value of this setting"
        )
    return contents.multi_dimension_problem(dim) if kind == "coordinate" else None


def _taken_names(dim: str, contents: RecordContents) -> list[dict]:
    """Return a rule for each kind of name that a new property of `dim` cannot have.

    The `description` of a rule is the message for a name that breaks it (see
    `playbook.blocks.settings_rules`).
    """
    own = sorted({dim, *contents.struct_fields.get(dim, {})})
    properties = sorted(contents.options("property", dim))
    taken = [
        (f"{dim!r} already uses the names {some_of(own)} itself", own),
        (f"{dim!r} already has properties with the names {some_of(properties)}", properties),
    ]
    return [
        {
            "description": f"{reason}. Give the new property another name",
            "not": {"enum": names},
        }
        for reason, names in taken
        if names
    ]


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
    Of any other dimension, one row is read, to find out whether the record has data for it.
    A dimension that `rev` does not have, or that combines other dimensions (e.g.,
    `snapshot`), gets no coordinates.

    Args:
        rev (Revision): revision to read.
        coordinate_dims (Iterable[str]):
            dimensions whose coordinates to read (e.g., `carrier`).
            Use `playbook.playbooks.coordinate_dims` to find those a playbook needs.

    Returns:
        RecordContents: dimensions with data, property names of every dimension, and
            coordinates of `coordinate_dims`, each with the type it has in the record. A date
            is ISO 8601 text.
    """
    schema = rev.record.schema
    readable = (schema.dimensions.keys() - set(schema.multi_dimensions)) & set(coordinate_dims)
    return RecordContents(
        dims={
            dim: schema.duck_type(spec).id
            for dim, spec in schema.dimensions.items()
            if rev.record.dimensions[dim].limit(1).fetchall()
        },
        coordinates={dim: _coordinates(rev, dim) for dim in readable},
        properties={dim: frozenset(names) for dim, names in schema.properties.items()},
        struct_fields={dim: schema.over(dim) for dim in schema.multi_dimensions},
    )


def _coordinates(rev: "Revision", dim: str) -> frozenset[RecordLabel]:
    """Read the coordinates of `dim`, each date as ISO 8601 text."""
    rows = rev.record.dimensions[dim].fetchall()
    return frozenset(coord.isoformat() if isinstance(coord, date) else coord for (coord,) in rows)
