<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Plan for ADR 621

This plan lists the pages, the reading paths, the diagrams, the issues to open, and the steps of [ADR 621](../0621-technical-docs-by-part.md).
A page that does not exist yet is named by its file path and has no link.
The plan folder is deleted when the last step merges, as the [ADR index](../index.md#plans-and-status) describes.

## Pages

Each table below shows the pages of one group, the question each page answers, and what the page is built from.
Paths are relative to `docs/explanation/`.

### Start here

The reader is everyone, and these two pages need no knowledge of code.
They are at the root of `docs/explanation/`, beside the landing page of the section.

| Page                                        | Answers                                                                                       | Built from                                                                                                                                                 |
| ------------------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The parts of Manta, `parts.md`              | What is Manta made of, where does each part live, which parts work alone, and what is built?  | New. It starts from the parts list on the [docs home page](../../../index.md) and the package table in [Architecture](../../../explanation/platform/architecture.md).    |
| Technology choices, `technology-choices.md` | Why this technology, which alternative did it replace, and what does it cost?                 | New. It starts from the Technologies table in Architecture, and the author supplies the reasons.                                                           |

The parts of Manta has one entry for each part: the web app, the backend, `playbook`, the playbook libraries, the runner, the data record with its session, and the deployment files.
An entry states what the part does, where it lives, whether it works without the rest of Manta, what is built, and which group to read next.
The docs home page keeps its diagram and links to this page for the rest.

Technology choices has one section for each of these: a web app, a container for each block, Kubernetes as the planned production target, Prefect, datarecord with DuckDB, an object store with an S3 interface, Keycloak, and one repository for all packages.

[Manta's purpose](../../../user-guide/purpose.md) and [Users and scope](../../../user-guide/scope.md) stay in the user guide.
The reading path for everyone links to them.

### Blocks and playbooks

The reader is a modelling tool developer, who knows Python and a modelling framework.
No page in this group describes the backend.

| Page                                                                 | Answers                                                                                   | Built from                                                                                                                                                                                                                                                           |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Why blocks and playbooks, `playbooks/why.md`                         | Why would I describe my workflow as blocks and a playbook, with or without Manta?         | New. It starts from the last paragraphs of the packages section in [Architecture](../../../explanation/platform/architecture.md#the-packages-and-their-dependencies), `playbook/README.md`, and the table of counterparts in [PR #384](https://github.com/manta-plan/manta/pull/384). |
| Blocks, playbooks, and the catalogue, `playbooks/blocks-and-playbooks.md` | Why is a block described as data, and how does a playbook chain and check blocks?         | [Blocks, playbooks and the catalogue](../../../explanation/playbooks/blocks-and-playbooks.md), which is in its group with its text unchanged.                                                                                                      |
| Environments and playbook libraries, `playbooks/environments.md`        | How does a block bring its own dependencies, and how does a playbook library reach Manta?    | The Environments and Two images sections of [Deployment topology](../../../explanation/deployment/deployment.md).                                                                                                                                                               |

Why blocks and playbooks covers four subjects:

- What a playbook gives a workflow that runs in one Python process.
- What it costs to describe a workflow as blocks.
- How a playbook compares with a workflow manager.
- What Manta adds.

### Data

The reader is a data engineer, who knows tables and schemas and has not read the platform pages.

| Page                                                    | Answers                                                                                               | Built from                                                                                                                                                                                                                                                         |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Data records, `data/data-records.md`                    | What is a data record, why does Manta keep a study's data this way, and can I use it without Manta?   | New. It starts from the definition in [Concepts](../../../user-guide/concepts.md), the record section of [Blocks, playbooks and the catalogue](../../../explanation/playbooks/blocks-and-playbooks.md#a-record-is-a-pointer), and the [datarecord docs](https://energy-models.github.io/datarecord/). |
| The data schema, `data/schema.md`                       | Which schema does a data record have today, and which parts depend on it?                             | New. It starts from the schema section of the guide in PR #384, and the views in `datarecord-session/README.md`.                                                                                                                                                     |
| How the web app reads a data record, `data/reading.md`  | How does a query from the browser reach a project's data, and who checks it?                          | New. It starts from ADR 303 in [PR #582](https://github.com/manta-plan/manta/pull/582) and the sections that [PR #466](https://github.com/manta-plan/manta/pull/466) adds to Architecture.                                                                           |

The data schema lists each part that depends on the schema of today: the blocks, the views of the session, and the chart queries of the web app.
Its planned section makes three statements and no more.
Manta plans to move to a schema that is less tied to one framework.
Others are working on such a schema.
Manta works with them and adopts the schema when it is ready.

### Platform

The reader is a Manta developer, who changes the backend, the web app, or the runner.

| Page                                                  | Answers                                                                                           | Built from                                                                                                                                                                                  |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Architecture, `platform/architecture.md`              | Which services run, how do they talk, and what may one part assume about another?                 | [Architecture](../../../explanation/platform/architecture.md), shortened. Three sections leave it, and one on the interfaces between the parts is new.                                               |
| The web app, `platform/web-app.md`                    | How is the web app built, how does it reach the backend and the data, and what could a second user interface reuse? | New. It starts from `frontend/README.md`. Sid: skip this.                                                                                                                                 |
| The backend, `platform/backend.md`                    | What is inside the backend, and what does it never do?                                            | The Inside the backend section of Architecture, and the backend layers in `CONTRIBUTING.md`.                                                                                                |
| Orchestration with Prefect, `platform/orchestration.md` | Which Prefect ideas does Manta rely on, and how does it run a playbook with them?                | [Orchestration with Prefect](../../../explanation/platform/orchestration.md), which is in its group with its text unchanged.                                                                                                                 |
| Run lifecycle, `platform/run-lifecycle.md`            | Where is a run checked, how does it move through the services, and what happens when it fails?    | [Run lifecycle](../../../explanation/platform/run-lifecycle.md), which is in its group. It gets the run sequence from Architecture after [PR #523](https://github.com/manta-plan/manta/pull/523) merges.             |
| Sign-in and access, `platform/sign-in.md`             | How does a user sign in, what is a guest, and how does the backend check a request?               | New. It starts from `backend/README.md`. Sid: skip this.                                                                                                                                                    |

The sections that leave Architecture are Inside the backend, A run from click to result, and Technologies.
The page keeps the design principles, the services, the import rules, and the table of where data lives.

### Deployment and security

The reader is an operator, or a reviewer of Manta's security.

| Page                                               | Answers                                                                        | Built from                                                                                                                                                                                                                              |
| -------------------------------------------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deployment, `deployment/deployment.md`             | Where does Manta run today, and what does each place need?                     | [Deployment topology](../../../explanation/deployment/deployment.md), rewritten with one section for each place Manta runs today: a laptop and one virtual machine. Its Kubernetes section moves to What Manta will become. Sid: no, leave it where it is. What Manta will become can stay a short high-level list of planned changes, but the Deployment page can have more technical details.                                      |
| Trust boundaries, `deployment/trust-boundaries.md` | Whose code runs where, what can it reach, and where does untrusted data enter? | New, for [issue #71](https://github.com/manta-plan/manta/issues/71). It starts from the last section of Deployment topology, the data and security section of Users and scope, and the question on third-party blocks in Open questions. |

### Roadmap and open questions

The reader is everyone who asks what Manta will become, or which questions are open.

| Page                                                       | Answers                                                                                 | Built from                                                                                                                                                          |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What Manta will become, `roadmap/what-manta-will-become.md` | What is Manta designed to be, part by part, and in which milestone is each part due?    | Planned changes, rewritten by part. [The page](../../../explanation/roadmap/what-manta-will-become.md) is written, and it gets the Kubernetes section of Deployment topology when Deployment is rewritten. |
| Open questions, `roadmap/open-questions.md`                | Which questions about Manta's design are open to a contributor, a user, or an operator? | [Open questions](../../../explanation/roadmap/open-questions.md), with six of its thirteen questions.                                                                       |

What Manta will become has `status: planned` in its front matter, and one section for each group above.
It covers every milestone after the MVP, which today are M4 and M5.
Each section names its milestone and links to it on GitHub, so no other page has to name a version or a date.
Its deployment section covers Kubernetes and a deployment on a client's own servers, which are almost wholly planned.
It describes each planned change once.
Another page has a planned section only where its reader needs more detail, and that section links back.
Sid: see my comment on Deployment; since this page is for everyone, it should stay high-level and short. The technical details of the planned changes can stay in the other page groups, in sections with the planned admonition.

A planned section on another page starts with this admonition:

```markdown
!!! warning "Planned"

    This section describes work that is not built yet.
    [What Manta will become](../roadmap/what-manta-will-become.md#kubernetes) lists the work it needs.
```

Six questions stay on Open questions, because someone outside the team can weigh in on them:

- Should a block declare fixed resources, or resources relative to its data?
- How far can Manta trust a third-party block?
- Should a saved playbook pin the catalogue it was written against?
- How do the playbooks Manta ships relate to the playbooks users write?
- How does a step get the image for its blocks?
- Can a condition ever read data?

The other seven are about how the team builds something inside Manta.
[Issues to open](#issues-to-open) lists the four that need a new issue, and three have issues already:

- Who names a record, and who deletes it, is covered by [issue #369](https://github.com/manta-plan/manta/issues/369), [issue #366](https://github.com/manta-plan/manta/issues/366), and [issue #271](https://github.com/manta-plan/manta/issues/271).
- Whether Manta stores a run's final record is covered by [issue #370](https://github.com/manta-plan/manta/issues/370).
- What carries metrics and traces beyond Prefect is covered by [issue #116](https://github.com/manta-plan/manta/issues/116), [issue #616](https://github.com/manta-plan/manta/issues/616), and [issue #88](https://github.com/manta-plan/manta/issues/88).

## Pages of other kinds

The table below shows the pages outside `docs/explanation/` that the reading paths lead to.
Each one is its own piece of work and is not a step of this plan.
Sid: for these, if they don't exist, add a stub page with a WIP banner and a short description of what the page should contain.

| Page                                                | Kind      | Reader                    | Today                                                                                                                                |
| --------------------------------------------------- | --------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Write a block and run a playbook on your laptop     | How-to    | Modelling tool developers | No guide exists. `playbook/README.md` and [Blocks and playbooks](../../../installation/blocks-and-playbooks.md) have parts of it.    |
| Run a block or a playbook from a terminal           | How-to    | Modelling tool developers | No page exists. [Issue #122](https://github.com/manta-plan/manta/issues/122) tracks a command for it.                                |
| Prepare a modelling framework or workflow for Manta | How-to    | Modelling tool developers | [Prepare a framework or workflow](../../../howto/prepare-for-manta.md) exists.                                                       |
| Add a playbook library to Manta                        | How-to    | Modelling tool developers | No page exists, and it needs a change to this repository until [issue #188](https://github.com/manta-plan/manta/issues/188) is done. |
|                    |     |                  |                                                                                        |
|            |     |                  |                                                               |
| The schema of a data record                         | Reference | Data engineers            | No page exists.                                                                                                                      |
|                         |  |                  |                                                                 |
|                             |  |                  |                                                                    |

## Reading paths

The table below shows the pages on each reading path, in reading order.
The paths are on the docs home page, `docs/index.md`, in place of its Where to start list.

| Reader                           | Path                                                                                                                                                                                                                                                    |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Everyone                         | Manta's purpose, The parts of Manta, Users and scope, What Manta will become, Technology choices                                                                                                                                                        |
| App users                        | The user guide as it is today, then What Manta will become                                                                                                                                                                                              |
| Modelling tool developers        | The parts of Manta, Why blocks and playbooks, Write a block and run a playbook on your laptop, Prepare a modelling framework or workflow for Manta, Blocks, playbooks, and the catalogue, Environments and playbook libraries, then the playbook reference |
| Data engineers                   | The parts of Manta, Data records, The data schema, How the web app reads a data record, then the datarecord docs                                                                                                                                        |
| Manta developers, backend        | The parts of Manta, Architecture, The backend, Orchestration with Prefect, Run lifecycle, Sign-in and access, then the REST API reference                                                                                                               |
| Manta developers, frontend       | The parts of Manta, Architecture, The web app, How the web app reads a data record, then the REST API reference                                                                                                                                         |
| Operators                        | The parts of Manta, Deployment, Trust boundaries, Technology choices, What Manta will become, then the installation pages                                                                                                                               |

## Diagrams

The table below shows the twenty-three diagrams, the question each answers, its form, and what exists today.
Eighteen are draw.io files, and five stay in Mermaid.
Sid: don't draw any new diagrams or replace existing ones. Just add a WIP banner where a new diagram would go, or above an existing diagram that this plan proposes to replace, with a short description of the diagram and what it answers and who its for. In another session I'll implement the ones that we most need.

| No. | Diagram                             | Answers                                                                   | Reader                    | Form    | Page                                | Today                                                                              |
| --- | ----------------------------------- | ------------------------------------------------------------------------- | ------------------------- | ------- | ----------------------------------- | ---------------------------------------------------------------------------------- |
| 1   | Manta among its neighbours          | Who uses Manta, and which projects and services does it rely on?          | Everyone                  | draw.io | The parts of Manta                  | Architecture has a flowchart with three neighbours.                                |
| 2   | The parts of Manta                  | What is Manta made of, and what is planned?                               | Everyone                  | draw.io | The parts of Manta, docs home page  | The docs home page has a flowchart, and `docs/manta-v1-architecture.drawio` is a draft. |
| 3   | The services                        | Which processes run, and how do they talk?                                | Manta developers          | draw.io | Architecture                        | Architecture has a flowchart without the session or the proxy, and `docs/manta-v1-architecture-technical.drawio` is a draft. |
| 4   | Inside the backend                  | Which service of the backend does a request reach?                        | Manta developers          | draw.io | The backend                         | Architecture has a flowchart.                                                      |
| 5   | Inside the web app                  | Which feature calls which route, and which one reads the data record?     | Manta developers          | draw.io | The web app                         | None.                                                                              |
| 6   | Inside a block container            | What is in a block's image, and what does it call?                        | Modelling tool developers | draw.io | Environments and playbook libraries    | Run lifecycle has a flowchart of data between containers.                          |
| 7   | Where a contribution goes           | Which part does a block, a playbook, a page, or a schema change go to?    | Everyone                  | draw.io | The parts of Manta                  | Manta's purpose has a draft image of the community.                                |
| 8   | A study from model to results       | Which part is behind each stage of a study?                               | App users                 | draw.io | How a project works in Manta        | The page has the stages as an SVG, without the parts.                              |
| 9   | One run from click to result        | Which service does what, in which order?                                  | Manta developers          | Mermaid | Run lifecycle                       | Architecture has it as a sequence diagram.                                         |
| 10  | The states of a run                 | Which states can a run and a step be in, and what moves them?             | Manta developers          | Mermaid | Run lifecycle                       | None.                                                                              |
| 11  | Sign-in                             | How do a user and a guest get a token, and where is it checked?           | Manta developers          | Mermaid | Sign-in and access                  | None.                                                                              |
| 12  | A read from the browser             | How does a query reach a project's data?                                  | Data engineers            | Mermaid | How the web app reads a data record | None.                                                                              |
| 13  | The concepts                        | How do a project, a scenario, a run, and a data record relate?            | App users                 | draw.io | Concepts                            | None.                                                                              |
| 14  | The layers of a data record         | What does each scenario and each block add?                               | Data engineers            | draw.io | Data records                        | Blocks, playbooks and the catalogue has a flowchart of revisions between steps.    |
| 15  | The schema                          | Which dimensions, properties, and attributes does a data record have?     | Data engineers            | draw.io | The data schema                     | None.                                                                              |
| 16  | Manta on a laptop                   | What does the Compose stack start?                                        | Operators                 | draw.io | Deployment                          | None.                                                                              |
| 17  | Manta on one virtual machine        | What runs where on the hosted instance, and what is open to the internet? | Operators                 | draw.io | Deployment                          | None.                                                                              |
| 18  | Manta on Kubernetes                 | What runs in which namespace? This diagram is planned.                    | Operators                 | draw.io | What Manta will become              | Deployment topology has a flowchart.                                               |
| 19  | From code to a running container    | How does a change, or a playbook library, become an image that runs?         | Operators                 | draw.io | Deployment                          | None.                                                                              |
| 20  | Trust boundaries                    | Whose code runs where, and what crosses each boundary?                    | Operators                 | draw.io | Trust boundaries                    | None.                                                                              |
| 21  | The import rules                    | Which package may import which?                                           | Manta developers          | Mermaid | Architecture                        | Architecture has it.                                                               |
| 22  | The interfaces between the parts    | Which document or protocol does each pair of parts share?                 | Manta developers          | draw.io | Architecture                        | None.                                                                              |
| 23  | One playbook with and without Manta | What stays the same, and what does Manta add?                             | Modelling tool developers | draw.io | Why blocks and playbooks            | None.                                                                              |

Three more diagrams stay where they are, in the user guide: the block chains for each kind of study, and the two on Playbooks and blocks.
Diagrams 8 and 13 are on pages of the user guide, so they are offered to its authors and are not part of a step.
An existing flowchart is redrawn in draw.io in the pull request that rewrites its page, and not before.

The diagrams are drawn in this order, so that the time for drawing goes to the pages that need a diagram most:

- Diagrams 1, 2, and 7 are drawn.
- Diagrams 3, 11, 12, 17, and 20 are required, and each comes with the page that [Steps](#steps) lists it with.
- Diagrams 9 and 21 exist in Mermaid, and stay as they are.
- Diagrams 4, 5, 6, 10, 14, 15, 16, 18, 19, 22, and 23 are optional.
  One is drawn only when a reviewer of its page finds the page hard to follow without it.

## Legend

The table below shows the legend that every diagram uses.
The colours are from the Okabe-Ito palette that the docs-writing skill sets.

| In a diagram                      | Meaning                                                                                          |
| --------------------------------- | ------------------------------------------------------------------------------------------------ |
| Blue, `#0072B2`                   | A part of the platform: the web app, the backend, the runner, the datarecord session, the deployment files. |
| Bluish green, `#009E73`           | What modelling tool developers write: a block, a playbook, a playbook library, an environment, and the `playbook` package they build on. |
| Orange, `#E69F00`                 | Data: a data record, a revision, a schema.                                                       |
| Reddish purple, `#CC79A7`         | An open-source project or a service that Manta uses: Prefect, Keycloak, PostgreSQL, the object store, datarecord, PyPSA. |
| Sky blue, `#56B4E9`               | A person or an organisation.                                                                     |
| A dashed outline with no fill     | A part that is planned and not built.                                                            |
| A labelled outline round a group  | A trust boundary, on diagram 20 only.                                                            |

Each diagram shows the part of the legend it uses.
A heading, a shape, or a label also states the kind of each box, so nothing is told by colour alone.

## Diagram files

A draw.io diagram is one file, `docs/static/diagrams/<page>-<diagram>.drawio.svg`.
The file is an SVG that also contains the diagram, so draw.io opens it for editing and a browser shows it as an image.
The draw.io desktop app and the draw.io extension for VS Code both save this format.

Seven rules apply to a draw.io file, and `project.md` of the docs-writing skill has them in full:

- Save it in its light form, with no adaptive colours.
- Use the colours in [Legend](#legend), and shapes in place of icon images.
  An export of the draft of diagram 2 with draw.io 32.8.0 is 1.7 MB, because it contains 112 embedded images.
- Use plain text labels, because draw.io saves a formatted or wrapped label as HTML with a PNG copy of it.
- Draw it at most 690 pixels wide, because the page shrinks a wider diagram to fit the text column.
- Show it with a Markdown image and the class `diagram`, and give the image a text alternative that describes what the diagram shows.
- State its licence in `REUSE.toml`, because draw.io rewrites the whole file on every save and does not keep a comment.
- Draw one diagram in one file, with one page.

A script, `docs/static/diagram-zoom.js`, adds pan and zoom to every image with the class `diagram`.
It uses the [Panzoom](https://github.com/timmywil/panzoom) library, which has an MIT licence and is kept in `docs/static/`.
The script adds buttons to zoom in, zoom out, and reset, which a keyboard reaches, and a link that opens the file alone.
A reader also zooms with a pinch on a trackpad, or with the wheel while holding Ctrl, and drags a zoomed diagram to pan.
A plain turn of the wheel scrolls the page, so a diagram never stops a reader who scrolls past it.

The first pull request checked how a draw.io SVG with adaptive colours takes its light or dark form when it is shown as an image.
The check ran on 8 December 2026, with the site's theme switch set against the browser's setting.
Chrome 158 and Firefox 159 followed the site's theme switch.
WebKit 27.2, the engine of Safari, followed the browser's setting, and showed white text on a white page.
So the files are saved in their light form only, and the site shows each diagram on a white panel in both themes.

## Issues to open

The table below shows the issues this plan needs.
None is open yet, and each is drafted for review before it is filed.
The labels are from the existing set.

| Issue                                                                     | Labels                                     | Covers                                                                                                                            |
| ------------------------------------------------------------------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| Correct the out-of-date statements on the explanation pages               | `documentation`                            | Item 1 of the remaining work.                                                                                                     |
| Use the Planned warning on the user guide's pages                         | `documentation`                            | Manta's purpose, How a project works in Manta, and Users and scope each have a warning with a title of its own. It follows [PR #595](https://github.com/manta-plan/manta/pull/595). |
| Read the labels for planned text into the chat's docs index               | `backend`                                  | The change to the chat that the labels for planned text need. It follows PR #571.                                                                     |
| Write the Blocks and playbooks explanation pages                          | `documentation`, `playbooks`               | Items 3 and 6 of the remaining work.                                                                                                                         |
| Write the Data explanation pages                                          | `documentation`                            | Items 3 and 4 of the remaining work.                                                                                                                         |
| Rearrange the Platform explanation pages                                  | `documentation`, `backend`, `frontend`     | Item 5 of the remaining work.                                                                                                                         |
| Rewrite Deployment for the places Manta runs today                        | `documentation`, `deployment`              | Item 2 of the remaining work. Trust boundaries has issue #71.                                                                                           |
| Write Technology choices                                                  | `documentation`                            | Item 7 of the remaining work.                                                                                                                         |
| How-to: write a block and run a playbook on your laptop                   | `documentation`, `playbooks`               | A guide in `docs/howto/` that needs no part of Manta but `playbook` and a playbook library.                                          |
| How-to: run a block or a playbook from a terminal                         | `documentation`, `playbooks`               | A guide for the calls that exist today, before the command of issue #122.                                                         |
| How-to: deploy Manta on a virtual machine                                 | `documentation`, `deployment`              | A guide from the test deployment section of `README.md`.                                                                          |
| Reference: the schema of a data record                                    | `documentation`                            | A page of the dimensions, properties, and attributes of today's schema.                                                           |
| Reference: the settings of a deployment                                   | `documentation`, `deployment`              | A page of every setting the backend and the session read.                                                                         |
| Pass the catalogue to a run by reference                                  | `backend`, `playbooks`, `needs discussion` | The open question on the catalogue as a flow run parameter.                                                                       |
| Report a run that waits for a worker                                      | `backend`, `needs discussion`              | The open question on a queue with no worker.                                                                                      |
| Resume a run from its last finished step                                  | `backend`, `enhancement`                   | The open question on resuming a run.                                                                                              |
| Share the block pool between tenants                                      | `deployment`, `needs discussion`           | The open question on tenants and pools.                                                                                           |

The guide for adding a playbook library waits for issue #188, and the hardening guide has issue #293.

## Steps

### Done in the first pull request

The first pull request arranges the section, so that every later page has a group to go into:

- It writes The parts of Manta, with diagrams 1, 2, and 7, and puts the reading paths on the docs home page.
- It adds the diagram files, the pan and zoom script, the three new reader tags, and the rules in `project.md` of both skills.
- It writes What Manta will become from Planned changes, and removes Planned changes.
  The planned rules on Deployment topology get a section of their own with the Planned warning.
- It moves the six older pages into their groups, and gives each one the tag of its reader.
- It renames the nav section to How Manta works, and rewrites the landing page of the section as an overview of the groups.

The pull request moves each page with its text unchanged, so that git follows the move when an open pull request edits the page.
On 9 December 2026, four open pull requests edit a moved page: [PR #466](https://github.com/manta-plan/manta/pull/466), [PR #516](https://github.com/manta-plan/manta/pull/516), [PR #523](https://github.com/manta-plan/manta/pull/523), and [PR #666](https://github.com/manta-plan/manta/pull/666).
A test merge of each one on that day found this:

- PR #516 and PR #523 share one conflict of one line, in Blocks, playbooks and the catalogue, where they edit the line above a link.
- PR #666 merges into the moved pages with no conflict.
  The link that it adds to Deployment topology then needs the path `../platform/orchestration.md`.
- PR #466 conflicts with `main` in Architecture already, apart from the move.
  The three links that it adds to Architecture and Deployment topology need new paths.

The strict build fails on a link that is missed, so the pull request that merges second corrects it.

### Remaining work

Sid: I haven't reviewed this, so implement everything above based on my comments and then update this list with what's left.

The items below are in order, with the most needed first.
Each item is one pull request, and after each one the docs are complete.
An item rewrites a page only after the open pull requests that change the page have merged.

1. Correct the out-of-date statements on the six moved pages, because the in-app chat answers from these pages.
   Two examples: Architecture describes a Prefect result storage that is no longer set, and Deployment topology states that only the local stack exists.
2. Rewrite Deployment for the places Manta runs today, a laptop and one virtual machine, with diagram 17.
   Write Trust boundaries, with diagram 20, for [issue #71](https://github.com/manta-plan/manta/issues/71), which is in the milestone of the MVP launch.
   Both follow [PR #466](https://github.com/manta-plan/manta/pull/466) and [PR #666](https://github.com/manta-plan/manta/pull/666).
3. Write Why blocks and playbooks, and Data records.
   These two pages explain why someone would use `playbook` or datarecord without Manta, and no page does so today.
4. Write The data schema, and How the web app reads a data record with diagram 12.
5. Split The backend from Architecture, redraw the services as diagram 3, and write Sign-in and access with diagram 11, and The web app.
   This item follows [PR #523](https://github.com/manta-plan/manta/pull/523) and [PR #466](https://github.com/manta-plan/manta/pull/466).
   It also removes the link from Run lifecycle to a page of another group.
6. Write Environments and playbook libraries, from the Environments and Two images sections of Deployment topology.
7. Write Technology choices.
   The author supplies the reasons for each choice.
8. Open the four issues from Open questions, and keep the six questions that stay on the page.

A group gets an `index.md` of its own when its list of pages outgrows the landing page of the section.
The optional diagrams, the pages of other kinds, and the changes to the user guide and to the chat are not in this list.
Each one has a row in [Issues to open](#issues-to-open), and is done when someone needs it.
