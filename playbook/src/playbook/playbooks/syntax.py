# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The models of a playbook document: its inputs and its steps.

Each model refuses a key that it does not define. A step therefore has exactly one of
`block` and `playbook`: the key that is present sets the model of the step, and that
model refuses the other key. Each model accepts the field names `if_` and `with_` as
well as the keys `if` and `with`. Dump a model with `by_alias=True` to write the keys.
"""

import math
from typing import TYPE_CHECKING, Annotated, Any, Literal

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Discriminator,
    Field,
    StrictInt,
    StringConstraints,
    Tag,
    computed_field,
    model_validator,
)

from playbook.playbooks.expressions import check_expression, check_expressions_in

Identifier = Annotated[str, StringConstraints(pattern=r"^[A-Za-z_]\w*$")]
Expr = Annotated[str, AfterValidator(check_expression)]
With = Annotated[dict[str, Any], AfterValidator(check_expressions_in)]
Member = Annotated[str, AfterValidator(check_expressions_in)] | StrictInt
Number = int | float


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)


class _Typed(Strict):
    model_config = ConfigDict(strict=True)


class StringItem(_Typed):
    type: Literal["string"]


class NumberItem(_Typed):
    type: Literal["number"]


class BooleanItem(_Typed):
    type: Literal["boolean"]


class ChoiceItem(_Typed):
    type: Literal["choice"]
    options: list[str | Number] = Field(min_length=1)


class CoordinateItem(_Typed):
    """One member of the dimension `dim`, such as `2050` of `period`."""

    type: Literal["coordinate"]
    dim: Identifier


ItemSpec = Annotated[
    StringItem | NumberItem | BooleanItem | ChoiceItem | CoordinateItem,
    Field(discriminator="type"),
]


_ITEM_TYPES: dict[str, type | tuple[type, ...]] = {
    "string": str,
    "number": (int, float),
    "boolean": bool,
    "coordinate": (str, int),
}


def item_problem(item: ItemSpec, value: object) -> str | None:
    """Return why `value` does not fit `item`, or None when it fits."""
    if isinstance(item, ChoiceItem):
        listed = value in item.options and not isinstance(value, bool)
        return None if listed else f"{value!r} is not one of {item.options}"
    wrong_bool = isinstance(value, bool) and item.type in ("number", "coordinate")
    nan = isinstance(value, float) and math.isnan(value)
    if wrong_bool or nan or not isinstance(value, _ITEM_TYPES[item.type]):
        return f"{value!r} is not a {item.type}"
    return None


class _Input(_Typed):
    description: str | None = None
    required: bool = False

    if TYPE_CHECKING:
        default: object

    @model_validator(mode="after")
    def _required_has_no_default(self) -> "_Input":
        if self.required and self.default is not None:
            raise ValueError(
                f"the input is required and has `default` {self.default!r}. "
                f"Remove `default`, or set `required: false`."
            )
        return self


class StringInput(StringItem, _Input):
    default: str | None = None


class NumberInput(NumberItem, _Input):
    default: Number | None = None


class BooleanInput(BooleanItem, _Input):
    default: bool | None = None


class ChoiceInput(ChoiceItem, _Input):
    default: str | Number | None = None

    @model_validator(mode="after")
    def _default_is_an_option(self) -> "ChoiceInput":
        if self.default is not None and self.default not in self.options:
            raise ValueError(
                f"`default` is {self.default!r}, which is not one of `options` {self.options}. "
                f"Set `default` to one of them."
            )
        return self


class CoordinateInput(CoordinateItem, _Input):
    default: str | int | None = None


class ListInput(_Input):
    """Entries that each fit `items`, such as `[2030, 2050]` for `items: {type: number}`."""

    type: Literal["list"]
    items: ItemSpec
    default: list[Any] | None = None

    @model_validator(mode="after")
    def _default_fits_items(self) -> "ListInput":
        for index, entry in enumerate(self.default or []):
            problem = item_problem(self.items, entry)
            if problem is not None:
                raise ValueError(
                    f"`default` entry {index} does not fit `items`: {problem}. "
                    f"Change the entry, or `items`."
                )
        return self


ScalarInput = Annotated[
    StringInput | NumberInput | BooleanInput | ChoiceInput | CoordinateInput | ListInput,
    Field(discriminator="type"),
]


class DictInput(Strict):
    """Named entries, each an input of any type but `dict` with its own `required` and `default`."""

    model_config = ConfigDict(strict=True)

    type: Literal["dict"]
    description: str | None = None
    properties: dict[Identifier, ScalarInput] = Field(
        min_length=1, json_schema_extra={"additionalProperties": False}
    )

    @computed_field
    @property
    def required(self) -> bool:
        return any(spec.required for spec in self.properties.values())

    @computed_field
    @property
    def default(self) -> dict[str, object]:
        return {name: spec.default for name, spec in self.properties.items()}


InputSpec = Annotated[ScalarInput | DictInput, Field(discriminator="type")]


class _StepDoc(Strict):
    id: Identifier
    if_: Expr | None = Field(None, alias="if")
    select: dict[Identifier, Member] = Field(
        default_factory=dict, json_schema_extra={"additionalProperties": False}
    )


class BlockStepDoc(_StepDoc):
    block: str
    with_: With = Field(default_factory=dict, alias="with")


class PlaybookStepDoc(_StepDoc):
    playbook: "str | PlaybookDoc"
    with_: With = Field(default_factory=dict, alias="with")
    inputs: Literal["inherit"] | None = None


_STEP_KINDS = {"block": BlockStepDoc, "playbook": PlaybookStepDoc}


def _step_kind(value: object) -> str | None:
    if isinstance(value, dict):
        return next((kind for kind in _STEP_KINDS if kind in value), None)
    return next((kind for kind, cls in _STEP_KINDS.items() if isinstance(value, cls)), None)


StepDoc = Annotated[
    Annotated[BlockStepDoc, Tag("block")] | Annotated[PlaybookStepDoc, Tag("playbook")],
    Discriminator(
        _step_kind,
        custom_error_type="step_kind",
        custom_error_message="A step has neither `block` nor `playbook`. Add one of them.",
    ),
]


class InitialDataDoc(Strict):
    """What the data already looks like before the playbook starts.

    The author of the playbook states these dimensions. We aim to drop this key once
    the backend can read the data record itself. The dimensions check needs to know
    whether a dimension is populated, and the manifest of the record shows only that
    the dimension is recorded.
    """

    dims: list[str] = Field(default_factory=list)


class PlaybookDoc(Strict):
    """A whole playbook, as written down."""

    name: str
    initial_data: InitialDataDoc = Field(default_factory=InitialDataDoc)
    inputs: dict[Identifier, InputSpec] = Field(
        default_factory=dict, json_schema_extra={"additionalProperties": False}
    )
    steps: list[StepDoc] = Field(min_length=1)


PlaybookStepDoc.model_rebuild()
