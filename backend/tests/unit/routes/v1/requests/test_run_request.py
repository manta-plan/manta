# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from uuid import UUID, uuid4

import pytest
from pydantic import ValidationError

from manta.routes.v1.requests.run_request import (
    CreateRunRequest,
    GetRunLogsRequest,
    RenameRunRequest,
)

_PLAYBOOK = {"name": "capacity-expansion"}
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
        {"name": "capacity-expansion", "inputs": "not-a-mapping"},
        {"name": "capacity-expansion", "settings": {"cluster": "not-a-mapping"}},
        {"name": "capacity-expansion", "config": {"inputs": {"expansion_mode": "overnight"}}},
    ],
    ids=["no_playbook", "no_name", "invalid_inputs", "invalid_settings", "old_config_key"],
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
    assert request.playbook.name == "capacity-expansion"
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


def test_create_run_request_defaults_to_no_name() -> None:
    # When
    request = CreateRunRequest(project_uuid=uuid4(), playbook=_PLAYBOOK, data_record=_DATA_RECORD)

    # Then
    assert request.name is None, "a run created without a name shows under its playbook's name"


def test_create_run_request_strips_the_blanks_around_a_name() -> None:
    # When
    request = CreateRunRequest(
        project_uuid=uuid4(), playbook=_PLAYBOOK, data_record=_DATA_RECORD, name="  Base case  "
    )

    # Then
    assert request.name == "Base case"


@pytest.mark.parametrize(
    "name", ["", "   ", "a" * 129, "a\x00b"], ids=["empty", "blank", "too_long", "nul"]
)
def test_create_run_request_rejects_a_name_out_of_bounds(name) -> None:
    # When/Then
    with pytest.raises(ValidationError):
        CreateRunRequest(
            project_uuid=uuid4(), playbook=_PLAYBOOK, data_record=_DATA_RECORD, name=name
        )


def test_create_run_request_quotes_a_blank_name_and_what_to_write() -> None:
    # When/Then
    with pytest.raises(ValidationError) as refusal:
        CreateRunRequest(
            project_uuid=uuid4(), playbook=_PLAYBOOK, data_record=_DATA_RECORD, name="   "
        )

    assert "name '   ' is blank" in str(refusal.value)
    assert "non-blank name of 1-128 characters" in str(refusal.value)


def test_rename_run_request_requires_a_name() -> None:
    # When/Then
    with pytest.raises(ValidationError):
        RenameRunRequest()


@pytest.mark.parametrize(
    "name", ["", "   ", None, "a" * 129, "a\x00b"], ids=["empty", "blank", "null", "too_long", "nul"]
)
def test_rename_run_request_rejects_a_name_out_of_bounds(name) -> None:
    # When/Then
    with pytest.raises(ValidationError):
        RenameRunRequest(name=name)


@pytest.mark.parametrize(
    "name", ["Base case", "  Base case  ", "a" * 128], ids=["plain", "padded", "max_length"]
)
def test_rename_run_request_strips_the_blanks_around_a_name(name) -> None:
    # When
    request = RenameRunRequest(name=name)

    # Then
    assert request.name == name.strip()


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
