# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The changeset of a commit: an ordered list of operations, each one `WorkingRecord` call.

Only `set` exists yet. `add`, `remove` and table payloads join `Operation` as
further members discriminated by `op`.
"""

from __future__ import annotations

import math
from datetime import datetime
from typing import Annotated, Any, Literal

from datarecord import AttributeSpec, Dimension, Schema, WorkingRecord
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictFloat,
    StrictInt,
    StrictStr,
    model_validator,
)

_SAFE_INT = 2**53 - 1

Label = StrictStr | StrictInt | StrictBool | StrictFloat
Labels = Label | Annotated[list[Label], Field(min_length=1)]
Scalar = StrictBool | StrictInt | StrictFloat | StrictStr | None


class SetOperation(BaseModel, frozen=True):
    model_config = ConfigDict(extra="forbid")

    op: Literal["set"]
    name: str
    at: dict[str, Labels] = {}
    where: dict[str, Labels] = {}
    value: Scalar = None
    values: Annotated[list[Scalar], Field(min_length=1)] | None = None

    @model_validator(mode="after")
    def _one_value(self) -> SetOperation:
        if ("value" in self.model_fields_set) == (self.values is not None):
            raise ValueError("a `set` takes exactly one of `value` and `values`")
        return self


Operation = SetOperation


class Changeset(BaseModel, frozen=True):
    model_config = ConfigDict(extra="forbid")

    format: Literal[1]
    operations: Annotated[list[Operation], Field(min_length=1)]


def refusal(
    code: str, exception: str, message: str, index: int | None = None, op: str | None = None
) -> dict[str, Any]:
    """The `detail` of the session's 422 answer to a changeset, commit or diff it refuses."""
    return {"code": code, "index": index, "op": op, "exception": exception, "message": message}


class RefusedError(Exception):
    """A changeset, commit or diff the session refuses, with the body of its 422 answer."""

    def __init__(
        self, code: str, error: Exception, index: int | None = None, op: str | None = None
    ) -> None:
        message = error.args[0] if isinstance(error, KeyError) and error.args else str(error)
        super().__init__(message)
        self.detail = refusal(code, type(error).__name__, message, index, op)


def _dtype(schema: Schema, dim: str) -> str:
    return schema.dimensions[dim].dtype or "str"


def _target(schema: Schema, name: str) -> tuple[str, dict[str, str], bool]:
    """The dtype `name` holds, its fields to the dimension each draws on, and whether it is
    a property, the one kind of target a null clears."""
    match schema.resolve(name):
        case AttributeSpec() as spec:
            return spec.dtype, schema.fields_of(name), False
        case subject, Dimension() as dim:
            return dim.dtype or "str", schema.fields(subject), False
        case subject, spec:
            return spec.dtype or _dtype(schema, spec.one_of), schema.fields(subject), True


def _typed(dtype: str, value: Any, what: str) -> Any:
    """`value` as datarecord stores it in a column of `dtype`, refusing what it would coerce."""
    match dtype, value:
        case "bool", bool():
            return value
        case _, bool():
            pass
        case _, int() if abs(value) > _SAFE_INT:
            raise ValueError(
                f"{what} is an integer beyond ±{_SAFE_INT}, the range a JSON number keeps "
                "exactly; send an integer within it, or, for a float column, a float literal "
                "such as 1.0e16"
            )
        case "float", "inf" | "-inf":
            return float(value)
        case "float", int() | float() if not math.isnan(value):
            return float(value)
        case "int", int():
            return value
        case "str", str():
            return value
        case "datetime", str():
            parsed = datetime.fromisoformat(value)
            if parsed.tzinfo is not None:
                raise ValueError(f"{what} is a datetime without an offset, and {value!r} has one")
            return parsed
    raise ValueError(f"{what} is a {dtype}, and {value!r} is none")


def _value(dtype: str, is_property: bool, value: Scalar, call: str) -> Any:
    if value is None and not is_property:
        raise ValueError(f"{call} takes no null value; only a property is cleared by null")
    return None if value is None else _typed(dtype, value, f"the value of {call}")


def _label(schema: Schema, dim: str | None, labels: Labels, what: str) -> Any:
    """`labels` parsed if `dim` is a datetime dimension; datarecord checks all others."""
    if dim is None or _dtype(schema, dim) != "datetime":
        return labels
    if isinstance(labels, list):
        return [_typed("datetime", label, what) for label in labels]
    return _typed("datetime", labels, what)


def _prepare(schema: Schema, operation: SetOperation) -> tuple[Any, dict[str, Any]]:
    """The value and labels of the `WorkingRecord.set` call that `operation` becomes, checked
    where datarecord would stage a silent surprise instead of refusing."""
    name, at, where = operation.name, operation.at, operation.where
    call = f"`set({name!r}, ...)`"
    dtype, fields, is_property = _target(schema, name)
    clashing = sorted(where.keys() & fields.keys())
    if clashing:
        raise ValueError(
            f"{call} selects by {clashing} in `where`, which are dimensions or fields of it; "
            f"give them in `at`"
        )
    labels = {
        key: _label(schema, fields.get(key), given, f"the label at {key!r} of {call}")
        for key, given in at.items()
    }
    if operation.values is None:
        value = _value(dtype, is_property, operation.value, call)
    else:
        value = [_value(dtype, is_property, v, call) for v in operation.values]
    return value, {**labels, **where}


def stage(wr: WorkingRecord, operations: list[Operation]) -> None:
    """Apply `operations` to `wr` in order, refusing the first that fails with its index."""
    for index, operation in enumerate(operations):
        try:
            value, labels = _prepare(wr.schema, operation)
            wr.set(operation.name, value, **labels)
        except (KeyError, ValueError, TypeError) as e:
            raise RefusedError("operation_refused", e, index, operation.op) from e
