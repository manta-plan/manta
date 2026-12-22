# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Check that a rule between settings is the same in a block's code and in its JSON schema.

The backend checks settings only against the JSON schema in the catalogue. If a rule is
missing from the schema, or differs from the rule in the code, a problem is not reported
while a user edits.
"""

import pytest

pytest.importorskip("pypsa", reason="checking with the blocks' own models means importing them")

from jsonschema import Draft202012Validator
from playbook.blocks import ConfigSchema
from pydantic import ValidationError

from playbook_library.pypsa_configs import Aggregation
from playbook_library.time_partition import TimePartitionConfig


def is_valid(model: type[ConfigSchema], values: dict) -> bool:
    """Return whether `values` fit the JSON schema of `model`."""
    return Draft202012Validator(model.model_json_schema()).is_valid(values)


@pytest.mark.parametrize(
    ("model", "values"),
    [
        (TimePartitionConfig, {"name": "agg", "n_hours": 3, "segments": 2}),
        (TimePartitionConfig, {"name": "agg", "n_hours": None, "segments": None}),
        (TimePartitionConfig, {"name": "period", "n_hours": 3}),
        (Aggregation, {"ungrouped": "drop"}),
        (Aggregation, {"ungrouped": "drop", "entity": None}),
    ],
)
def test_the_json_schema_of_a_block_refuses_what_its_code_refuses(
    model: type[ConfigSchema], values: dict
):
    with pytest.raises(ValidationError):
        model.model_validate(values)
    assert not is_valid(model, values)


@pytest.mark.parametrize(
    ("model", "values"),
    [
        (TimePartitionConfig, {"name": "agg", "n_hours": None, "segments": 2}),
        (TimePartitionConfig, {"name": "agg", "n_hours": 3}),
        (Aggregation, {"ungrouped": "drop", "entity": "carrier"}),
        (Aggregation, {"ungrouped": "keep"}),
    ],
)
def test_the_json_schema_of_a_block_accepts_what_its_code_accepts(
    model: type[ConfigSchema], values: dict
):
    model.model_validate(values)
    assert is_valid(model, values)
