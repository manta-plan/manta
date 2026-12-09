<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Docs rules for Manta

This file contains Manta's own docs rules.
[SKILL.md](SKILL.md) contains the shared rules, and where the two differ, this file wins.

## Nav sections

- Home (`docs/index.md`) states what Manta is, from the preamble of `README.md`.
- User guide (`docs/user-guide/`) is the section for someone who uses the web app. It contains pages of more than one kind, which include the explanation pages that every user reads, such as Manta's purpose.
- Installation (`docs/installation/`) has one page per kind of work: the full stack, blocks and playbooks, the backend and the frontend. They pull setup and running from `README.md` and the package READMEs, and the contributing pages keep tests, linting and coding rules.
- How-to (`docs/howto/`) contains every task guide: the reader has a task, and the page gives the steps. Only setup stays outside it, in Installation. A guide has one or more of three readers. `App users` work in the web app. `Modelling tool developers` maintain a modelling framework, a workflow, or a tool that a workflow uses, and write blocks and playbooks for Manta. `Manta developers` change Manta.
- Architecture and design (`docs/explanation/`) contains the explanation pages, arranged by part of Manta. [Explanation pages](#explanation-pages) lists the groups and their readers.
- Reference (`docs/reference/`) holds the Python API of `playbook` and `runner`, and the REST API.
- Contributing (`docs/contributing/`) is the section for someone who changes Manta, last in the nav. Its pages pull their content from `CONTRIBUTING.md` and the package READMEs.

## How-to guides for modelling tool developers

A guide with the tag `Modelling tool developers` prepares a reader who may not have run Manta.
These rules override SKILL.md, which keeps teaching and explanation out of a how-to.

- Open the guide's first section with the reader's starting point.
- A section may open with the model of Manta that the reader needs before they can decide.
  "Split your workflow into blocks" states that data records build up in layers, because the reader cannot choose what one block contains without it.
  Keep that model to a short paragraph and one concrete sequence as a list, and link the explanation page for the argument.
- Explain a concept with a modelling sequence the reader knows from their own work: aggregate the time dimension, optimise capacities, then fix them and solve again.
  Prefer that sequence to the name of one of Manta's own playbooks, and name a block of Manta's only where the page shows or links it.
- Give the reason for a requirement in one sentence where the reason tells the reader what they gain.
  "This isolation ensures that blocks with conflicting dependencies can run in the same playbook."
- Follow the two meanings of "step" and "block" that the prose-writing skill's project.md sets for these pages.

## Explanation pages

[ADR 621](../../../docs/contributing/decisions/0621-technical-docs-by-part.md) arranges the pages of `docs/explanation/` by part of Manta, in groups that each have one main reader.
The table below shows each group, its subfolder of `docs/explanation/`, and the tag of its reader.

| Group | Subfolder | Reader |
| --- | --- | --- |
| Start here | none | `Everyone` |
| Blocks and playbooks | `playbooks/` | `Modelling tool developers` |
| Data | `data/` | `Data engineers` |
| Platform | `platform/` | `Manta developers` |
| Deployment and security | `deployment/` | `Operators` |
| Roadmap and open questions | `roadmap/` | `Everyone` |

A subfolder appears with the first page that goes into it, and the [plan of the ADR](../../../docs/contributing/decisions/0621-technical-docs-by-part/plan.md) sets the step that moves each page.
A page of a group requires [The parts of Manta](../../../docs/explanation/parts.md) and no page of another group.

Three rules apply to every page in `docs/explanation/`:

- After its first sentence, a page names its reader and what the reader needs to know already.
  Its front matter has the reader's tag, from the six in `tags_allowed` in `mkdocs.yml`.
- A page describes what Manta does today in the present tense.
  Text about a planned state has a section of its own, and the first block of that section is a `!!! warning "Planned"` admonition with a link to the page that describes the plan.
- A page keeps to what changes slowly: the parts, their interfaces, and the reasons.
  A detail that a reference page or the code already has, such as a route's arguments, is a link.

The docs home page, `docs/index.md`, has a reading path for each reader: an ordered list of links across the folders of `docs/`.
A new page adds its line to the path of its reader.

## The running example

None is chosen yet.

## Figure colours

Every figure and every diagram uses one legend.

| In a figure | Meaning |
| --- | --- |
| Blue, `#0072B2` | A part of the platform: the web app, the backend, the runner, the datarecord session, the deployment files. |
| Bluish green, `#009E73` | What modelling tool developers write: a block, a playbook, a playbook library, an environment, and the `playbook` package they build on. |
| Orange, `#E69F00` | Data: a data record, a revision, a schema. |
| Reddish purple, `#CC79A7` | An open-source project or a service that Manta uses: Prefect, Keycloak, PostgreSQL, the object store, datarecord, PyPSA. |
| Vermillion, `#D55E00` | Software that can be open source or proprietary, such as the solver. |
| Sky blue, `#56B4E9` | A person or an organisation. |
| A dashed outline with no fill | A part that is planned and not built. |
| A labelled outline round a group | A trust boundary, on the diagram of trust boundaries only. |

A diagram shows the part of the legend it uses.
A heading, a shape, or a label also states the kind of each box, so nothing is told by colour alone.

## Diagrams

A diagram of parts, services, places, or people is a draw.io file, `docs/static/diagrams/<page>-<diagram>.drawio.svg`.
The file is an SVG that also contains the diagram, so draw.io opens it for editing and a browser shows it as an image.
A sequence, a set of states, and the import rules stay in Mermaid on their page, and a figure about the rows of a table follows §6 of SKILL.md.
Each diagram answers one question for one reader, and the plan of ADR 621 lists the diagrams.

These rules apply to a draw.io file:

- Draw one diagram in one file, with one page.
- Draw it at most 690 pixels wide, with no text smaller than 12 pixels.
  The text column of the site is 688 pixels wide in a window of 1280 pixels, and the page shrinks a wider diagram to fit it.
- Use the colours in [Figure colours](#figure-colours) for outlines, and the same colour at 20% opacity for fills.
- Use plain text labels, with Formatted Text and Word Wrap switched off in draw.io, and break the lines by hand.
  draw.io saves a formatted or wrapped label as HTML with a PNG copy of it.
  In a test with three boxes, draw.io 32.8.0 saved 54 kB with such labels and 5 kB with plain ones, and Inkscape and office tools show only plain labels.
- Use shapes in place of icon images, because draw.io saves every image into the file.
- Save the file in its light form, with no adaptive colours.
  WebKit, the engine of Safari, takes the light or dark form of an image from the system setting and not from the site's theme switch, so an adaptive file can show white text on a white page.
  The site shows every diagram on a white panel in both themes.
- Show the diagram with a Markdown image, the class `diagram`, and a text alternative that describes what the diagram shows: `![…](../static/diagrams/parts-overview.drawio.svg){ .diagram }`.
  `docs/static/diagram-zoom.js` adds the controls to pan and zoom every image with that class.

`REUSE.toml` states the licence of every `.drawio.svg` file in the folder, because draw.io rewrites the whole file on every save and keeps no comment.

## Generated content

| Page | Written by | Checked by |
| --- | --- | --- |
| `docs/reference/backend/rest-api.md` | `tools/docs/gen_rest_api.py`, from `docs/reference/backend/openapi.json`, before every `pixi run docs-build` and `pixi run docs-serve`. Git ignores the page. | the strict build |
| The table in `docs/howto/index.md`, between the `howto-guides` markers | `tools/docs/gen_howto_index.py`, from the title and the front matter of each guide, before every `pixi run docs-build` and `pixi run docs-serve`. Git tracks the page, so commit the table when it changes. | the strict build, which refuses a tag outside `tags_allowed` |
| `docs/reference/backend/openapi.json` | `pixi run docs-openapi`, which runs `tools/docs/export_openapi.py` in the backend's uv environment | `.github/workflows/docs.yml` exports it again and fails if it differs |

## Architecture decision records

An ADR is an explanation page, written by following [the ADR index](../../../docs/contributing/decisions/index.md) and [template](../../../docs/contributing/decisions/_template.md).
Its reader is a Manta developer who was not part of the discussion: it gives them the context they missed and the reasons, and does not explain Manta's services or the tools it uses.

## Extra mechanics

- In phase 1, `README.md`, `CONTRIBUTING.md` and the package READMEs are the source of every installation and contributing page. A page pulls a section in with a snippet between `<!-- --8<-- [start:name] -->` and `<!-- --8<-- [end:name] -->` markers. To change snippet text, edit the README, not the page. Prose written on the page itself, such as `docs/contributing/docs.md`, is edited on the page.
- A how-to guide opens with front matter, above the SPDX header. `tags` lists its readers, from the six in `tags_allowed` in `mkdocs.yml`. `description` is one line that follows "Use it to" in the table on the landing page. Add no row to that table by hand.
- Write one sentence per line, in a list item too.
  The second sentence of an item starts on a line of its own, with an indent of two spaces.
- A GitHub alert (`> [!NOTE]`) in a pulled-in section renders as an admonition, through the `github-callouts` extension of `markdown-callouts`.

## Extra gates

After a change to a backend route, request or result, run `pixi run docs-openapi` and commit `docs/reference/backend/openapi.json`.

After a change to a diagram, save it again in its light form with the command in [Edit a diagram](../../../docs/contributing/docs.md#edit-a-diagram).
Then check that `grep -l "light-dark(" docs/static/diagrams/*.drawio.svg` prints no file, and look at the diagram on its page in both themes.
