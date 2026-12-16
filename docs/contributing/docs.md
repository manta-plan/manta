<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Documentation

This page shows how to build the documentation site, refresh the generated reference pages, add a how-to guide, edit a diagram, and find the rules a page follows.
You need [pixi](https://pixi.prefix.dev/) for the site and [uv](https://docs.astral.sh/uv/) for the API schema.

## Build and serve the site

[Zensical](https://zensical.org/) builds the site from `mkdocs.yml`, in the pixi environment at the repository root.
To preview it while you edit, run this from the repository root:

```bash
pixi run docs-serve
```

Zensical prints the local URL and rebuilds a page when you save it.
To build the site the way CI and Read the Docs do, run:

```bash
pixi run docs-build
```

The build is strict, so a dead link or a missing anchor fails it.
The build writes the site to `.docs/`, which git ignores.

## Edit a page pulled in from the READMEs

Installation and most contributing pages contain sections of `README.md`, `CONTRIBUTING.md`, and the package READMEs.
Each page includes a section with a snippet, `--8<-- "README.md:docs-install"`, which takes the text between the `[start:docs-install]` and `[end:docs-install]` markers.
To change that text, edit the README, not the page.
A link in a pulled-in section that points outside `docs/` is a full GitHub URL, because a relative one fails the strict build.

## Refresh the REST API reference

The [REST API](../reference/backend/rest-api.md) page is generated from `docs/reference/backend/openapi.json`, the OpenAPI schema of the backend's v1 routes.
`pixi run docs-build` and `pixi run docs-serve` regenerate the page first, with `tools/docs/gen_rest_api.py`.
Git ignores the page itself, so edit the generator rather than the page.

The schema is committed.
Whenever you change a route, a request, or a result, export it again:

```bash
pixi run docs-openapi
```

This runs `tools/docs/export_openapi.py` in the backend's uv environment.
It builds the app from the v1 router alone, so no database or other service needs to be running.
CI exports the schema on every pull request and fails if the result differs from the committed file.

## Add a how-to guide

Every how-to guide is a page in `docs/howto/`.
The table on the [how-to landing page](../howto/index.md) is generated from the guides.
To add a guide, start the page with a YAML block (front matter), above the licence header:

```yaml
---
tags:
  - App users
description: Run a playbook on a model in the web app and follow its status and log.
---
```

`tags` lists who the guide is for.
Use the names under `tags_allowed` in `mkdocs.yml`, because the build fails on any other tag.
`description` is the text shown for the guide in the table, in the column "Use it to".
`pixi run docs-build` and `pixi run docs-serve` update the table before they build the site, with `tools/docs/gen_howto_index.py`.
Add the page to the `nav` in `mkdocs.yml`, then commit the changed table with the guide.

## Edit a diagram

A diagram of Manta's parts is a draw.io file in `docs/static/diagrams/`, with a name that ends in `.drawio.svg`.
The file is an image that also contains the diagram, so you edit it in place and export nothing.

To edit a diagram, open the file in the [draw.io desktop app](https://www.drawio.com/), or in VS Code with the [Draw.io Integration](https://marketplace.visualstudio.com/items?itemName=hediet.vscode-drawio) extension, and save it.
To start a new diagram, copy an existing file, so that the new one has the colours, the text styles, and the legend.
For a new label, switch off **Formatted Text** and **Word Wrap** in the **Text** tab of draw.io and break the lines by hand.

Before you commit a diagram, save it again in its light form with the draw.io desktop app.
On macOS, run this from the repository root, with the path of your file:

```bash
/Applications/draw.io.app/Contents/MacOS/draw.io --export --format svg --embed-diagram \
  --theme light --border 4 \
  --output docs/static/diagrams/parts-overview.drawio.svg \
  docs/static/diagrams/parts-overview.drawio.svg
```

The command reads the diagram from the file and writes the file again, with dark colours left out.
The site shows every diagram on a white panel, in the light theme and in the dark theme.

To show a diagram on a page, write a Markdown image with the class `diagram`:

```markdown
![An analyst or modeller uses the web app, and the web app asks the backend for projects and runs.](../static/diagrams/parts-overview.drawio.svg){ .diagram }
```

The text in the square brackets describes what the diagram shows, for a reader who cannot see it.
The site adds buttons to zoom in, zoom out, and reset under every image with that class.
It also adds a link that opens the file alone.
A reader can also zoom with a pinch on a trackpad, or with the wheel while holding Ctrl, and drag a zoomed diagram to pan.

The colours, their meanings, and the other rules for a diagram are in [the docs-writing skill](https://github.com/manta-plan/manta/blob/main/.claude/skills/docs-writing/SKILL.md#figure-colours).

## Label planned text

An explanation page describes Manta as it is built.
Text about a planned state is labelled.
The in-app chat reads both labels below when it indexes a page.
It tells a user who asks about labelled text that the work is planned and not built.

A page that is planned as a whole, such as [What Manta will become](../roadmap/what-manta-will-become.md), has `status: planned` in its front matter:

```yaml
---
status: planned
tags:
  - Everyone
---
```

On any other page, put the planned text in a section of its own and start the section with this warning:

```markdown
!!! warning "Planned"

    This section describes work that is not built yet.
    [What Manta will become](../../roadmap/what-manta-will-become.md#kubernetes) lists the work it needs.
```

Write the first line of the warning exactly as above, because the chat's index recognises that line.
The label covers the section and every subsection below its heading.
Link the section of What Manta will become that covers the plan, because that section names the milestone.

A plan that lifts one limit can instead follow the sentence that states the limit, in a sentence, a `note`, or a `warning`:

```markdown
Manta currently reads a catalogue without checking the number.

!!! note "Checking the catalogue version"

    We plan to have the backend check `catalogue_version` when it starts, as [What Manta will become](../../roadmap/what-manta-will-become.md#a-drawing-of-a-playbook) describes.
```

Every limit that a plan lifts is followed by the plan or a link to it.
The chat's index then usually keeps the plan in the same piece of text as the limit.

## Refresh the playbook schema reference

The [playbook schema](../reference/playbook/schema.md) page is generated from `playbook/src/playbook/playbooks/playbook.schema.json`, the JSON schema of a playbook document.
`pixi run docs-build` and `pixi run docs-serve` regenerate the page first, with `tools/docs/gen_playbook_schema.py`.
To regenerate it alone, run `pixi run docs-playbook-schema`.
Git ignores the page, so edit the generator rather than the page.

## Find the rules a page follows

The rules for a page live in two agent skills, each a single `SKILL.md` in its own folder of `.claude/skills/`.
A docs page follows both.
[`docs-writing`](https://github.com/manta-plan/manta/blob/main/.claude/skills/docs-writing/SKILL.md) sets the kind of a page, its place in the nav, and its shape: how it opens, how its examples, headings, and diagrams work, and what stays off it.
[`prose-writing`](https://github.com/manta-plan/manta/blob/main/.claude/skills/prose-writing/SKILL.md) sets the reader, the sentence flow, the voice, and the project's own words, for every page, docstring, pull request, issue, commit message, and message in the code.
