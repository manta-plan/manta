# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Write `playbook.schema.json`, the JSON schema of a playbook document, for editors.

uv run python -m playbook.playbooks.schema
"""

import json
from pathlib import Path

from playbook.playbooks.syntax import PlaybookDoc

SCHEMA_PATH = Path(__file__).with_name("playbook.schema.json")


def schema_text() -> str:
    """Return the JSON schema of a playbook document, as text equal to the committed file."""
    return json.dumps(PlaybookDoc.model_json_schema(), indent=2) + "\n"


def main() -> None:
    SCHEMA_PATH.write_text(schema_text())


if __name__ == "__main__":
    main()
