# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

import pytest
from pydantic import ValidationError

from manta.routes.v1.requests.playbook_request import ValidatePlaybookConfigRequest


def test_validate_playbook_config_request_defaults_to_no_inputs_and_no_settings() -> None:
    # When
    request = ValidatePlaybookConfigRequest()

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
        ValidatePlaybookConfigRequest(**body)
