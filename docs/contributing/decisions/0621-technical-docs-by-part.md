<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 621: Arrange the technical docs by part of Manta

| ADR        | 621                                                                                |
| ---------- | ---------------------------------------------------------------------------------- |
| Status     | Proposed, 7 December 2026                                                          |
| Decided in | _To be filled in by the author: the issue, meeting, or PR where this was decided._ |
| Plan       | [Plan](0621-technical-docs-by-part/plan.md)                                        |

> [!NOTE]
> This ADR was drafted with AI assistance.
> The author reviews it, and writes the intent and the "Decided in" row in their own words.

## Context

Manta is built modularly, so that a contributor can work on one part without learning the others.
The technical docs do not have that property yet.
The [Architecture and design](../../explanation/index.md) section was written for "a developer who wants to understand the system before changing it".
We also need technical docs for other readers, such as security reviewers, people who deploy Manta, and funders and stakeholders who need to understand that Manta is made of semi-independent projects such as `datarecord`.

The section is the folder `docs/explanation/`, and it has four problems today:

- Its seven pages are arranged by mechanism, such as orchestration and the run lifecycle.
  So a reader who wants to write a block, or to learn what Manta is made of, reads about the backend first.
- Several subjects have no page.
  These are the data record and its schema, the web app's structure, sign-in, the trust boundaries that [issue #71](https://github.com/manta-plan/manta/issues/71) asks for, and the reasons for the earliest technology choices.
  `playbook` and [`datarecord`](https://energy-models.github.io/datarecord/) both work without Manta, and no page explains why someone would use them that way.
- The pages go out of date within weeks.
  A check on 6 December 2026 found statements about replaced behaviour on six of the seven pages.
  All of them were details that the code or a reference page already has, such as a storage prefix, a route's arguments, and a table's columns.
- What is built and what is planned are hard to tell apart.
  Much of what Manta is designed to become is not built, such as deployment on a client's own servers.
  A user of the MVP needs to read about both without confusing them.
  The in-app chat of [PR #571](https://github.com/manta-plan/manta/pull/571) answers from these pages, and its index splits each page at its headings.
  So the chat can quote a section about a planned feature as if it described Manta today.

Two constraints limit how much can change at once:

- The docs follow [Diátaxis](https://diataxis.fr), with one folder for each kind of page.
  [PR #384](https://github.com/manta-plan/manta/pull/384) added `docs/howto/`, and tags each guide with one or more of three readers: App users, Modelling tool developers, and Manta developers.
- Nineteen open pull requests change pages under `docs/`, and five of them change `docs/explanation/`.
  The user guide's pages on Manta's purpose and its users are also being revised.
  A change that moves many files at once conflicts with most of this work.

## Decision

The pages of the explanation section are arranged by part of Manta, in groups that each have one main reader.
The section is renamed from Architecture and design to How Manta works.
Six rules follow from that.

1. A group covers one part of Manta.
   Its pages need one shared page, The parts of Manta, and no other group.
2. [The parts of Manta](../../explanation/parts.md) is the one page that every reader shares.
   It needs no knowledge of code, and a reader who does not change Manta can stop there.
   [Manta's purpose](../../user-guide/purpose.md) and [Users and scope](../../user-guide/scope.md) stay in the user guide.
3. The folders of `docs/` and the sections of the site's top bar stay one for each kind of page, with one addition.
   A Roadmap section, `docs/roadmap/`, contains the pages about what is built, what is planned, and what is still open.
   The docs home page, `docs/index.md`, gets a reading path for each reader: an ordered list of links across those folders.
   Explanation pages get the reader tags that the how-to guides have, and three tags are added: Everyone, Data engineers, and Operators.
4. A page describes Manta as it is built.
   One page, What Manta will become, describes what is planned.
   On every other page, planned text is in a section of its own, with a label that a person and the chat can both read.
5. The diagrams are a named set.
   Each diagram answers one question for one reader, and all diagrams share one legend.
   A diagram is drawn in draw.io and kept as one file that is both its source and its image.
6. The team makes technical decisions with ADRs, as it does today.
   A high-level decision that other readers need to know about is also written on the page of the part it concerns.
   One page, Technology choices, summarises the decisions that were made before the team used ADRs.

This ADR is about `docs/explanation/`.
[Changes outside the explanation section](#changes-outside-the-explanation-section) lists everything it changes elsewhere.

Other options were considered:

- A nav section for each part, in place of a section for each kind of page.
  The top bar would list Blocks and playbooks, Data, Platform, and Deployment.
  Each of those sections would contain its own guides, explanation, and reference.
  A reader of one part then finds everything in one section.
  It was not chosen for three reasons.
  The How-to guides section covers every part, and the `datarecord` docs use the same sections by kind.
  Most parts also have too few pages of each kind today to fill a section.
  This ADR gives the explanation pages of each part a subfolder of their own.
  So the option stays open for the day `playbook` moves to its own repository.
- A page for each reader, such as "Manta for funders".
  The same fact then has a home on several pages, and each copy goes out of date on its own.
  A reading path contains links and no copies.
- An overview for non-technical readers on the website, [manta-plan.org](https://manta-plan.org).
  The website's repository is private, and its text is not checked against the code.
  [The parts of Manta](../../explanation/parts.md) is for these readers, and the website can link to it.
- New pages for the missing subjects, with the section's arrangement left as it is.
  Every reader still starts with the backend.
- Every diagram written in Mermaid.
  Mermaid places the boxes itself, so an overview cannot be arranged by hand or drawn to be reused in slides.
  Mermaid stays for a sequence or a set of states, where the text is the natural source.

## Design

The [plan](0621-technical-docs-by-part/plan.md) has the description of the first pull request, the state of every page and diagram, the work that is left, and the issues to open.

### Readers

The table below shows the six readers and the tag each one has.
Three of the tags came with PR #384, and this ADR adds Everyone, Data engineers, and Operators.

| Tag                       | Who                                                                           | What they need from the technical docs                                         |
| ------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Everyone                  | Funders, stakeholders, project managers, and a client's technical lead        | The parts of Manta, where each one lives, what works today, and what is planned |
| App users                 | Analysts and modellers who use the web app                                    | Which part of Manta is behind each stage of a study                            |
| Modelling tool developers | Maintainers of a modelling framework, and authors of blocks and playbooks     | Blocks and playbooks, with no backend in the picture                           |
| Data engineers            | People who work on `datarecord`, the schema, or data that goes into Manta     | The data record, its schema, and how each part reads the data                  |
| Manta developers          | Backend and frontend developers                                               | The services, their interfaces, and what one part may assume about another     |
| Operators                 | People who deploy and run Manta, and people who review its security           | Where Manta runs, what it needs, and whose code can reach what                 |

### Groups and pages

The nav section is renamed from Architecture and design to How Manta works.
"Explanation" is the Diátaxis name, and a reader who has not met Diátaxis does not know it.
"Concepts" is the usual name on other docs sites, and the user guide already has a page with that name.

The section has two pages at the root of `docs/explanation/` and four groups.
Each group is a subfolder.
The landing page of the section introduces each group, and a group gets an `index.md` of its own when its list of pages outgrows that page.

| Group                      | Folder        | Reader                    | Pages                                                                                                 |
| -------------------------- | ------------- | ------------------------- | ----------------------------------------------------------------------------------------------------- |
| Start here                 | none          | Everyone                  | The parts of Manta, Technology choices                                                                |
| Blocks and playbooks       | `playbooks/`  | Modelling tool developers | Why blocks and playbooks, Blocks, playbooks, and the catalogue, Environments and playbook libraries      |
| Data                       | `data/`       | Data engineers            | Data records, The data schema, How the web app reads a data record                                    |
| Platform                   | `platform/`   | Manta developers          | Architecture, The web app, The backend, Orchestration with Prefect, Run lifecycle, Sign-in and access |
| Deployment and security    | `deployment/` | Operators                 | Deployment, Trust boundaries                                                                          |

Eleven of the eighteen pages are new or are split from a longer page.
Sixteen of the eighteen exist after the first pull request.
Seven of those are written or moved text, and nine are wholly or partly an outline: bullet points under a "Work in progress" banner.
Two pages, The web app and Sign-in and access, are not written.
The [plan](0621-technical-docs-by-part/plan.md#the-state-of-each-page) has the state of each page.
The list below describes six of the pages:

- [The parts of Manta](../../explanation/parts.md) has one entry for each part.
  An entry describes what the part does, where its code is, whether it works without the rest of Manta, and what is built.
- [Technology choices](../../explanation/technology-choices.md) has one section for each early choice, with the alternative it replaced and what it costs.
  It covers a web app, a container for each block, Kubernetes as the planned production target, Prefect, `datarecord`, the object store, Keycloak, and one repository for all packages.
- [Why blocks and playbooks](../../explanation/playbooks/why.md) explains why someone would use `playbook` without Manta, and what Manta adds on top.
  [Data records](../../explanation/data/data-records.md) does the same for `datarecord`, and links to its docs for the rest.
- [The data schema](../../explanation/data/schema.md) describes the schema of a data record today, which follows PyPSA's data structure.
  Its planned section says only that Manta plans to move to a schema that is less tied to one framework.
- [Open questions](../../roadmap/open-questions.md) is in the Roadmap section, and keeps the questions that someone outside the team can weigh in on, such as how far Manta trusts a third-party block.
  A question about how the team builds something inside Manta becomes an issue.

### Built and planned

The Roadmap section is a section of the top bar and a folder of its own, `docs/roadmap/`, because its pages are for every reader and cover every part of Manta.
Its landing page has the table of [what the web app supports today](../../roadmap/index.md#what-the-web-app-supports-today), which is the one list of what works now.
The last column of the table describes what is planned for each stage, with a link to each issue that tracks it.
The section has two more pages, What Manta will become and Open questions.

[What Manta will become](../../roadmap/what-manta-will-become.md) describes Manta as it is designed to be, part by part.
It covers the milestones after the MVP, and each of its sections names its milestone with a link to that milestone on GitHub.
It replaces Planned changes.
It is for every reader, so it stays short, and the technical detail of a planned change is in a planned section on the page of its part.

Text that describes a planned state is labelled in two ways:

- A page that is planned as a whole has `status: planned` in its front matter.
- A planned section on any other page has a heading of its own.
  Its first block is a `!!! warning "Planned"` admonition, with a link to the section of What Manta will become that covers it.

A sentence that states a limit can also be followed by the plan that lifts it, in a sentence, a `note`, or a `warning`.
That text says "We plan …", and links the section of What Manta will become, or the planned section of the page, that has the detail.
Every limit that a plan lifts is followed by the plan or a link to it.

The chat's index splits a page at its headings, so each piece of a planned section starts with its label.
The index also splits a long section at its paragraphs, into pieces of at most 1,800 characters, and keeps the text of each piece, links included.
A plan stated after its limit is usually in the same piece as the limit, so an answer that uses the limit also has the plan and its link.
The tool that builds the index also reads the front matter, and stores with each piece whether it is planned.
When an answer uses such a piece, the chat says that the feature is planned and not in Manta today.

### Reading paths

A reading path is a short ordered list of links on the docs home page, `docs/index.md`.
The paths replace the Where to start list on that page.
The page has one path for each row of the readers table, and Manta developers get two, one for the backend and one for the frontend.
A path starts with The parts of Manta and continues with one group.
It ends with the how-to guides and the reference pages for that part.

The landing page of the section, `docs/explanation/index.md`, lists the groups and has no paths.

### Diagrams

The docs have twelve diagrams today: eleven flowcharts of services, packages, or steps, and one sequence diagram.
None shows who works on a part, the shape of the data, or where trust changes, and only one shows a planned part.
The plan lists twenty-three diagrams.
Three are drawn, and five more are required by their pages.
Two exist in Mermaid and stay as they are, two are offered to the authors of the user guide, and the other eleven are optional.
An optional diagram is drawn only when a reviewer finds its page hard to follow without it.
A "Work in progress: diagram" banner on a page states where each diagram that is not drawn goes, and what it answers.
The table below shows the eight kinds they fall into.

| A diagram by | Answers                                        | Examples                                                                  |
| ------------ | ---------------------------------------------- | ------------------------------------------------------------------------- |
| Zoom         | What is this made of?                          | Manta among its neighbours, the parts, the services, inside one service   |
| Contribution | Where does my work go, and what can I ignore?  | Where a block, a playbook, a page of the web app, or a schema change goes |
| Time         | What happens, and in what order?               | A study from model to results, one run, the states of a run, sign-in      |
| Data         | What is stored, and what shape does it have?   | The concepts, the layers of a data record, the schema                     |
| Place        | Where does it run?                             | A laptop, one virtual machine, Kubernetes, the path from code to image    |
| Trust        | Whose code runs where, and what can it reach?  | The boundaries between the browser, the platform, and a block's code      |
| Interface    | What may one part assume about another?        | The import rules, and the documents and protocols between the parts       |
| Comparison   | What changes between two situations?           | One playbook run with and without Manta                                   |

All diagrams share one legend.
Each box is coloured by what it is: a part of the platform, something the modelling community contributes, data, a service Manta uses, or a person.
A part that is planned and not built has a dashed outline and no fill.
The plan has the colours.

Eighteen of the diagrams are draw.io files, kept in `docs/static/diagrams/` with the ending `.drawio.svg`.
draw.io saves the diagram inside the SVG, so the same file opens in draw.io for editing and is shown on a page as an image.
Nothing has to be exported, and the docs build does not need draw.io.
The other five stay in Mermaid on their page: the three sequences, the states of a run, and the import rules.

A reader can pan and zoom a draw.io diagram on its page.
One script does this for every such image, with the [Panzoom](https://github.com/timmywil/panzoom) library.
It is loaded through `extra_javascript`, as the table filter of the how-to guides is.
A draw.io plugin for MkDocs is not an option, because Zensical runs no third-party MkDocs plugin.

### Rules for an explanation page

Three rules apply to every page in `docs/explanation/`, and they go into the docs-writing skill.

- After its first sentence, a page names its reader and what the reader needs to know already, and it has the reader's tag.
- A page describes what Manta does today in the present tense, and labels what is planned as [Built and planned](#built-and-planned) describes.
- A page keeps to what changes slowly: the parts, their interfaces, and the reasons.
  A detail that a reference page or the code already has, such as a route's arguments, is a link.

### Changes outside the explanation section

The table below shows every change this ADR makes or asks for outside `docs/explanation/`.
A separate issue is work that the plan lists and the first pull request does not include.

| Where                                                                                | Change                                                                                                                                                              | When                               |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `docs/index.md`                                                                      | The Where to start list becomes the reading paths, and the diagram of the parts is redrawn in draw.io.                                                              | First pull request                 |
| `mkdocs.yml`                                                                         | The nav section is renamed and gets its groups, and a Roadmap section is added. `tags_allowed` gets three tags. `extra_javascript` gets the pan and zoom script.                                    | First pull request, then each page |
| `docs/roadmap/` | A new folder and nav section, Roadmap, with a landing page, What Manta will become, and Open questions. | First pull request, then each page |
| `docs/static/`                                                                       | A folder `diagrams/` for the draw.io files, the pan and zoom script, and the Panzoom library.                                                                        | First pull request                 |
| `REUSE.toml`                                                                         | An entry for the licence of the draw.io files.                                                                                                                      | First pull request                 |
| `docs/contributing/docs.md`                                                          | Two new sections: how to edit a diagram, and how to label planned text.                                                                                             | First pull request                 |
| `.claude/skills/docs-writing/SKILL.md`, `.claude/skills/prose-writing/SKILL.md`      | The first gets the groups, the page rules, the legend, and the rules for a draw.io file. The second names six readers where it names two today, and its Voice rule links What Manta will become in place of Planned changes.                | First pull request                 |
| `docs/user-guide/`                                                                   | The table of what the web app supports today moves from `index.md` to `docs/roadmap/index.md`, and no page moves. The warnings on three pages get the same title, Planned. Two diagrams are offered to its authors: a study with the parts behind each stage, and the concepts. | Separate issue                |
| `docs/howto/`                                                                        | Three stubs: write a block and run a playbook on your laptop, run a block or a playbook from a terminal, and add a playbook library to Manta.                       | First pull request, then separate issues |
| `docs/reference/`                                                                    | One stub: the schema of a data record.                                                                                                                              | First pull request, then a separate issue |
| The chat's docs index, in the backend                                                | The tool that builds the index reads the two labels for planned text.                                                                                               | Separate issue, after PR #571      |
| `docs/user-guide/scope.md`, `docs/howto/`, `docs/reference/playbook/syntax.md`, `runner/src/runner/deploy.py` | Their links to explanation pages are updated.                                                                                              | First pull request                 |

### Order of work

The first pull request arranges the section.
It writes The parts of Manta, What Manta will become, and Technology choices, because their readers had no page and the MVP launches on 8 January 2027.
It also moves the six older pages into their groups and renames the nav section.
It adds each other page as an outline, or splits it from an older page with the text unchanged, so that the structure and the content of every page can be reviewed before the text is written.

Open pull requests change the older pages, so the first pull request moves each page with its text unchanged.
Git then follows the move when an open pull request edits a moved page.
The description of [PR #621](https://github.com/manta-plan/manta/pull/621) has the result of a test merge of each such pull request.
A later pull request rewrites a page only after the open pull requests that change the page have merged.

The text of the outlines follows, one pull request for each page or pair of pages.
The [plan](0621-technical-docs-by-part/plan.md#remaining-work) has them in order.
The corrections to out-of-date statements come first, then Deployment and Trust boundaries for the launch of the MVP.

## Consequences

A contributor to one part reads four or five pages, and none of them is about a part they do not touch.
A reader who does not change Manta has a place to start and a place to stop.
A user of the MVP has one page about what Manta will become, and the chat can tell that page from a description of Manta today.
A new page has an obvious home, because the groups have the names of the parts.

The section grows from seven pages to eighteen, in a project where six of the seven went out of date within weeks.
The third page rule is the answer to that, because it moves the kind of detail that went stale out of these pages.
A check could name the pages to read again when a pull request changes the code they describe.
It would help further, and it is not part of this decision.

A moved page gets no redirect from its old address.
Manta is not launched, and an old link in a pull request leads to a page that is still in that pull request's branch.
The pull request that moves a page updates every link to it in the repository, and the strict build fails on one it misses.

A draw.io file does not follow the rules for a hand-written figure, such as `currentColor` for its lines.
It is saved in its light form, and the dark theme shows it on a white panel.
A check on 8 December 2026 found that the engine of Safari takes the light or dark form of an image from the browser's setting, and not from the site's theme switch.
An image inside a diagram is saved into the file, so a diagram with many icons is a large file.

The chat's index needs a change to read the two labels, and the chat is not on `main` yet.
Both Claude writing skills change.

The website and the docs use different words for the same things, such as "plug-in" for a playbook library.
[The parts of Manta](../../explanation/parts.md) uses the docs' words and names the website's word once, and the website itself is outside this decision.

Revisit the arrangement when `playbook` or `playbook-library` moves to a repository of its own, because its pages then move with it.
