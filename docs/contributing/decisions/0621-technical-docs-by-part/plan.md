<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Plan for ADR 621

This plan has two parts: the work that the pull request implementing [ADR 621](../0621-technical-docs-by-part.md) leaves, and the drafts of the issues to open.
The plan folder is deleted when the last piece of that work merges, as the [ADR index](../index.md#plans-and-status) describes.

## The state of each page

The table below shows each page of the ADR and what the pull request leaves to do on it.
Paths are relative to `docs/explanation/`, and an outline is a page or a section with a "Work in progress" banner and bullet points in place of text.

| Page                                                    | State after the pull request                                                                                         |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| The parts of Manta, `parts.md`                          | Written.                                                                                                             |
| Technology choices, `technology-choices.md`             | Written. The author checks the reasons, which were drafted from the team's earlier notes.                            |
| Why blocks and playbooks, `playbooks/why.md`            | Outline. The comparison with a workflow manager has no source yet.                                                   |
| Blocks, playbooks and the catalogue                     | Moved, with its text unchanged.                                                                                      |
| Environments and playbook libraries, `playbooks/environments.md` | Two sections moved from Deployment topology. The section on how a playbook library reaches Manta is an outline. |
| Data records, `data/data-records.md`                    | Outline.                                                                                                             |
| The data schema, `data/schema.md`                       | Outline.                                                                                                             |
| How the web app reads a data record, `data/reading.md`  | Outline.                                                                                                             |
| Architecture, `platform/architecture.md`                | Two sections removed. The section on the interfaces between the parts is an outline. The run sequence is still here. |
| The backend, `platform/backend.md`                      | One section moved from Architecture. The sections on the layers, and on what the backend never does, are outlines.   |
| Orchestration with Prefect                              | Moved, with its text unchanged.                                                                                      |
| Run lifecycle, `platform/run-lifecycle.md`              | Moved. It gets the run sequence from Architecture after [PR #523](https://github.com/manta-plan/manta/pull/523) merges. |
| The web app, `platform/web-app.md`                      | Not written. It was left out in review.                                                                              |
| Sign-in and access, `platform/sign-in.md`               | Not written. It was left out in review.                                                                              |
| Deployment, `deployment/deployment.md`                  | The sections on one virtual machine, and on the path from code to a running container, are outlines.                 |
| Trust boundaries, `deployment/trust-boundaries.md`      | Outline, with the security section of Deployment topology and a section on third-party blocks as text.               |
| What Manta will become                                  | Written.                                                                                                             |
| Open questions                                          | Six questions. The other seven are issues, and four of those issues are [drafts](#issues-to-open).                    |

The table below shows the pages outside `docs/explanation/` that the reading paths lead to.

| Page                                                | Kind      | State after the pull request                                                                                  |
| --------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------- |
| Write a block and run a playbook on your laptop     | How-to    | Stub, `docs/howto/write-a-block-and-run-a-playbook.md`.                                                       |
| Run a block or a playbook from a terminal           | How-to    | Stub, `docs/howto/run-a-block-or-a-playbook-from-a-terminal.md`.                                              |
| Add a playbook library to Manta                     | How-to    | Stub, `docs/howto/add-a-playbook-library.md`. The guide waits for [issue #188](https://github.com/manta-plan/manta/issues/188). |
| The schema of a data record                         | Reference | Stub, `docs/reference/data-record/schema.md`.                                                                 |

## Diagrams

The table below shows the twenty-three diagrams, the question each answers, its form, and its state after the pull request.
A banner is a "Work in progress: diagram" warning on the page, at the place where the diagram goes.
To list the banners, run `grep -rn "Work in progress: diagram" docs`.

| No. | Diagram                             | Answers                                                                   | Reader                    | Form    | Page                                | State                                                             |
| --- | ----------------------------------- | ------------------------------------------------------------------------- | ------------------------- | ------- | ----------------------------------- | ----------------------------------------------------------------- |
| 1   | Manta among its neighbours          | Who uses Manta, and which projects and services does it rely on?          | Everyone                  | draw.io | The parts of Manta                  | Drawn.                                                            |
| 2   | The parts of Manta                  | What is Manta made of, and what is planned?                               | Everyone                  | draw.io | The parts of Manta, docs home page  | Drawn.                                                            |
| 3   | The services                        | Which processes run, and how do they talk?                                | Manta developers          | draw.io | Architecture                        | Banner above the flowchart that it replaces.                      |
| 4   | Inside the backend                  | Which service of the backend does a request reach?                        | Manta developers          | draw.io | The backend                         | Banner above the flowchart that it replaces.                      |
| 5   | Inside the web app                  | Which feature calls which route, and which one reads the data record?     | Manta developers          | draw.io | The web app                         | None, because the page is not written.                            |
| 6   | Inside a block container            | What is in a block's image, and what does it call?                        | Modelling tool developers | draw.io | Environments and playbook libraries | Banner.                                                           |
| 7   | Where a contribution goes           | Which part does a block, a playbook, a page, or a schema change go to?    | Everyone                  | draw.io | The parts of Manta                  | Drawn.                                                            |
| 8   | A study from model to results       | Which part is behind each stage of a study?                               | App users                 | draw.io | How a project works in Manta        | None. It is offered to the authors of the user guide.             |
| 9   | One run from click to result        | Which service does what, in which order?                                  | Manta developers          | Mermaid | Run lifecycle                       | It is on Architecture, and moves with the run sequence.           |
| 10  | The states of a run                 | Which states can a run and a step be in, and what moves them?             | Manta developers          | Mermaid | Run lifecycle                       | Banner.                                                           |
| 11  | Sign-in                             | How do a user and a guest get a token, and where is it checked?           | Manta developers          | Mermaid | Sign-in and access                  | None, because the page is not written.                            |
| 12  | A read from the browser             | How does a query reach a project's data?                                  | Data engineers            | Mermaid | How the web app reads a data record | Banner.                                                           |
| 13  | The concepts                        | How do a project, a scenario, a run, and a data record relate?            | App users                 | draw.io | Concepts                            | None. It is offered to the authors of the user guide.             |
| 14  | The layers of a data record         | What does each scenario and each block add?                               | Data engineers            | draw.io | Data records                        | Banner.                                                           |
| 15  | The schema                          | Which dimensions, properties, and attributes does a data record have?     | Data engineers            | draw.io | The data schema                     | Banner.                                                           |
| 16  | Manta on a laptop                   | What does the Compose stack start?                                        | Operators                 | draw.io | Deployment                          | Banner.                                                           |
| 17  | Manta on one virtual machine        | What runs where on the hosted instance, and what is open to the internet? | Operators                 | draw.io | Deployment                          | Banner.                                                           |
| 18  | Manta on Kubernetes                 | What runs in which namespace? This diagram is planned.                    | Operators                 | draw.io | Deployment                          | Banner above the flowchart that it replaces.                      |
| 19  | From code to a running container    | How does a change, or a playbook library, become an image that runs?      | Operators                 | draw.io | Deployment                          | Banner.                                                           |
| 20  | Trust boundaries                    | Whose code runs where, and what crosses each boundary?                    | Operators                 | draw.io | Trust boundaries                    | Banner.                                                           |
| 21  | The import rules                    | Which package may import which?                                           | Manta developers          | Mermaid | Architecture                        | It stays in Mermaid.                                              |
| 22  | The interfaces between the parts    | Which document or protocol does each pair of parts share?                 | Manta developers          | draw.io | Architecture                        | Banner.                                                           |
| 23  | One playbook with and without Manta | What stays the same, and what does Manta add?                             | Modelling tool developers | draw.io | Why blocks and playbooks            | Banner.                                                           |

Diagrams 3, 12, 17, and 20 are required by their pages, and so is diagram 11 if Sign-in and access is written.
The others with a banner are optional: one is drawn only when a reviewer of its page finds the page hard to follow without it, and its banner is removed otherwise.
The legend, and the rules for a draw.io file, are in `project.md` of the docs-writing skill, and [Edit a diagram](../../docs.md#edit-a-diagram) has the steps.

## Remaining work

The items below are in order, with the most needed first.
Each item is one pull request, and an item rewrites a page only after the open pull requests that change the page have merged.

1. Open the issues in [Issues to open](#issues-to-open), once each draft is reviewed.
2. Correct the out-of-date statements on the moved pages, because the in-app chat answers from these pages.
   The first issue draft below lists them.
3. Write the text of the outline sections of Deployment and of Trust boundaries, with diagrams 17 and 20.
   Trust boundaries is for [issue #71](https://github.com/manta-plan/manta/issues/71), which is in the milestone of the MVP launch.
4. Write the text of Why blocks and playbooks, and of Data records.
   These two pages explain why someone would use `playbook` or `datarecord` without Manta, and no page does so today.
5. Write the text of The data schema, and of How the web app reads a data record with diagram 12.
6. After [PR #523](https://github.com/manta-plan/manta/pull/523) merges, move the run sequence from Architecture to Run lifecycle.
   Write the text of the outline sections of The backend and Architecture, and redraw the services as diagram 3.
   Decide whether The web app and Sign-in and access are written.
7. Write the text of the outline section of Environments and playbook libraries.
8. Write the three how-to guides and the reference page that have a stub.
9. Remove the plan folder, and rewrite the design section of the ADR to describe the design as built.
   No "Work in progress" banner is left then: `grep -rn "Work in progress" docs` lists them.

Three things are not in this list, and each is done when someone needs it:

- A group gets an `index.md` of its own when its list of pages outgrows the landing page of the section.
- Diagrams 8 and 13 are offered to the authors of the user guide.
- The in-app chat answers from the explanation pages, and an outline reads as finished text in its index.
  The issue below on the chat's docs index covers the "Work in progress" banner as well.

## Issues to open

The drafts below are for review, and none is open yet.
The labels are from the existing set.
Each issue also goes on the project board, with the priority and the target date in its draft.
The target date is the due date of the milestone: 8 January 2027 for [M3: MVP Launch](https://github.com/manta-plan/manta/milestone/1), and 30 June 2027 for [M4: Feature Parity](https://github.com/manta-plan/manta/milestone/2).

Two issues that an earlier version of this plan listed are left out, because their pages were removed from the plan in review: a how-to guide for deploying Manta on a virtual machine, and a reference page for the settings of a deployment.
Technology choices is written, so it has no issue.

### Docs

#### Correct the out-of-date statements on the explanation pages

- Labels: `documentation`
- Milestone: M3: MVP Launch
- Priority: High
- Target date: 2027-01-08
- Body:

```markdown
<!-- Intent and motivation: written by the author -->

> [!NOTE]
> The following content was generated by AI and reviewed by Sid.

The explanation pages moved into their groups with their text unchanged, in the pull request of https://github.com/manta-plan/manta/pull/621. The in-app chat answers from these pages, so a statement about replaced behaviour reaches users.

Check each statement below against the code, and correct the ones that still hold. Read https://github.com/manta-plan/manta/pull/466, https://github.com/manta-plan/manta/pull/523, and https://github.com/manta-plan/manta/pull/666 first, because they edit the same pages.

- Architecture describes a Prefect result storage in three places. A step now publishes its output record as a Prefect table artifact, and no result storage is set.
- Architecture's flowchart of the running system has no datarecord session and no Caddy proxy.
- The backend's flowchart and text have four services. The backend also has services for data record stores, datarecord sessions, dashboards, the chat, and feedback.
- Architecture, Run lifecycle, and Blocks, playbooks and the catalogue say "settings" where a run has inputs and settings.
- Run lifecycle does not describe the draft run of the web app, or the check that the starting record exists in the project's storage.
- Orchestration with Prefect says that the flow runs of a deleted project stay. The backend deletes them, and refuses to delete a project with active runs.
- Deployment, under On a laptop, says that the backend runs outside Compose. Two Compose files and the hosted instance run the backend in a container.
- Blocks, playbooks and the catalogue says that a record does not yet describe the data it points at, which reads as if a data record had no schema.
- Open questions says that the block image is built when the stack starts. The hosted instance pulls it from a registry.
- Outside the explanation pages: `playbook-library/README.md` misspells the file name of one playbook, `docs/installation/blocks-and-playbooks.md` shows the output of a playbook that the example no longer runs, the repository layout in `README.md` leaves out `datarecord-session/`, and `docker/README.md` says that production deployment is not addressed.
```

#### Write the text of Deployment's outline sections

- Labels: `documentation`, `deployment`
- Milestone: M3: MVP Launch
- Priority: Medium
- Target date: 2027-01-08
- Body:

```markdown
<!-- Intent and motivation: written by the author -->

> [!NOTE]
> The following content was generated by AI and reviewed by Sid.

`docs/explanation/deployment/deployment.md` has two sections that are outlines: On one virtual machine, and From code to a running container. Write their text from the bullet points, and draw the diagram of the hosted instance (diagram 17 in the plan of ADR 621).

Trust boundaries, the other page of the group, has https://github.com/manta-plan/manta/issues/71.
```

#### Write the text of the Blocks and playbooks explanation pages

- Labels: `documentation`, `playbooks`
- Milestone: M4: Feature Parity
- Priority: Medium
- Target date: 2027-06-30
- Body:

```markdown
<!-- Intent and motivation: written by the author -->

> [!NOTE]
> The following content was generated by AI and reviewed by Sid.

Two pages in `docs/explanation/playbooks/` are outlines: `why.md` as a whole, and the section of `environments.md` on how a playbook library reaches Manta. Write their text from the bullet points.

Why blocks and playbooks still requires a comparison of a playbook with a workflow manager such as Snakemake, which no page or README has today.
```

#### Write the text of the Data explanation pages

- Labels: `documentation`
- Milestone: M4: Feature Parity
- Priority: Medium
- Target date: 2027-06-30
- Body:

```markdown
<!-- Intent and motivation: written by the author -->

> [!NOTE]
> The following content was generated by AI and reviewed by Sid.

The three pages in `docs/explanation/data/` are outlines: Data records, The data schema, and How the web app reads a data record. Write their text from the bullet points, and add the sequence diagram of a read from the browser (diagram 12 in the plan of ADR 621).

The planned section of The data schema keeps to its three statements.
```

#### Finish the Platform explanation pages

- Labels: `documentation`, `backend`, `frontend`
- Milestone: M4: Feature Parity
- Priority: Medium
- Target date: 2027-06-30
- Body:

```markdown
<!-- Intent and motivation: written by the author -->

> [!NOTE]
> The following content was generated by AI and reviewed by Sid.

- After https://github.com/manta-plan/manta/pull/523 merges, move the section A run from click to result from Architecture to Run lifecycle.
- Write the text of the outline sections: The interfaces between the parts on Architecture, and the two on The backend.
- Redraw the services as a draw.io diagram (diagram 3 in the plan of ADR 621), with the datarecord session and the proxy.
- Discuss and decide whether to write The web app, and Sign-in and access. ADR 621 lists both pages, and neither is written.
```

#### Write the how-to guides for blocks and playbooks

- Labels: `documentation`, `playbooks`
- Milestone: M4: Feature Parity
- Priority: Medium
- Target date: 2027-06-30
- Body:

```markdown
<!-- Intent and motivation: written by the author -->

> [!NOTE]
> The following content was generated by AI and reviewed by Sid.

Two guides in `docs/howto/` are stubs that describe what they will contain:

- Write a block and run a playbook on your laptop, which requires no part of Manta but `playbook` and a playbook library.
- Run a block or a playbook from a terminal, for the calls that exist today, before the command of https://github.com/manta-plan/manta/issues/122.

A third stub, Add a playbook library to Manta, waits for https://github.com/manta-plan/manta/issues/188.
```

#### Reference: the schema of a data record

- Labels: `documentation`
- Milestone: M4: Feature Parity
- Priority: Low
- Target date: 2027-06-30
- Body:

```markdown
<!-- Intent and motivation: written by the author -->

> [!NOTE]
> The following content was generated by AI and reviewed by Sid.

`docs/reference/data-record/schema.md` is a stub. Write a page of the dimensions, properties, and attributes of today's schema, generated from the code or checked against it.
```

#### Use the Planned warning on the user guide's pages

- Labels: `documentation`
- Milestone: M3: MVP Launch
- Priority: Low
- Target date: 2027-01-08
- Body:

```markdown
<!-- Intent and motivation: written by the author -->

> [!NOTE]
> The following content was generated by AI and reviewed by Sid.

Manta's purpose, How a project works in Manta, and Users and scope each have a warning about planned features with a title of its own. Give the three the title Planned, as [Label planned text](https://github.com/manta-plan/manta/blob/main/docs/contributing/docs.md#label-planned-text) describes. This follows https://github.com/manta-plan/manta/pull/595.
```

### The chat

#### Read the labels for planned and unfinished text into the chat's docs index

- Labels: `backend`
- Milestone: M3: MVP Launch
- Priority: Medium
- Target date: 2027-01-08
- Body:

```markdown
<!-- Intent and motivation: written by the author -->

> [!NOTE]
> The following content was generated by AI and reviewed by Sid.

The chat's index splits each docs page at its headings, so the chat can quote a section about a planned feature as if it described Manta today. ADR 621 labels such text in two ways: `status: planned` in the front matter of a page, and a `!!! warning "Planned"` admonition as the first block of a section.

- `manta-ingest-docs` reads both labels, and stores with each piece whether it is planned.
- When an answer uses such a piece, the chat says that the feature is planned and not in Manta today.
- A section with a `!!! warning "Work in progress"` banner is an outline. Discuss and decide whether the index leaves it out.
```

### From Open questions

#### Pass the catalogue to a run by reference

- Labels: `backend`, `playbooks`, `needs discussion`
- Milestone: M4: Feature Parity
- Priority: Low
- Target date: 2027-06-30
- Body:

```markdown
<!-- Intent and motivation: written by the author -->

> [!NOTE]
> The following content was generated by AI and reviewed by Sid.

Today the backend passes the whole catalogue to each `run-playbook` flow run, as a JSON string. That makes each run self-contained, and the catalogue that checked a playbook is the one that dispatches it. But Prefect stores the parameters of every flow run in its database and shows them in its UI, and the catalogue grows with every block.

The alternative is to pass a catalogue version and the catalogue's address in the object store, which the playbook worker fetches and caches by version. The object store suits this because every worker already reaches it, and workers never call the backend.

Building the catalogue into the runner image is the option to avoid. The backend could then check a playbook against one catalogue while the worker dispatches against an older one.
```

#### Report a run that waits for a worker

- Labels: `backend`, `needs discussion`
- Milestone: M4: Feature Parity
- Priority: Medium
- Target date: 2027-06-30
- Body:

```markdown
<!-- Intent and motivation: written by the author -->

> [!NOTE]
> The following content was generated by AI and reviewed by Sid.

A flow run queued to a pool with no worker waits as `PENDING` with no end, and nothing reports it. Prefect can raise an automation on a late run, or Manta could report how long a run has waited on the run endpoint.

Discuss and decide what the user is told.
```

#### Resume a run from its last finished step

- Labels: `backend`, `enhancement`
- Milestone: M4: Feature Parity
- Priority: Low
- Target date: 2027-06-30
- Body:

```markdown
<!-- Intent and motivation: written by the author -->

> [!NOTE]
> The following content was generated by AI and reviewed by Sid.

If the playbook worker stops during a run, the run ends as crashed and the step it was waiting for is cancelled. The user then starts a new run, which runs every step again. Running the playbook flow on a long-lived process worker makes that rare, not impossible.

Resuming is substantial work, and may pay off for capacity expansion playbooks that run for hours.
```

#### Share the block pool between tenants

- Labels: `deployment`, `needs discussion`
- Milestone: M4: Feature Parity
- Priority: Low
- Target date: 2027-06-30
- Body:

```markdown
<!-- Intent and motivation: written by the author -->

> [!NOTE]
> The following content was generated by AI and reviewed by Sid.

Every run in a deployment shares one block pool. On a hosted service, a large run of one tenant could then hold back the runs of another.

The options are a pool per tenant, a concurrency limit per tenant within a shared pool, or work queues with priorities. Prefect supports concurrency limits and prioritised work queues within one pool, which is likely enough and far simpler than many pools.

The MVP's guest access already limits the size and number of runs, so this is not needed before then.
```

### Questions that existing issues cover

Three questions left Open questions without a new issue, because issues cover them already:

- Who names a record, and who deletes it, is covered by [issue #369](https://github.com/manta-plan/manta/issues/369), [issue #366](https://github.com/manta-plan/manta/issues/366), and [issue #271](https://github.com/manta-plan/manta/issues/271).
- Whether Manta stores a run's final record is covered by [issue #370](https://github.com/manta-plan/manta/issues/370).
- What carries metrics and traces beyond Prefect is covered by [issue #116](https://github.com/manta-plan/manta/issues/116) and [issue #88](https://github.com/manta-plan/manta/issues/88).
