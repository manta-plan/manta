# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from uuid import uuid4

import pytest
from pydantic import ValidationError

from manta.routes.v1.requests.playbook_request import ValidatePlaybookConfigRequest

_RECORD = {
    "project_uuid": uuid4(),
    "data_record": {"store_url": "s3://manta/project/store", "revision_uuid": uuid4()},
}


def test_validate_playbook_config_request_defaults_to_no_inputs_and_no_settings() -> None:
    # When
    request = ValidatePlaybookConfigRequest(**_RECORD)

    # Then
    assert request.inputs == {}
    assert request.settings == {}


@pytest.mark.parametrize(
    "body",
    [
        {"inputs": ["not", "a", "mapping"]},
        {"settings": ["not", "a", "mapping"]},
        {"settings": {"dispatch": "not-a-mapping"}},
        {"config": {"inputs": {"expansion_mode": "overnight"}}},
    ],
    ids=["invalid_inputs", "invalid_settings", "invalid_step_settings", "old_config_key"],
)
def test_validate_playbook_config_request_rejects_a_body_of_another_shape(body: dict) -> None:
    # When/Then
    with pytest.raises(ValidationError):
        ValidatePlaybookConfigRequest(**_RECORD, **body)


@pytest.mark.parametrize("missing", ["project_uuid", "data_record"])
def test_validate_playbook_config_request_needs_a_project_and_a_data_record(missing: str) -> None:
    # When/Then
    with pytest.raises(ValidationError, match=missing):
        ValidatePlaybookConfigRequest(**{k: v for k, v in _RECORD.items() if k != missing})
