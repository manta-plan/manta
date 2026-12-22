# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The playbooks that ship with block libraries, and how to find them.

A library playbook is a YAML document in the `playbooks` folder of a block library.
Playbooks are looked up by the stem of their filename, as a nested playbook step finds its
playbook by file. The `name` inside the document is only what people read. The default of
each input is in the playbook itself.

Reading a playbook from here does not import the blocks it names, so an orchestrator
can list and offer them without a modelling environment.
"""

from collections.abc import Iterable
from pathlib import Path

import yaml

from playbook.blocks.registry import library_folder
from playbook.playbooks.syntax import PlaybookDoc
from playbook.playbooks.yaml_io import PlaybookLoadError, parse_doc


def library_playbooks(library: str) -> dict[str, PlaybookDoc]:
    """Return every playbook that ships in a block library, by the stem of its filename.

    A library without a `playbooks` folder ships none. The documents are read as files,
    so the library's code does not run.

    Raises:
        BlockRegistrationError: If `library` is not an installed package.
        PlaybookLoadError: If a document is not YAML or not a playbook.
    """
    folder = library_folder(library) / "playbooks"
    found: dict[str, PlaybookDoc] = {}
    for entry in sorted(folder.glob("*.yaml")):
        doc = parse_doc(_read_yaml(entry, f"{library}: {entry.name}"), source=entry.name)
        found[entry.name.removesuffix(".yaml")] = doc
    return found


def known_playbooks(libraries: Iterable[str]) -> dict[str, PlaybookDoc]:
    """Return the playbooks of every block library in `libraries`.

    Raises:
        PlaybookLoadError: If two libraries ship a playbook of the same file stem, or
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


def _read_yaml(entry: Path, source: str) -> object:
    try:
        return yaml.safe_load(entry.read_text(encoding="utf-8"))
    except yaml.YAMLError as exc:
        raise PlaybookLoadError(f"{source} is not valid YAML: {exc}") from exc
