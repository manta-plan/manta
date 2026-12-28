# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The models of a playbook document: its inputs and its steps.

Each model refuses a key that it does not define. A step therefore has exactly one of
`block` and `playbook`: the key that is present sets the model of the step, and that
model refuses the other key. Each model accepts the field names `if_` and `with_` as
well as the keys `if` and `with`. Dump a model with `by_alias=True` to write the keys.
"""

from functools import cache
from graphlib import CycleError, TopologicalSorter
from typing import TYPE_CHECKING, Annotated, Any, Literal

from annotated_types import Interval
from pydantic import (
    AfterValidator,
    AllowInfNan,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Discriminator,
    Field,
    FiniteFloat,
    StrictBool,
    StrictInt,
    StrictStr,
    StringConstraints,
    Tag,
    TypeAdapter,
    ValidationError,
    computed_field,
    model_validator,
)
from pydantic_core import ErrorDetails, PydanticCustomError

from playbook.playbooks.expressions import (
    check_expression,
    check_expressions_in,
    input_names,
    parse,
    refs,
)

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

    def value_type(self) -> object:
        return StrictStr


class NumberItem(_Typed):
    """A number from `minimum` to `maximum`, both inclusive, when they are given."""

    type: Literal["number"]
    minimum: int | FiniteFloat | None = None
    maximum: int | FiniteFloat | None = None

    @model_validator(mode="after")
    def _minimum_within_maximum(self) -> "NumberItem":
        if self.minimum is not None and self.maximum is not None and self.minimum > self.maximum:
            raise ValueError(
                f"`minimum` {self.minimum!r} is greater than `maximum` {self.maximum!r}. "
                f"Swap them, or change one of them."
            )
        return self

    def value_type(self) -> object:
        bounds = Interval(ge=self.minimum, le=self.maximum)
        return Annotated[float, bounds, AllowInfNan(False)]


class IntegerItem(NumberItem):
    """A whole number from `minimum` to `maximum`, both inclusive, when they are given."""

    type: Literal["integer"]
    minimum: int | None = None
    maximum: int | None = None

    def value_type(self) -> object:
        return Annotated[StrictInt, Interval(ge=self.minimum, le=self.maximum)]


class BooleanItem(_Typed):
    type: Literal["boolean"]

    def value_type(self) -> object:
        return StrictBool


def _refuse_bool(value: object) -> object:
    """Refuse `True` and `False`, which a `Literal` takes as the options `1` and `0`."""
    if isinstance(value, bool):
        raise PydanticCustomError("literal_error", "a boolean is not an option")
    return value


class ChoiceItem(_Typed):
    type: Literal["choice"]
    options: list[str | Number] = Field(min_length=1)

    def value_type(self) -> object:
        return Annotated[Literal[tuple(self.options)], BeforeValidator(_refuse_bool)]


class CoordinateItem(_Typed):
    """One member of the dimension `dim`, such as `2050` of `period`."""

    type: Literal["coordinate"]
    dim: Identifier

    def value_type(self) -> object:
        return StrictStr | StrictInt


ItemSpec = Annotated[
    StringItem | NumberItem | IntegerItem | BooleanItem | ChoiceItem | CoordinateItem,
    Field(discriminator="type"),
]


@cache
def _adapter(value_type: object) -> TypeAdapter[Any]:
    return TypeAdapter(value_type, config=ConfigDict(strict=True))


def _message(item: "ItemSpec | ListInput", error: ErrorDetails) -> str:
    value = error["input"]
    match item, error["type"]:
        case ChoiceItem(), "literal_error":
            return f"{value!r} is not one of {item.options}"
        case NumberItem(), "greater_than_equal":
            return f"{value!r} is less than the minimum {item.minimum!r}"
        case NumberItem(), "less_than_equal":
            return f"{value!r} is greater than the maximum {item.maximum!r}"
    article = "an" if item.type[0] in "aeiou" else "a"
    return f"{value!r} is not {article} {item.type}"


def _problem(spec: "ItemSpec | _Input", error: ErrorDetails) -> tuple[tuple[str, ...], str]:
    entry = tuple(str(part) for part in error["loc"] if isinstance(part, int))
    item = spec.items if isinstance(spec, ListInput) and entry else spec
    return entry, _message(item, error)


def value_problems(spec: "ItemSpec | _Input", value: object) -> list[tuple[tuple[str, ...], str]]:
    """Return why `value` does not fit `spec`, each problem with the index of its list entry.

    The index is empty for a problem with the value as a whole.
    """
    try:
        _adapter(spec.value_type()).validate_python(value)
    except ValidationError as error:
        return list(dict.fromkeys(_problem(spec, detail) for detail in error.errors()))
    return []


class _Input(_Typed):
    description: str | None = None
    required: bool = False
    if_: Expr | None = Field(None, alias="if")
    """Whether the run reads the input, from the values of other inputs."""

    if TYPE_CHECKING:
        default: object

        def value_type(self) -> object: ...

    @model_validator(mode="after")
    def _required_has_no_default(self) -> "_Input":
        if self.required and self.default is not None:
            raise ValueError(
                f"the input is required and has `default` {self.default!r}. "
                f"Remove `default`, or set `required: false`."
            )
        return self

    @model_validator(mode="after")
    def _default_fits(self) -> "_Input":
        if self.default is None:
            return self
        problems = value_problems(self, self.default)
        if problems:
            [(entry, problem), *_] = problems
            where = "".join(f" entry {index}" for index in entry)
            raise ValueError(
                f"`default`{where} does not fit the input: {problem}. "
                f"Change `default`, or the keys it must fit."
            )
        return self


class StringInput(StringItem, _Input):
    default: str | None = None


class NumberInput(NumberItem, _Input):
    default: Number | None = None


class IntegerInput(IntegerItem, _Input):
    default: int | None = None


class BooleanInput(BooleanItem, _Input):
    default: bool | None = None


class ChoiceInput(ChoiceItem, _Input):
    default: str | Number | None = None


class CoordinateInput(CoordinateItem, _Input):
    default: str | int | None = None


class ListInput(_Input):
    """Entries that each fit `items`, such as `[2030, 2050]` for `items: {type: number}`."""

    type: Literal["list"]
    items: ItemSpec
    default: list[Any] | None = None

    def value_type(self) -> object:
        return list[self.items.value_type()]


ScalarInput = Annotated[
    StringInput
    | NumberInput
    | IntegerInput
    | BooleanInput
    | ChoiceInput
    | CoordinateInput
    | ListInput,
    Field(discriminator="type"),
]


class DictInput(Strict):
    """Named entries, each an input of any type but `dict` with its own `required` and `default`."""

    model_config = ConfigDict(strict=True)

    type: Literal["dict"]
    description: str | None = None
    if_: Expr | None = Field(None, alias="if")
    properties: dict[Identifier, ScalarInput] = Field(
        min_length=1, json_schema_extra={"additionalProperties": False}
    )

    @model_validator(mode="after")
    def _entries_have_no_if(self) -> "DictInput":
        conditional = ", ".join(repr(name) for name, spec in self.properties.items() if spec.if_)
        if conditional:
            raise ValueError(
                f"the entries {conditional} have an `if`, which an entry cannot have. "
                f"Put the `if` on the `dict` input."
            )
        return self

    @computed_field
    @property
    def required(self) -> bool:
        return any(spec.required for spec in self.properties.values())

    @computed_field
    @property
    def default(self) -> dict[str, object]:
        return {name: spec.default for name, spec in self.properties.items()}


InputSpec = Annotated[ScalarInput | DictInput, Field(discriminator="type")]


def if_reads(spec: "_Input | DictInput") -> frozenset[str]:
    """Return the names of the inputs that the `if` of `spec` reads."""
    if spec.if_ is None:
        return frozenset()
    return input_names([parse(spec.if_)])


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

    The author of the playbook states these dimensions. A check that does not read the
    data record starts from them, such as the check at the start of `Playbook.run`. A
    check that gets the contents of the record starts from the dimensions that the record
    has data for instead. We aim to drop this key once every check reads the record.
    """

    dims: list[str] = Field(default_factory=list)


class PlaybookDoc(Strict):
    """A whole playbook, as written down."""

    name: str = Field(
        min_length=1,
        description="The name of the playbook that people read, such as `Capacity expansion`.",
    )
    description: str = Field(
        default="", description="One sentence on what the playbook does, shown beside its name."
    )
    initial_data: InitialDataDoc = Field(default_factory=InitialDataDoc)
    inputs: dict[Identifier, InputSpec] = Field(
        default_factory=dict, json_schema_extra={"additionalProperties": False}
    )
    steps: list[StepDoc] = Field(min_length=1)

    @model_validator(mode="after")
    def _input_ifs_read_other_inputs(self) -> "PlaybookDoc":
        for name, spec in self.inputs.items():
            read = refs(parse(spec.if_)) if spec.if_ else set()
            unknown = ", ".join(
                sorted(str(ref) for ref in read if not ref.path or ref.path[0] not in self.inputs)
            )
            if unknown:
                raise ValueError(
                    f"the `if` of input {name!r} reads {unknown}, which is not an input of the "
                    f"playbook. Read only the inputs that the playbook declares."
                )
        graph = {name: if_reads(spec) for name, spec in self.inputs.items()}
        try:
            TopologicalSorter(graph).prepare()
        except CycleError as exc:
            names = sorted(set(exc.args[1]))
            cycle = ", ".join(repr(name) for name in names)
            if len(names) == 1:
                raise ValueError(
                    f"the `if` of input {cycle} reads input {cycle} itself, so it cannot be "
                    f"decided. Read only other inputs in it, or remove it."
                ) from exc
            raise ValueError(
                f"the `if` of the inputs {cycle} read each other in a cycle, so none of them "
                f"can be decided first. Remove the `if` of one of them."
            ) from exc
        return self


PlaybookStepDoc.model_rebuild()
