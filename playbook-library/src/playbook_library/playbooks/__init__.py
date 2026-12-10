# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""The playbooks that ship with this library; see `playbook.playbooks.library`."""

from playbook.playbooks import PlaybookDoc
from playbook.playbooks import library_playbooks as _library_playbooks


def library_playbooks() -> dict[str, PlaybookDoc]:
    """Return every playbook that ships in this library, by the name in its document."""
    return _library_playbooks("playbook_library")
