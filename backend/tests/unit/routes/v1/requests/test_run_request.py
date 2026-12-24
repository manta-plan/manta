# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from uuid import UUID, uuid4

import pytest
from pydantic import ValidationError

from manta.routes.v1.requests.run_request import (
    MAX_RUN_NAME_LENGTH,
    CreateRunRequest,
    GetRunLogsRequest,
    UpdateRunRequest,
)

_PLAYBOOK = {"id": "capacity-expansion"}
_DATA_RECORD = {
    "store_url": "s3://bucket/store",
    "revision_uuid": UUID("3de02051-8918-45ab-a61b-980b3da170c4"),
}


def test_create_run_request_requires_a_project_uuid() -> None:
    # When/Then
    with pytest.raises(ValidationError):
        CreateRunRequest(playbook=_PLAYBOOK, data_record=_DATA_RECORD)


def test_create_run_request_rejects_an_invalid_project_uuid() -> None:
    # When/Then
    with pytest.raises(ValidationError):
        CreateRunRequest(project_uuid="not-a-uuid", playbook=_PLAYBOOK, data_record=_DATA_RECORD)


@pytest.mark.parametrize(
    "playbook",
    [
        None,
        {},
        {"id": "capacity-expansion", "inputs": "not-a-mapping"},
        {"id": "capacity-expansion", "settings": {"cluster": "not-a-mapping"}},
        {"id": "capacity-expansion", "config": {"inputs": {"expansion_mode": "overnight"}}},
        {"name": "capacity-expansion"},
    ],
    ids=[
        "no_playbook",
        "no_id",
        "invalid_inputs",
        "invalid_settings",
        "old_config_key",
        "old_name_key",
    ],
)
def test_create_run_request_requires_a_valid_playbook(playbook: dict | None) -> None:
    # When/Then
    with pytest.raises(ValidationError):
        CreateRunRequest(project_uuid=uuid4(), playbook=playbook, data_record=_DATA_RECORD)


@pytest.mark.parametrize(
    "data_record",
    [
        None,
        {"revision_uuid": _DATA_RECORD["revision_uuid"]},
        {"store_url": _DATA_RECORD["store_url"]},
        {**_DATA_RECORD, "revision_uuid": "not-a-uuid"},
    ],
    ids=["no_data_record", "no_store_url", "no_revision_uuid", "invalid_revision_uuid"],
)
def test_create_run_request_requires_a_valid_data_record(data_record: dict | None) -> None:
    # When/Then
    with pytest.raises(ValidationError):
        CreateRunRequest(project_uuid=uuid4(), playbook=_PLAYBOOK, data_record=data_record)


def test_create_run_request_accepts_the_required_fields() -> None:
    # Given
    project_uuid = uuid4()

    # When
    request = CreateRunRequest(
        project_uuid=project_uuid, playbook=_PLAYBOOK, data_record=_DATA_RECORD
    )

    # Then
    assert request.project_uuid == project_uuid
    assert request.playbook.id == "capacity-expansion"
    assert request.data_record.store_url == _DATA_RECORD["store_url"]
    assert request.data_record.revision_uuid == _DATA_RECORD["revision_uuid"]


def test_create_run_request_defaults_to_no_inputs_and_no_settings() -> None:
    # When
    request = CreateRunRequest(project_uuid=uuid4(), playbook=_PLAYBOOK, data_record=_DATA_RECORD)

    # Then
    assert request.playbook.inputs == {}
    assert request.playbook.settings == {}


def test_create_run_request_accepts_inputs_and_settings_by_step_path() -> None:
    # Given
    inputs = {"expansion_mode": "myopic"}
    settings = {"plan/expansion_myopic": {"optimize_config": {"mip_rel_gap": 0.01}}}

    # When
    request = CreateRunRequest(
        project_uuid=uuid4(),
        playbook={**_PLAYBOOK, "inputs": inputs, "settings": settings},
        data_record=_DATA_RECORD,
    )

    # Then
    assert request.playbook.inputs == inputs
    assert request.playbook.settings == settings


def test_create_run_request_takes_no_name() -> None:
    # When/Then
    assert "name" not in CreateRunRequest.model_fields, "a run is named by renaming it"


@pytest.mark.parametrize(
    ("sent", "stored"),
    [
        ("Windy winter", "Windy winter"),
        ("  Windy winter\t\n", "Windy winter"),
        ("x", "x"),
        ("x" * MAX_RUN_NAME_LENGTH, "x" * MAX_RUN_NAME_LENGTH),
        (f" {'x' * MAX_RUN_NAME_LENGTH} ", "x" * MAX_RUN_NAME_LENGTH),
    ],
    ids=["as_sent", "trimmed", "shortest", "longest", "longest_once_trimmed"],
)
def test_update_run_request_trims_the_name(sent: str, stored: str) -> None:
    # When
    request = UpdateRunRequest(name=sent)

    # Then
    assert request.name == stored, "a name loses the whitespace around it, and nothing else"


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"name": None},
        {"name": ""},
        {"name": "   "},
        {"name": "x" * (MAX_RUN_NAME_LENGTH + 1)},
        {"name": "Windy\x00winter"},
        {"name": 7},
    ],
    ids=["missing", "null", "empty", "blank", "too_long", "nul_character", "not_a_string"],
)
def test_update_run_request_refuses_a_name_it_cannot_store(body: dict) -> None:
    # When/Then
    with pytest.raises(ValidationError):
        UpdateRunRequest.model_validate(body)


def test_update_run_request_schema_requires_a_name_that_is_not_null() -> None:
    # When
    schema = UpdateRunRequest.model_json_schema()

    # Then
    assert schema["required"] == ["name"], "a rename without a name is refused, so it is required"
    assert schema["properties"]["name"]["type"] == "string", (
        "a null name is refused, so the schema does not offer one"
    )


def test_get_run_logs_request_defaults_to_the_playbooks_own_log_from_its_start() -> None:
    # When
    request = GetRunLogsRequest()

    # Then
    assert request.step is None
    assert request.offset == 0


def test_get_run_logs_request_rejects_a_negative_offset() -> None:
    # When/Then
    with pytest.raises(ValidationError):
        GetRunLogsRequest(offset=-1)
