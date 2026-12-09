# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Run `capacity-expansion-plus-dispatch` on the full-resolution Croatian-Slovenian public model.

    pixi run -e full python -m playbook_library.examples [directory]

With its input defaults, the playbook splits each investment period into 730 segments,
then decides what to build for, and dispatches, the 2050 investment period. The script
downloads the `HRV-SVN-full-res` datarecord store into the directory, or into a new
temporary directory, because each block writes its result as a new revision into the
store it reads and the bucket is read-only. The tests download the public stores with
the same functions, which need the `public-data` extra.
"""

import json
import sys
import tempfile
from pathlib import Path
from uuid import UUID

from playbook.blocks.core import RevisionRef
from playbook.playbooks import apply_settings, playbook_from_doc

from playbook_library.playbooks import library_playbooks
from playbook_library.public_data import download_public_store

EXAMPLE_STORE = "HRV-SVN-full-res"
EXAMPLE_PLAYBOOK = "capacity-expansion-plus-dispatch"


def inputs_ref(store_dir: Path) -> RevisionRef:
    """Point at the `base` revision that `store.json` of a public store references."""
    references = json.loads((store_dir / "store.json").read_text())["references"]
    return RevisionRef(store=str(store_dir), id=UUID(references["base"]["revision"]))


def main(argv: list[str]) -> int:
    root = Path(argv[0]) if argv else Path(tempfile.mkdtemp(prefix="playbook-example-"))
    ref = inputs_ref(download_public_store(EXAMPLE_STORE, root / EXAMPLE_STORE))

    example = library_playbooks()[EXAMPLE_PLAYBOOK]
    playbook = apply_settings(playbook_from_doc(example.doc), example.default_settings)
    print(f"Running {EXAMPLE_PLAYBOOK!r} on revision {ref.id} of {ref.store}")
    result = playbook.run(ref, {})
    print(f"Done. Final result: revision {result.id} of {result.store}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
