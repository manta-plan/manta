<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Documentation

This page shows how to build the documentation site, refresh the generated reference pages, add a how-to guide, and find the rules a page follows.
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
description: Run a playbook on a model in the web app, and follow its status and log.
---
```

`tags` lists who the guide is for.
Use the names under `tags_allowed` in `mkdocs.yml`, because the build fails on any other tag.
`description` is the text shown for the guide in the table, in the column "Use it to".
`pixi run docs-build` and `pixi run docs-serve` update the table before they build the site, with `tools/docs/gen_howto_index.py`.
Add the page to the `nav` in `mkdocs.yml`, then commit the changed table with the guide.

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
