# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from typing import Annotated, Literal

import pytest
from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    ValidationError,
    field_validator,
    model_validator,
)

from playbook.blocks import BlockDefinitionError, ConfigSchema
from playbook.blocks.settings_rules import SettingsValidator
from playbook.blocks.tests.fakes import FakeBlock

NEEDS_RESOLUTION = "`method: resample` needs `resolution`."


class _Sampling(ConfigSchema):
    model_config = ConfigDict(
        json_schema_extra={
            "x-less-than": {"overlap": "horizon"},
            "x-at-most": {"n_samples": "candidates"},
            "allOf": [
                {
                    "description": NEEDS_RESOLUTION,
                    "if": {"properties": {"method": {"const": "resample"}}},
                    "then": {"properties": {"resolution": {"not": {"type": "null"}}}},
                }
            ],
        }
    )

    horizon: int = 336
    overlap: int = 168
    n_samples: float = 3
    candidates: float | None = 30
    method: Literal["resample", "segment"] = "segment"
    resolution: str | None = None


class _Config(ConfigSchema):
    sampling: _Sampling | None = None


def _python_problems(settings: dict) -> list[tuple[tuple, str]]:
    try:
        _Config.model_validate(settings)
    except ValidationError as error:
        return [(problem["loc"], problem["msg"]) for problem in error.errors()]
    return []


def _schema_problems(settings: dict) -> list[tuple[tuple, str]]:
    errors = SettingsValidator(_Config.model_json_schema()["$defs"]["_Sampling"]).iter_errors(
        settings["sampling"]
    )
    return [(("sampling", *error.absolute_path), error.message) for error in errors]


OVERLAP = ("sampling", "overlap")
SAMPLES = ("sampling", "n_samples")


@pytest.mark.parametrize(
    ("sampling", "problems"),
    [
        ({}, []),
        ({"horizon": 24, "overlap": 12}, []),
        (
            {"horizon": 24, "overlap": 24},
            [(OVERLAP, "`overlap` must be smaller than `horizon`, but they are 24 and 24.")],
        ),
        (
            {"horizon": 100},
            [(OVERLAP, "`overlap` must be smaller than `horizon`, but they are 168 and 100.")],
        ),
        ({"n_samples": 30}, []),
        (
            {"n_samples": 31},
            [(SAMPLES, "`n_samples` must be at most `candidates`, but they are 31 and 30.")],
        ),
        ({"n_samples": 31, "candidates": None}, []),
        ({"method": "resample"}, [(("sampling", "resolution"), NEEDS_RESOLUTION)]),
        ({"method": "resample", "resolution": "3h"}, []),
    ],
)
def test_a_rule_gives_the_same_problems_in_python_and_in_the_schema(sampling, problems):
    settings = {"sampling": sampling}
    assert _schema_problems(settings) == problems
    assert [(loc, msg.replace(".0", "")) for loc, msg in _python_problems(settings)] == problems


def _refuse(value: object) -> object:
    raise ValueError(value)


def _model_validator() -> None:
    class _Ruled(ConfigSchema):
        @model_validator(mode="after")
        def refuses(self):
            return _refuse(self)


def _field_validator() -> None:
    class _Ruled(ConfigSchema):
        a: int = 1

        @field_validator("a")
        @classmethod
        def refuses(cls, a: int) -> int:
            return _refuse(a)


def _annotated_field() -> None:
    class _Ruled(ConfigSchema):
        refuses: Annotated[int, AfterValidator(_refuse)] = 1


def _annotated_item() -> None:
    class _Ruled(ConfigSchema):
        refuses: dict[str, list[Annotated[int, AfterValidator(_refuse)]]] = {}


@pytest.mark.parametrize(
    "define", [_model_validator, _field_validator, _annotated_field, _annotated_item]
)
def test_settings_with_a_rule_written_in_python_cannot_be_defined(define):
    with pytest.raises(BlockDefinitionError, match="_Ruled checks settings in Python, in refuses"):
        define()


def test_settings_with_rules_that_a_function_writes_cannot_be_defined():
    with pytest.raises(BlockDefinitionError, match="is a function"):

        class _Function(ConfigSchema):
            model_config = ConfigDict(json_schema_extra=lambda schema: None)


class _Plain(BaseModel):
    a: int = 1


@pytest.mark.parametrize("group", [_Plain, _Plain | None, dict[str, list[_Plain]]])
def test_a_group_of_settings_has_to_be_a_config_schema(group):
    with pytest.raises(BlockDefinitionError, match="_Group.plain uses _Plain, which is not a"):

        class _Group(ConfigSchema):
            plain: group


def test_the_settings_of_a_block_have_to_be_a_config_schema():
    with pytest.raises(BlockDefinitionError, match="Set it to a `ConfigSchema` subclass"):

        class _Block(FakeBlock):
            CONFIG = _Plain
