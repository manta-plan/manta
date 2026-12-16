# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The playbooks that ship with this library, and how to find them.

A library playbook is a YAML document in this directory, optionally with a document of
default settings of the same filename under `configs/`. The default settings are by
step id, in the shape that `apply_settings` takes. Playbooks are looked up by the stem
of their filename, as a nested playbook step finds its playbook by file. The `name`
inside the document is only what people read. The default of each input is in the
playbook itself.

Reading a playbook from here does not import the blocks it names, so anything driving
Manta can list and offer them without a modelling environment.
"""

from dataclasses import dataclass
from importlib import resources
from importlib.resources.abc import Traversable

import yaml
from playbook.playbooks import PlaybookDoc, PlaybookLoadError, parse_doc


@dataclass(frozen=True)
class LibraryPlaybook:
    """One playbook from the library: its document, and its default settings by step id."""

    doc: PlaybookDoc
    default_settings: dict[str, object]


def library_playbooks() -> dict[str, LibraryPlaybook]:
    """Return every playbook that ships in this library, by the stem of its filename.

    Raises:
        PlaybookLoadError: If a document is not a playbook, or a document of default
            settings is not a mapping.
    """
    found: dict[str, LibraryPlaybook] = {}
    root = resources.files(__package__)
    for entry in sorted(root.iterdir(), key=lambda e: e.name):
        if not entry.name.endswith(".yaml"):
            continue
        doc = parse_doc(yaml.safe_load(entry.read_text()), source=entry.name)
        found[entry.name.removesuffix(".yaml")] = LibraryPlaybook(
            doc=doc, default_settings=_default_settings(root, entry)
        )
    return found


def _default_settings(root: Traversable, entry: Traversable) -> dict[str, object]:
    settings = root / "configs" / entry.name
    if not settings.is_file():
        return {}
    loaded = yaml.safe_load(settings.read_text())
    if not isinstance(loaded, dict):
        raise PlaybookLoadError(
            f"configs/{entry.name}: the default settings are a mapping of step id to "
            f"settings, not {loaded!r}. Write them as a mapping"
        )
    return loaded
