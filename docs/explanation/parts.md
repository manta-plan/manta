---
tags:
  - Everyone
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# The parts of Manta

Manta is built as a combination of modular parts, each with one job.
This has two benefits.
First, other projects can reuse some of the foundations.
For example, another tool can run playbooks with the `playbook` package, or maintain its data with `datarecord`, without adopting the rest of Manta.
Second, a contributor can work on the part that matches their expertise, without learning how the whole system works.

The parts are in three areas: the platform, blocks and playbooks, and data.
This page describes each part, where its code is, what it depends on, and what is built today.
It is for everyone who wants to know what Manta is made of.

## Manta and its surroundings

The diagram below shows who works with Manta, its three areas, and the open-source projects that each area is built on.

![Analysts and modellers run studies in a browser. Operators deploy and run an instance. Modelling tool developers write blocks and playbooks. Manta has three areas: the platform, data, and blocks and playbooks. The platform is built on Prefect, Keycloak, PostgreSQL, and SeaweedFS. Data is built on datarecord and DuckDB. Blocks and playbooks are built on a modelling framework, such as PyPSA, and a solver, such as HiGHS or a proprietary solver. Docker runs the parts of Manta, and each block, in containers. Kubernetes is planned to run them.](../static/diagrams/parts-neighbours.drawio.svg){ .diagram }

Three groups of people work with Manta.
Analysts and modellers run studies in a browser.
Modelling tool developers write the analyses that those studies run.
Operators deploy Manta and keep one installation of it running (an instance).
To learn more about these groups, see [Users and scope](../user-guide/scope.md).

Manta sits on top of existing open-source tools; it does not replace or rebuild them.
The modelling itself happens in a tool such as [PyPSA](https://pypsa.org), with a solver like [HiGHS](https://highs.dev).
Manta calls that tool inside a block in a container.
Because the tool runs inside the block, the platform depends on no modelling tool.
Currently, every block uses PyPSA.
The web app and the data records follow a schema like PyPSA's.
We plan to add blocks that use [other modelling tools](../roadmap/what-manta-will-become.md#other-modelling-frameworks).
For the technology behind each part, see [Technology choices](technology-choices.md).

## How the parts work together

The diagram below shows the parts of Manta in their three areas and the order in which a study uses them.

![An analyst or modeller uses the web app. The web app and the backend ask each other for projects and runs. The backend starts and follows a run on the runner. The runner runs each block of a playbook, and a playbook library supplies the blocks. Each block reads and saves layers of the data record. The web app reads models and results from the data record through the datarecord session. The backend keeps track of the revisions of the data record. The web app, the backend, the runner, and the datarecord session are the platform. A playbook, the playbook library, and the playbook package are the area of blocks and playbooks, which also runs without the platform. Other playbook libraries are planned.](../static/diagrams/parts-overview.drawio.svg){ .diagram }

A run performs its analysis as blocks chained together into something you can run (a [playbook](../user-guide/concepts.md)).
A block is one unit of work in an energy model workflow, such as optimising future capacities.

The numbers in the diagram give the order of a study:

1. An analyst or modeller uses the web app in a browser.
2. The web app asks the backend for the user's projects and runs.
3. When the user starts a run, the backend checks its inputs and settings, hands the run to the runner, and follows it until it ends.
4. The runner runs each block of the chosen playbook in a container of its own.
5. Each block reads the model from the project's data record and saves its result as a new layer.
6. The web app reads models and results from the data record, through the datarecord session.

Outside these steps, the backend starts each user's datarecord session and keeps track of the revisions of each data record.

The table below shows where the code of each part is and what the part depends on in the rest of Manta.
Each folder is in the [Manta repository](https://github.com/manta-plan/manta).

| Part                                            | Code                                                                     | Dependencies                                               |
| ----------------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| [Web app](#web-app)                             | `frontend/`                                                              | The web app requires the backend and a datarecord session.              |
| [Backend](#backend)                             | `backend/`                                                               | The backend requires the runner and the services of a deployment.       |
| [Runner](#runner)                               | `runner/`                                                                | The runner requires Prefect and the container image of a playbook library. |
| [Datarecord session](#datarecord-session)       | `datarecord-session/`                                                    | A session requires the backend, which starts it and checks its queries. |
| [The `playbook` package](#the-playbook-package) | `playbook/`                                                              | `playbook` runs a playbook in one Python process, with no other part.   |
| [Playbook library](#playbook-library)           | `playbook-library/`                                                      | A playbook library requires `playbook` and its own modelling tool. You can [write new blocks and playbooks](../howto/prepare-for-manta.md#split-your-workflow-into-blocks) with `playbook-library` as your example.         |
| [Data records](#data)                           | The [`datarecord` repository](https://github.com/energy-models/datarecord) | `datarecord` reads and writes a data record with no dependency on Manta, so your own tool can [adopt it](../howto/prepare-for-manta.md#convert-your-model-to-data-records-and-back).        |
| [Deployment files](#deployment-files)           | `docker/` and `scripts/deploy/`                                          | The deployment files start every other part, so they depend on all of them.                             |

## The platform

The platform is what a user sees as one application.
Its four parts work only together.

### Web app

The web app is the set of pages that a user works in, from signing in to analysing results.
It runs in the user's browser and gets everything it shows from the backend and from a datarecord session.
Today a user can create a project, view its model, start and follow a run, and build dashboards of the results.
For the full list by stage, see [what the web app supports today](../roadmap/index.md#what-the-web-app-supports-today).

### Backend

The backend is the service that the web app talks to.
It keeps accounts, projects, and runs.
The backend hands each run to the runner and reads the state of the run back.
This handover means that the backend depends on no modelling tool and that a long run continues while the backend restarts.
We plan to add more application logic to the backend, such as collaboration and [access by role](../roadmap/what-manta-will-become.md#sign-in-roles-and-audit-records).

### Runner

The runner is the service that carries out a run.
It goes through the playbook in order and runs each block in an isolated environment with the block's own software (a container).
This isolation ensures that blocks with conflicting software can run in the same playbook.
The runner schedules its work with [Prefect](https://www.prefect.io), an open-source orchestration tool, and is designed to work with any playbook library.

### Datarecord session

A datarecord session is a small service that serves one project's [data record](#data) to one user's browser.
The backend starts a session for a user and a project.
It checks every query that the web app sends to the session.
The web app reads through a session.
When a user saves a draft scenario to the project, the backend commits it through the session.
A run adds its results through the blocks.

## Blocks and playbooks

This area contains the analyses that Manta runs.
Both of its parts work without the platform.
So a modelling tool developer can write and test a block on a laptop, without running all of Manta.
For more details on blocks and playbooks, see [Playbooks and blocks](../user-guide/playbooks.md).

### The `playbook` package

`playbook` is the Python package that defines what a block and a playbook are.
It checks a playbook before anything runs and can run a whole playbook in one Python process.
The backend checks a run with the same package, so the check is the same on a laptop and in Manta.
`playbook` contains no block of its own and depends on no other part of Manta.

### Playbook library

A playbook library is a Python package of blocks and playbooks, with the modelling tool that its blocks use.
`playbook-library` is the playbook library included in Manta.
Currently, it has blocks that answer two planning questions with PyPSA: what to build and when (capacity expansion) and how the system runs hour by hour (dispatch).
[Planned parts](#planned-parts) has the plan for running other playbook libraries with Manta.

## Data

A data record is the store in which Manta keeps a project's model, scenarios, and results as layers of tables.
The input model is the first layer.
Each block of a run adds a layer with its result.
Manta overwrites no layer, so you can trace every result back to the model and the blocks that produced it.
[Concepts](../user-guide/concepts.md) defines the term for a user of the web app.

Manta stores each data record with [`datarecord`](https://energy-models.github.io/datarecord/), an open-source Python package with a repository and documentation of its own.
`datarecord` works without Manta: a modeller can keep the variants of a dataset with it and read them with pandas, DuckDB, or PyPSA.
Currently, the tables of a data record in Manta follow the data structure of PyPSA.
[Planned parts](#planned-parts) has the plan for the schema.
The web app reads a data record through the [datarecord session](#datarecord-session), a part of the platform.

## Deployment files

With the deployment files, an operator starts an instance of Manta on a developer's laptop, or in the cloud for the beta of the MVP.
Today they are Docker Compose files, GitHub workflows, and deployment scripts.
We plan to deploy Manta with Kubernetes for the v1 release, so that an instance can grow with its load, in the cloud and on an organisation's own servers.
For more detail, see [Deployment](deployment/deployment.md).

## Where a contribution goes

The diagram below shows which part each kind of contributor works in.

![A modelling tool developer changes a block or a playbook in the playbook library and what a block or a playbook may declare in the playbook package. A data engineer changes how a data record is stored in datarecord and the views that the web app queries in the datarecord session. A frontend developer changes a page or a chart in the web app. A backend developer changes a route or a check in the backend and how a run is scheduled in the runner. An operator changes where and how Manta runs in the deployment files.](../static/diagrams/parts-contributions.drawio.svg){ .diagram }

Each part has its own folder, its own tests, and its own guide, so a contributor to one part doesn't need to understand the others.
Tests in the repository keep it that way: they fail if `playbook` or a playbook library imports code of the platform.
[Architecture](platform/architecture.md#the-packages-and-their-dependencies) lists these rules.

The table below shows the guide to read before you change each part.

| To change                          | Read                                                                        |
| ---------------------------------- | --------------------------------------------------------------------------- |
| A block, a playbook, or `playbook` | [playbook and playbook-library](../contributing/playbook.md)                |
| How a data record is stored        | The [`datarecord` documentation](https://energy-models.github.io/datarecord/) |
| The datarecord session             | [datarecord-session](../contributing/datarecord-session.md)                 |
| The web app                        | [Frontend](../contributing/frontend.md)                                     |
| The backend                        | [Backend](../contributing/backend.md)                                       |
| The runner                         | [runner](../contributing/runner.md)                                         |
| A deployment                       | [Test deployment](../contributing/test-deployment.md)                       |

## Planned parts

!!! warning "Planned"

    This section describes work that is not built yet.
    Our [website](https://manta-plan.org/#roadmap) has our high-level roadmap.
    [What Manta will become](../roadmap/what-manta-will-become.md) has the detail.
    The [milestones](https://github.com/manta-plan/manta/milestones) track the work.

- We plan for a playbook library to live in a repository of its own.
  A new block or a new modelling tool then requires no change to Manta.
  [Issue #188](https://github.com/manta-plan/manta/issues/188) tracks this work.
- We plan to publish `playbook` as a package, with a command that runs a playbook from a terminal.
  [Issue #122](https://github.com/manta-plan/manta/issues/122) tracks the command.
- We plan to move to a schema for data records that is less tied to one modelling framework.
- We plan to deploy Manta on Kubernetes and on an organisation's own servers.

## Where to read next

You can now tell which part of Manta a question or a contribution concerns.
To continue, pick your [reading path](../index.md#where-to-start) on the docs home page.
