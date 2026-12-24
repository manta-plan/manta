# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Rules between the settings of a block, written once in the JSON schema of its settings.

The rules of a settings model are in its `json_schema_extra`. `ConfigSchema` checks them where
the block can be imported, and `SettingsValidator` checks them from the catalogue where it
cannot. Both run the code in this module, so the two checks agree.

A rule is one of:

- `x-less-than: {"overlap_hours": "horizon_hours"}`: the first setting is smaller than the second.
- `x-at-most: {"n_samples": "candidates"}`: the first setting is no larger than the second.
- an entry of `allOf` with a `description`, for any other rule that can be written in JSON schema.
  The description is the message a user reads when the rule is broken.

A rule applies to the settings of its own model only, not those of a nested model. A setting that
is left out counts as its default. A comparison is skipped while either setting is not a number.
"""

import operator
from collections.abc import Callable, Iterator, Mapping

from jsonschema import Draft202012Validator
from jsonschema.exceptions import ValidationError as SchemaError
from jsonschema.protocols import Validator
from jsonschema.validators import extend

LESS_THAN = "x-less-than"
AT_MOST = "x-at-most"


def _with_defaults(schema: Mapping, settings: dict) -> dict:
    """Return `settings` with the default of each setting of `schema` that is left out."""
    properties = schema.get("properties", {})
    defaults = {name: spec["default"] for name, spec in properties.items() if "default" in spec}
    return defaults | settings


def _properties(
    validator: Validator, properties: Mapping[str, dict], instance: object, schema: Mapping
) -> Iterator[SchemaError]:
    """Yield the errors from `properties`, where a setting that is left out is its default.

    A default can break a rule that depends on the data record, such as a name that is taken."""
    if validator.is_type(instance, "object"):
        check = Draft202012Validator.VALIDATORS["properties"]
        yield from check(validator, properties, _with_defaults(schema, instance), schema)


def _comparison(holds: Callable[[float, float], bool], wording: str) -> Callable:
    """Return the check of a keyword that compares pairs of settings with `holds`."""

    def check(
        validator: Validator, pairs: Mapping[str, str], instance: object, schema: Mapping
    ) -> Iterator[SchemaError]:
        if not validator.is_type(instance, "object"):
            return
        settings = _with_defaults(schema, instance)
        for name, limit in pairs.items():
            value, bound = settings.get(name), settings.get(limit)
            numbers = validator.is_type(value, "number") and validator.is_type(bound, "number")
            if numbers and not holds(value, bound):
                yield SchemaError(
                    f"`{name}` must be {wording} `{limit}`, but they are {value} and {bound}.",
                    path=[name],
                )

    return check


def _described_all_of(
    validator: Validator, all_of: list[dict], instance: object, schema: Mapping
) -> Iterator[SchemaError]:
    """Yield the errors from `allOf`, but only one for each rule that has a `description`.

    The description is then the message of that error."""
    settings = (
        _with_defaults(schema, instance) if validator.is_type(instance, "object") else instance
    )
    for index, rule in enumerate(all_of):
        errors = validator.descend(settings, rule, schema_path=index)
        if "description" not in rule:
            yield from errors
            continue
        error = next(errors, None)
        if error is not None:
            error.message = rule["description"]
            error.validator = "allOf"
            error.schema = schema
            error.context = []
            yield error


SettingsValidator = extend(
    Draft202012Validator,
    {
        "properties": _properties,
        "allOf": _described_all_of,
        LESS_THAN: _comparison(operator.lt, "smaller than"),
        AT_MOST: _comparison(operator.le, "at most"),
    },
)
"""Checks settings against the JSON schema of a block, with the rules between its settings."""
