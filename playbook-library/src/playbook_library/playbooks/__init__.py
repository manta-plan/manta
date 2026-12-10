# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The playbooks that ship with this library, and how to find them.

A library playbook is a YAML document in this directory. Playbooks are looked up by the
stem of their filename, as a nested playbook step finds its playbook by file. The `name`
inside the document is only what people read. The default of each input is in the
playbook itself.

Reading a playbook from here does not import the blocks it names, so anything driving
Manta can list and offer them without a modelling environment.
"""

from importlib import resources

import yaml
from playbook.playbooks import PlaybookDoc, parse_doc


def library_playbooks() -> dict[str, PlaybookDoc]:
    """Return every playbook that ships in this library, by the stem of its filename.

    Raises:
        PlaybookLoadError: If a document is not a playbook.
    """
    found: dict[str, PlaybookDoc] = {}
    for entry in sorted(resources.files(__package__).iterdir(), key=lambda e: e.name):
        if not entry.name.endswith(".yaml"):
            continue
        doc = parse_doc(yaml.safe_load(entry.read_text()), source=entry.name)
        found[entry.name.removesuffix(".yaml")] = doc
    return found
