---
# SPDX-FileCopyrightText: Manta contributors
# SPDX-License-Identifier: CC-BY-4.0
name: docs-writing
description: How a documentation page in this project is shaped. What kind of page it is, where it sits in the nav, how it opens, how its examples, headings, and diagrams work, what stays off it, and which content is generated. Use when writing, restructuring, or reviewing a page under docs/ or a section of one, together with the prose-writing skill.
---

# Writing docs pages for Manta

[The prose-writing skill](../prose-writing/SKILL.md) sets the reader, the voice, the sentences, and the words for every page.
This skill adds what only a page needs: its kind, its place in the nav, and its shape.

Most of this file describes how a page should be built; it is not a checklist to pass.
Read `mkdocs.yml` before adding a page, because the nav, the plugins, and the build settings come from there.

## The kind of page

Two questions decide the kind of a page, or of a paragraph:

1. Does it inform **action** or **understanding**?
2. Does it help the reader **learn** a skill or **apply** one?

| Kind | Informs | Helps | Answers | Opens with | Sentences | Closes with |
| --- | --- | --- | --- | --- | --- | --- |
| Tutorial | action | learn | "Get me to a first working result" | "In this tutorial you build …" and how long it takes | "Make a file … Run it:", the output, one sentence reading it | "You have built …", then "Next steps" |
| How-to | action | apply | "I have this task" | "This guide shows how to …" and the prerequisites | "To get x, do y." "If you want w, set z." | The result, checked |
| Reference | understanding | apply | "What exactly does X accept and return?" | What the thing is, in one sentence | Facts: "x accepts …", "x raises … if …". Never "to get x, do y" | A "See also" list |
| Explanation | understanding | learn | "Why is it like this?" | The decision, as one statement | "Here x is better than y, because …" | What the reader can now judge |

Each kind has one job and one thing it must not do.

- A tutorial is one path in which every step shows a result.
  It offers no choice and explains nothing; a reason is one clause and a link.
- A how-to assumes a competent reader.
  It links a term to the reference and never defines it.
- Reference describes and only describes.
  Its structure follows the thing it describes: the keys of a file in file order, the arguments of a function in signature order.
- Explanation is the one place for why.
  It names the alternative it rejects and says why the choice is better here.

Mixing kinds is the most common failure.
Rationale inside reference makes the rules hard to scan.
Rules inside an explanation break its argument.
A page that needs two kinds is two sections with two headings, or two pages.
Rationale about the code itself goes in the PR, not on a page.

## Nav sections

- Home (`docs/index.md`) states what Manta is, from the preamble of `README.md`.
- User guide (`docs/user-guide/`) is the section for someone who uses the web app.
  It contains pages of more than one kind, which include the explanation pages that every user reads, such as Manta's purpose.
- Installation (`docs/installation/`) has one page per kind of work: the full stack, blocks and playbooks, the backend, and the frontend.
  They pull setup and running from `README.md` and the package READMEs.
  The contributing pages keep tests, linting, and coding rules.
- How-to (`docs/howto/`) contains every task guide: a page that gives the steps for a task the reader has.
  Only setup stays outside it, in Installation.
  A guide has one or more of six readers.
  `Everyone` is any reader.
  `App users` work in the web app.
  `Modelling tool developers` maintain a modelling framework, a workflow, or a tool that a workflow uses.
  They write blocks and playbooks for Manta.
  `Data engineers` prepare and read the data records.
  `Manta developers` change Manta.
  `Administrators` deploy Manta and keep an instance running.
- Design (`docs/design/`) contains the explanation pages, arranged by part of Manta.
  [Explanation pages](#explanation-pages) lists the groups and their readers.
- Roadmap (`docs/roadmap/`) states what is built, what is planned, and what is still open, for every reader.
  Its landing page has the table of what the web app supports today.
  The last column of that table describes the plan for each stage, with a link to each issue that tracks it.
  Its other pages are What Manta will become, AI in Manta, and Open questions.
- Reference (`docs/reference/`) holds the Python API of `playbook` and `runner` and the REST API.
- Contributing (`docs/contributing/`) is the section for someone who changes Manta, last in the nav.
  Its pages pull their content from `CONTRIBUTING.md` and the package READMEs.

## How-to guides for modelling tool developers

A guide with the tag `Modelling tool developers` prepares a reader who may not have run Manta.
These rules override the rule above that keeps teaching and explanation out of a how-to.

- Open the guide's first section with the reader's starting point.
- A section may open with the model of Manta that the reader needs before they can decide.
  "Split your workflow into blocks" states that data records build up in layers, because the reader cannot choose what one block contains without it.
  Keep that model to a short paragraph and one concrete sequence as a list and link the explanation page for the argument.
- Explain a concept with a modelling sequence the reader knows from their own work: aggregate the time dimension, optimise capacities, then fix them and solve again.
  Prefer that sequence to the name of one of Manta's own playbooks and name a block of Manta's only where the page shows or links it.
- Give the reason for a requirement in one sentence where the reason tells the reader what they gain.
  "This isolation ensures that blocks with conflicting dependencies can run in the same playbook."
- Follow the two meanings of "step" and "block" that the prose-writing skill sets for these pages.

## Explanation pages

The pages of `docs/design/` are arranged by part of Manta, in groups that each have one main reader.
The table below shows each group, its subfolder of `docs/design/`, and the tag of its reader.

| Group | Subfolder | Reader |
| --- | --- | --- |
| Start here | none | `Everyone` |
| Blocks and playbooks | `playbooks/` | `Modelling tool developers` |
| Data | `data/` | `Data engineers` |
| Platform | `platform/` | `Manta developers` |
| Deployment and security | `deployment/` | `Administrators` |

A subfolder appears with the first page that goes into it.
A page of a group requires [The parts of Manta](../../../docs/design/parts.md) and no page of another group.

Three rules apply to every page in `docs/design/`:

- After its first sentence, a page names its reader and what the reader needs to know already.
  Its front matter has the reader's tag, from the six in `tags_allowed` in `mkdocs.yml`.
- A page describes what Manta does today in the present tense.
  A sentence that states a limit is followed by the plan that lifts it, as the prose-writing skill describes: a sentence, a `note`, or a `warning` that links the section of What Manta will become, or the planned section of the page, that has the detail.
  Text about a planned state that is longer than that has a section of its own, whose first block is a `!!! warning "Planned"` admonition.
- A page keeps to what changes slowly: the parts, their interfaces, and the reasons.
  A detail that a reference page or the code already has, such as a route's arguments, is a link.

The docs home page, `docs/index.md`, has a short reading path for each role.
Add a new page only if a reader in that role should start with it.

## Architecture decision records

An ADR is an explanation page, written by following [the ADR index](../../../docs/contributing/decisions/index.md) and [template](../../../docs/contributing/decisions/_template.md).
Its reader is a Manta developer who was not part of the discussion: it gives them the context they missed and the reasons, but does not explain Manta's services or the tools it uses.

## How a page opens

The first sentence says what the reader can do after the page, or states the one point the page makes: "A playbook is a set of blocks chained together into something you can run."
It never restates the title, asks a question, or makes an aphorism.
A page with several points opens with what it covers ("This page lists every key a playbook document accepts").
That coverage sentence is allowed at the top of a page and nowhere else.
The opening paragraph sits directly under the title, with no heading of its own.

Then give the reader this order:

1. **Shape**: the smallest thing they can write that works.
2. **Rules**: what is accepted and what is refused.
3. **Rationale**: only where it changes what they write.

The least obvious rule gets the most support: a list, a worked example, a table.
The obvious rule gets one sentence.

## Examples

Every rule carries a real example.

- Show the input and its result side by side: the YAML next to what it produces, a call next to its output.
- Run every hand-written example before committing, because a snippet nobody runs goes stale silently.
  Write it as a whole file where the page allows it.
  Run Python with `uv run python` in the package's folder.
  In `playbook-library/`, run it with `pixi run python`, or with `pixi run -e pypsa python` if it imports PyPSA.
- Quote error messages whole, because the second half of a message often holds the fix.
- Use the smallest example that still shows the point.
  A realistic model hides the rule.
- Show the refused form too, with its message, where the refusal is the lesson.
- End every example with one sentence that reads the result.

No running example is chosen yet.

## Headings

The headings are the page's table of contents.

- On a how-to page, headings are imperatives that name the task: "Start a run".
  Not "Starting a run" and not "Runs".
- On a reference page, a heading names the construct, in the order the thing has it.
- Elsewhere a heading names the subject or the question the section answers.
  A reader who types the subject into search lands on this heading.
- A heading never states a conclusion: "Unknown keys", not "Unknown keys are refused".
  The claim goes in the first sentence of the section.
- Use one `##` per idea.
  A section that needs a paragraph of preamble is two sections.

## Bold, lists, and tables

- Bold marks a term where the page defines it, a label in the web app such as **Queued** or **Data Catalog**, or a short phrase that changes what a sentence permits.
  Never bold a whole sentence or a lead-in on a list item: make the first sentence of each item the claim instead.
- A package or command name, as you install or import it, is always in monospace: `datarecord`, `playbook-library`, `runner`.
  It stays in monospace as a modifier and in link text: the `datarecord` store, the [`runner` README].
  The name of a product in prose, such as Prefect, PyPSA, or Docker, stays plain.
- A table is for what varies along one axis: accepted keys, options, formats.
  Prose is for what has an order or a reason.
- A table cell that states a result is a full sentence with its actor.
  Every cell in a column takes the same form.

## Diagrams

- A diagram uses the same words as the prose beside it.
  When the prose changes a term, change the diagram labels in the same edit.
- Check every branch and edge against the source it draws: the playbook YAML, the compose file, the route.
  A branch the code does not take is wrong.
- Define each Mermaid node once.
  Start every label with a capital letter.
- When Mermaid cannot place the nodes in the layout the reader needs, draw an SVG by hand and inline it with a snippet, so it takes the theme's colours.
  `docs/user-guide/how-a-project-works.md` does this, with the snippet inside `<div class="manta-figure">`.
- A diagram of parts, services, places, or people is a draw.io file, `docs/static/diagrams/<page>-<diagram>.drawio.svg`.
  The file is an SVG that also contains the diagram, so draw.io opens it for editing and a browser shows it as an image.
  A sequence, a set of states, and the import rules stay in Mermaid on their page.
  A figure about the rows of a table is an SVG drawn by hand, as above.
  Each diagram answers one question for one reader.

### Figure colours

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

A figure that follows the rows of a table through the revisions of a data record may give each revision its own colour, because the reader matches each value to the revision that wrote it.
The colours then mean only the revision, and the figure's own legend names the revision of each colour.
`docs/user-guide/playbook-layers.svg` does this.

### draw.io files

These rules apply to a draw.io file:

- Draw one diagram in one file, with one page.
- Draw it at most 690 pixels wide, with no text smaller than 12 pixels.
  The text column of the site is 688 pixels wide in a window of 1280 pixels.
  The page shrinks a wider diagram to fit it.
- Use the colours in [Figure colours](#figure-colours) for outlines and the same colour at 20% opacity for fills.
- Use plain text labels, with Formatted Text and Word Wrap switched off in draw.io, and break the lines by hand.
  draw.io saves a formatted or wrapped label as HTML with a PNG copy of it.
  In a test with three boxes, draw.io 32.8.0 saved 54 kB with such labels and 5 kB with plain ones.
  Inkscape and office tools show only plain labels.
- Use shapes in place of icon images, because draw.io saves every image into the file.
- Save the file in its light form, with no adaptive colours.
  WebKit, the engine of Safari, takes the light or dark form of an image from the system setting and not from the site's theme switch, so an adaptive file can show white text on a white page.
  The site shows every diagram on a white panel in both themes.
- Show the diagram with a Markdown image, the class `diagram`, and a text alternative that describes what the diagram shows: `![…](../static/diagrams/parts-overview.drawio.svg){ .diagram }`.
  `docs/static/diagram-zoom.js` adds the controls to pan and zoom every image with that class.

`REUSE.toml` states the licence of every `.drawio.svg` file in the folder, because draw.io rewrites the whole file on every save and keeps no comment.

## A reference entry

An entry has three parts, in this order:

1. What it does to the data, verb first.
2. What it does not do.
   This sentence stops a wrong assumption and is the one most often missing.
3. What each remaining argument is for, at the same level of detail.

The Python API is rendered from the docstrings.
`docs/reference/playbook/api.md` contains `:::` entries for `playbook.blocks` and `playbook.playbooks`.
`docs/reference/runner/api.md` contains one for `runner`.
mkdocstrings renders them from Google-style docstrings.
A public name says what it does, takes, returns, and raises, in the caller's terms.

## What stays off the page

- History: "previously", "renamed from".
  That is git and the changelog.
- Promises: "will support".
  The prose-writing skill sets how to state a limit and the plan beyond it.
- Anything another page already says.
  One fact has one home, which other pages link.
- Generated content, edited by hand.
  Change the generator or the docstring, then read the diff.

## Generated content

| Page | Written by | Checked by |
| --- | --- | --- |
| `docs/reference/backend/rest-api.md` | `tools/docs/gen_rest_api.py`, from `docs/reference/backend/openapi.json`, before every `pixi run docs-build` and `pixi run docs-serve`. Git ignores the page. | the strict build |
| `docs/reference/playbook/schema.md` | `tools/docs/gen_playbook_schema.py`, from `playbook/src/playbook/playbooks/playbook.schema.json`, before every `pixi run docs-build` and `pixi run docs-serve`. Git ignores the page. | the strict build |
| The table in `docs/howto/index.md`, between the `howto-guides` markers | `tools/docs/gen_howto_index.py`, from the title and the front matter of each guide, before every `pixi run docs-build` and `pixi run docs-serve`. Git tracks the page, so commit the table when it changes. | the strict build, which refuses a tag outside `tags_allowed` |
| `docs/reference/backend/openapi.json` | `pixi run docs-openapi`, which runs `tools/docs/export_openapi.py` in the backend's uv environment | `.github/workflows/docs.yml` exports it again and fails if it differs |

## Reading a page back

Read the heading tree alone before any sentence, because moving a section moves its sentences.

1. Does each section sit under the heading that names its subject?
2. Does the argument for a thing sit beside the thing?
3. Is every section the page's own kind?
4. Does each topic appear in one place only?
5. Does the page close the way its kind closes?

## Fixed rules

These are mechanical, so check each one.

- A page opens with the SPDX header, `Manta contributors` and `CC-BY-4.0`, in an HTML comment.
- A new page needs an entry in the `nav` of `mkdocs.yml`.
- Inside `docs/`, link relatively.
  To a file outside it, write the full GitHub URL, `https://github.com/manta-plan/manta/blob/main/<path>`, because a relative link above `docs/` fails the strict build.
- In phase 1, `README.md`, `CONTRIBUTING.md`, and the package READMEs are the source of every installation and contributing page.
  A page pulls a section in with a snippet, `--8<-- "README.md:name"`, which takes the text between the `<!-- --8<-- [start:name] -->` and `<!-- --8<-- [end:name] -->` markers.
  To change snippet text, edit the README, not the page.
  Prose written on the page itself, such as `docs/contributing/docs.md`, is edited on the page.
- A GitHub alert (`> [!NOTE]`) in a pulled-in section renders as an admonition, through the `github-callouts` extension of `markdown-callouts`.
- A how-to guide opens with front matter, above the SPDX header.
  `tags` lists its readers, from the six in `tags_allowed` in `mkdocs.yml`.
  `description` is one line that follows "Use it to" in the table on the landing page.
  Add no row to that table by hand.
- Write one sentence per line, in a list item too.
  The second sentence of an item starts on a line of its own, with an indent of two spaces.
- After a change to a backend route, request, or result, run `pixi run docs-openapi` and commit `docs/reference/backend/openapi.json`.
- After a change to a diagram, save it again in its light form with the command in [Edit a diagram](../../../docs/contributing/docs.md#edit-a-diagram).
  Then check that `grep -l "light-dark(" docs/static/diagrams/*.drawio.svg` prints no file, then look at the diagram on its page in both themes.
- Build the docs with `pixi run docs-build`, which runs Zensical from `mkdocs.yml` in strict mode, so a dead link or a missing anchor fails it.
