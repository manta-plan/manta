#!/usr/bin/env python3

# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Fail if a package's declared readme is missing.

The CI workflows skip a PR that changes only README.md files, so this check is what catches a readme
that was deleted or renamed while its pyproject.toml, and the Dockerfiles that copy it, still need it.
"""

import subprocess
import sys
import tomllib
from pathlib import Path


def _pyprojects() -> list[Path]:
    """Return every tracked pyproject.toml."""
    out = subprocess.run(
        ["git", "ls-files", "pyproject.toml", "*/pyproject.toml"],
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    return [Path(line) for line in out.splitlines()]


def _declared_readme(pyproject: Path) -> Path | None:
    """Return the readme file a pyproject.toml declares, or None if it declares none."""
    readme = tomllib.loads(pyproject.read_text()).get("project", {}).get("readme")
    if isinstance(readme, dict):
        readme = readme.get("file")
    return pyproject.parent / readme if isinstance(readme, str) else None


def main() -> int:
    missing = [
        (pyproject, readme)
        for pyproject in _pyprojects()
        if (readme := _declared_readme(pyproject)) is not None and not readme.is_file()
    ]
    for pyproject, readme in missing:
        print(f"{pyproject} declares readme {readme}, which does not exist; restore it or change the declaration.")
    return 1 if missing else 0


if __name__ == "__main__":
    sys.exit(main())
