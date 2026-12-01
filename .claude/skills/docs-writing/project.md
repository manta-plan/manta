<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Docs rules for Manta

This file contains Manta's own docs rules.
[SKILL.md](SKILL.md) contains the shared rules, and where the two differ, this file wins.

## Nav sections

- Home (`docs/index.md`) states what Manta is, from the preamble of `README.md`.
- Installation (`docs/installation/`) has one page per kind of work: the full stack, blocks and playbooks, the backend and the frontend. They pull setup and running from `README.md` and the package READMEs, and the contributing pages keep tests, linting and coding rules.
- User guide (`docs/user-guide/`) is the section for someone who uses the web app. It contains pages of more than one kind, which include the explanation pages that every user reads, such as Manta's purpose.
- Architecture and design (`docs/explanation/`) contains the explanation pages for a developer who wants to understand the system before changing it, such as the architecture.
- Reference (`docs/reference/`) holds the Python API of `playbook` and `runner`, and the REST API.
- Contributing (`docs/contributing/`) is the section for someone who changes Manta, last in the nav. Its pages pull their content from `CONTRIBUTING.md` and the package READMEs.

## The running example

None is chosen yet.

## Figure colours

No figure exists yet. Assign the colours with the first one.

## Generated content

| Page | Written by | Checked by |
| --- | --- | --- |
| `docs/reference/backend/rest-api.md` | `tools/docs/gen_rest_api.py`, from `docs/reference/backend/openapi.json`, before every `pixi run docs-build` and `pixi run docs-serve`. Git ignores the page. | the strict build |
| `docs/reference/backend/openapi.json` | `pixi run docs-openapi`, which runs `tools/docs/export_openapi.py` in the backend's uv environment | `.github/workflows/docs.yml` exports it again and fails if it differs |

## Architecture decision records

An ADR is an explanation page, written by following [the ADR index](../../../docs/contributing/decisions/index.md) and [template](../../../docs/contributing/decisions/_template.md).
Its reader is a Manta developer who was not part of the discussion: it gives them the context they missed and the reasons, and does not explain Manta's services or the tools it uses.

## Extra mechanics

- In phase 1, `README.md`, `CONTRIBUTING.md` and the package READMEs are the source of every installation and contributing page. A page pulls a section in with a snippet between `<!-- --8<-- [start:name] -->` and `<!-- --8<-- [end:name] -->` markers. To change snippet text, edit the README, not the page. Prose written on the page itself, such as `docs/contributing/manual-run.md`, is edited on the page.
- A GitHub alert (`> [!NOTE]`) in a pulled-in section renders as an admonition, through the `github-callouts` extension of `markdown-callouts`.

## Extra gates

After a change to a backend route, request or result, run `pixi run docs-openapi` and commit `docs/reference/backend/openapi.json`.
