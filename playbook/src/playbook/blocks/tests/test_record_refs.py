# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Settings that name part of a record: checked against one, and offered from one."""

import json
import re
from typing import Annotated

import pytest
from jsonschema.exceptions import best_match
from pydantic import ValidationError

from playbook.blocks import RecordContents, record_schema
from playbook.blocks.core import ConfigSchema
from playbook.blocks.record_refs import (
    RECORD_MARKER,
    CreatesProperty,
    RecordDimCoord,
    RecordProperty,
    created_properties,
    referenced_dims,
)
from playbook.blocks.settings_rules import SettingsValidator
from playbook.blocks.tests.fakes import CreatesBusPropertyConfig, ReadsRecordConfig

RECORD = RecordContents(
    coordinates={"carrier": frozenset({"H2", "AC"})},
    properties={"bus": frozenset({"zone", "country"})},
)
SNAPSHOT = RecordContents(
    dims={"snapshot": "struct", "timestep": "timestamp", "carrier": "varchar"},
    properties={"snapshot": frozenset({"agg_3h"})},
    struct_fields={"snapshot": {"timestep": "timestep"}},
)


@pytest.mark.parametrize(
    ("values", "valid"),
    [
        ({"by": "zone"}, True),
        ({"carriers": ["H2", "AC"]}, True),
        ({"by": "carrier"}, False),
        ({"carriers": ["H2", "gas"]}, False),
    ],
)
def test_a_setting_naming_part_of_the_record_is_checked_against_it(values, valid):
    if valid:
        ReadsRecordConfig.model_validate(values, context={"record": RECORD})
    else:
        with pytest.raises(ValidationError, match="choose from"):
            ReadsRecordConfig.model_validate(values, context={"record": RECORD})


def test_a_refusal_lists_only_some_of_many_options():
    record = RecordContents(coordinates={"carrier": frozenset(f"c{i:03}" for i in range(500))})
    with pytest.raises(ValidationError, match=r"'c009'\] and 490 more"):
        ReadsRecordConfig.model_validate({"carriers": ["gas"]}, context={"record": record})


def test_without_a_record_any_name_is_accepted():
    ReadsRecordConfig.model_validate({"by": "anything", "carriers": ["anything"]})


@pytest.mark.parametrize(
    ("field", "where", "options"),
    [("by", ("anyOf", 0), ["country", "zone"]), ("carriers", ("items",), ["AC", "H2"])],
)
def test_the_record_schema_offers_the_record_values_as_a_plain_enum(field, where, options):
    node = record_schema(ReadsRecordConfig.model_json_schema(), RECORD)["properties"][field]
    for key in where:
        node = node[key]
    assert node == {"type": "string", "enum": options}


@pytest.mark.parametrize("config", [ReadsRecordConfig, CreatesBusPropertyConfig])
def test_the_record_schema_leaves_no_marker_for_a_form_to_interpret(config):
    assert RECORD_MARKER in json.dumps(config.model_json_schema())
    assert RECORD_MARKER not in json.dumps(record_schema(config.model_json_schema(), RECORD))


def test_a_whole_number_label_is_offered_and_checked_as_a_whole_number():
    class PeriodConfig(ConfigSchema):
        period: Annotated[int, RecordDimCoord("period")]

    record = RecordContents(coordinates={"period": frozenset({2050, 2030})})
    schema = record_schema(PeriodConfig.model_json_schema(), record)
    assert schema["properties"]["period"]["type"] == "integer"
    assert schema["properties"]["period"]["enum"] == [2030, 2050]
    PeriodConfig.model_validate({"period": 2030}, context={"record": record})


@pytest.mark.parametrize(
    ("name", "message"),
    [
        ("seg_730", None),
        ("carrier", None),
        ("snapshot", r"already uses the names \['snapshot', 'timestep'\] itself"),
        ("timestep", r"already uses the names \['snapshot', 'timestep'\] itself"),
        ("agg_3h", r"already has properties with the names \['agg_3h'\]"),
    ],
)
def test_a_new_property_cannot_take_the_name_of_its_dimension_or_property(name, message):
    class PartitionConfig(ConfigSchema):
        name: Annotated[str, CreatesProperty("snapshot")]

    schema = record_schema(PartitionConfig.model_json_schema(), SNAPSHOT)
    errors = [error.message for error in SettingsValidator(schema).iter_errors({"name": name})]
    assert len(errors) == (message is not None)
    assert all(re.search(message, error) for error in errors)


@pytest.mark.parametrize(
    ("reference", "message"),
    [
        (RecordDimCoord("snapshot"), r"Name a label of one of \['timestep'\]"),
        (RecordProperty("snapshot"), None),
    ],
)
def test_a_setting_can_name_a_property_of_a_multi_dimension_but_no_label(reference, message):
    class SnapshotConfig(ConfigSchema):
        name: Annotated[str, reference]

    schema = record_schema(SnapshotConfig.model_json_schema(), SNAPSHOT)
    errors = [error.message for error in SettingsValidator(schema).iter_errors({"name": "agg_3h"})]
    assert len(errors) == (message is not None)
    assert all(re.search(message, error) for error in errors)


@pytest.mark.parametrize("reference", [RecordDimCoord("period"), RecordProperty("period")])
def test_a_setting_cannot_name_part_of_a_dimension_the_step_does_not_receive(reference):
    class PeriodsConfig(ConfigSchema):
        periods: list[Annotated[str, reference]] = []
        period: Annotated[str, reference] | None = None

    schema = record_schema(PeriodsConfig.model_json_schema(), SNAPSHOT)
    errors = SettingsValidator(schema).iter_errors({"periods": ["2030"], "period": "2030"})
    messages = [best_match([error]).message for error in errors]
    assert len(messages) == 2
    assert all("receives no 'period' dimension" in message for message in messages)
    assert SettingsValidator(schema).is_valid({})


def test_a_removed_dimension_leaves_no_names_behind():
    assert SNAPSHOT.without_dims({"snapshot"}) == RecordContents(
        dims={"timestep": "timestamp", "carrier": "varchar"}
    )


CREATES_BUS = {RECORD_MARKER: {"kind": "creates", "dim": "bus"}}
CREATE_OR_REUSE = {
    "anyOf": [
        {
            "properties": {"mode": {"const": "create"}, "name": CREATES_BUS},
            "required": ["mode", "name"],
        },
        {
            "properties": {"mode": {"const": "reuse"}, "name": {"type": "string"}},
            "required": ["mode", "name"],
        },
    ]
}


@pytest.mark.parametrize(
    ("schema", "values", "created"),
    [
        (CreatesBusPropertyConfig.model_json_schema(), {"name": "region"}, [("bus", "region")]),
        ({"properties": {"name": {**CREATES_BUS, "default": "region"}}}, {}, [("bus", "region")]),
        (CREATE_OR_REUSE, {"mode": "create", "name": "region"}, [("bus", "region")]),
        (CREATE_OR_REUSE, {"mode": "reuse", "name": "region"}, []),
    ],
    ids=["given", "default", "matching-branch", "other-branch"],
)
def test_a_created_property_is_read_from_the_settings(schema, values, created):
    assert list(created_properties(schema, values)) == created


@pytest.mark.parametrize(("kind", "dims"), [("coordinate", {"carrier"}), ("property", {"bus"})])
def test_the_dims_a_schema_refers_to_are_found_by_kind(kind, dims):
    assert referenced_dims(ReadsRecordConfig.model_json_schema(), kind) == dims
