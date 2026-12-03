# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

from pydantic import BaseModel


class ValidatePlaybookConfigRequest(BaseModel):
    config: dict | None = None
    """The config to check, exactly as it would be sent to POST /v1/runs: values filed
    by step id, plus an `inputs` section with the input values of the run. Omitted means the
    default of each input and the playbook's default_settings, which is what a run created
    without a config uses."""
