# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The playbooks that ship with block libraries, and how to find them.

A library playbook is a YAML document in the `playbooks` subpackage of a block library.
Playbooks are looked up by the name written inside the document, so what a user picks is
what the document says it is, not what a file happens to be called. The default of each
input is in the playbook itself.

Reading a playbook from here does not import the blocks it names, so an orchestrator
can list and offer them without a modelling environment.
"""

from collections.abc import Iterable
from importlib import resources, util
from importlib.resources.abc import Traversable

import yaml

from playbook.playbooks.syntax import PlaybookDoc
from playbook.playbooks.yaml_io import PlaybookLoadError, parse_doc


def library_playbooks(library: str) -> dict[str, PlaybookDoc]:
    """Return every playbook that ships in a block library, by the name in its document.

    A library without a `playbooks` subpackage ships none.

    Raises:
        PlaybookLoadError: If a document is not YAML or not a playbook, or two documents
            have the same name.
    """
    package = f"{library}.playbooks"
    if util.find_spec(package) is None:
        return {}
    found: dict[str, PlaybookDoc] = {}
    for entry in sorted(resources.files(package).iterdir(), key=lambda e: e.name):
        if not entry.name.endswith(".yaml"):
            continue
        doc = parse_doc(_read_yaml(entry, f"{library}: {entry.name}"), source=entry.name)
        if doc.name in found:
            raise PlaybookLoadError(f"two {library} playbooks both call themselves {doc.name!r}")
        found[doc.name] = doc
    return found


def known_playbooks(libraries: Iterable[str]) -> dict[str, PlaybookDoc]:
    """Return the playbooks of every block library in `libraries`.

    Raises:
        PlaybookLoadError: If two libraries ship a playbook of the same name, or
            `library_playbooks` refuses one of them.
    """
    found: dict[str, PlaybookDoc] = {}
    for library in libraries:
        playbooks = library_playbooks(library)
        clashes = sorted(found.keys() & playbooks.keys())
        if clashes:
            raise PlaybookLoadError(
                f"{library} ships playbooks that another block library ships too: {clashes}"
            )
        found |= playbooks
    return found


def _read_yaml(entry: Traversable, source: str) -> object:
    try:
        return yaml.safe_load(entry.read_text())
    except yaml.YAMLError as exc:
        raise PlaybookLoadError(f"{source} is not valid YAML: {exc}") from exc
