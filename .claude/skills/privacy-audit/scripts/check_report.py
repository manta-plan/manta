# SPDX-FileCopyrightText: Manta contributors
#
# SPDX-License-Identifier: Apache-2.0

"""Checks the form of a privacy audit report, and exits with 1 on any failure.

Usage: python check_report.py REPORT.md --hoster "Open Energy Transition" --hoster OET --forbid=<project-id> [--forbid=<sheet-id> ...]
"""

import argparse
import re
import sys
from pathlib import Path

PINNED_LINK = re.compile(r"github\.com/manta-plan/manta/(?:blob|tree)/([^/)\s]+)")
# A sentence ends at . ! ? before a space and a capital, a backtick or a quote, unless the
# dot ends one of these abbreviations, which the reports use in legal citations and names.
SENTENCE_END = re.compile(r"(?<!\bArt)(?<!\be\.g)(?<!\bi\.e)(?<!\bNo)(?<!\bff)(?<!\bLtd)(?<!\bInc)(?<!\bU\.S)(?<!\bvs)[.!?]\s+(?=[A-Z`\"*])")


def cells(row: str) -> list[str]:
    """The cells of a Markdown table row, ignoring escaped pipes."""
    return re.split(r"(?<!\\)\|", row.strip().strip("|"))


def sentences(text: str) -> int:
    return len(SENTENCE_END.findall(text.strip())) + 1


def finding_row(row: dict[str, str]) -> list[str]:
    """Cell rules of a finding table: short Purpose, at most two Location links, a known Role."""
    errors = []
    if len(row.get("Location", "").split("](")) - 1 > 2:
        errors.append("Location has more than 2 links, move the rest into a table note")
    if len(row.get("Purpose", "").split()) > 8:
        errors.append("Purpose has more than 8 words")
    if "Role" in row and not re.match(r"\s*(Processor|Controller|Unclear)\b", row["Role"]):
        errors.append("Role must start with Processor, Controller or Unclear")
    return errors


def check(lines: list[str], hosters: list[str], forbidden: list[str]) -> list[str]:
    errors: list[str] = []
    in_suggestions = False
    header_cells: int | None = None
    columns: list[str] = []
    for n, line in enumerate(lines, 1):
        if "—" in line:
            errors.append(f"{n}: em dash")
        if "[^" in line:
            errors.append(f"{n}: Markdown footnote, use <sup>N…</sup> markers")
        for name in hosters:
            if re.search(rf"\b{re.escape(name)}\b", line) and not line.startswith("| Hosting operator"):
                errors.append(f"{n}: hoster name {name!r} outside the 'Hosting operator' row")
        errors += [f"{n}: deployment identifier {v[:4]}… in the report" for v in forbidden if v in line]
        for ref in PINNED_LINK.findall(line):
            if not re.fullmatch(r"[0-9a-f]{40}", ref):
                errors.append(f"{n}: code link pinned to {ref!r}, not a full commit SHA")
        if line.startswith("## "):
            in_suggestions = line.strip() == "## Suggestions"
        if line.startswith("|"):
            if header_cells is None:
                header_cells = len(cells(line))
                columns = [c.strip() for c in cells(line)]
            else:
                if len(cells(line)) != header_cells:
                    errors.append(f"{n}: {len(cells(line))} cells, header has {header_cells}")
                if re.match(r"\| F\d+ ", line):
                    errors += [f"{n}: {e}" for e in finding_row(dict(zip(columns, cells(line))))]
            if in_suggestions and re.match(r"\| S\d+ ", line):
                count = sentences(cells(line)[-1])
                if count != 2:
                    errors.append(f"{n}: suggestion has {count} sentences, needs 2")
        else:
            header_cells = None
        if line.startswith("<summary>") and lines[n : n + 1] != [""]:
            errors.append(f"{n}: no blank line after <summary>")
        if line.startswith("</details>") and lines[n - 2] != "":
            errors.append(f"{n}: no blank line before </details>")
    return errors


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("report", type=Path)
    parser.add_argument("--hoster", action="append", default=[], help="name that may appear only once")
    parser.add_argument("--forbid", action="append", required=True, help="deployment value that must not appear")
    args = parser.parse_args()
    errors = check(args.report.read_text(encoding="utf-8").splitlines(), args.hoster, args.forbid)
    print("\n".join(errors) or "report form ok")
    sys.exit(1 if errors else 0)


if __name__ == "__main__":
    main()
