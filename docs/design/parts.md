---
tags:
  - Everyone
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# The parts of Manta

Manta is built from modular parts, each with one job, for two reasons.
Other projects can reuse some of the parts: another tool can run its analyses with the `playbook` package, or maintain its data with `datarecord`, without adopting the rest of Manta.
A contributor can work on the part that matches their expertise, without learning how the whole system works.

This page describes each part, where its code is, what it depends on, and what is built today.
It is for everyone who wants to know what Manta is made of and requires no knowledge of code.

The parts are in three areas: the platform, blocks and playbooks, and data.
The platform is the web application that a user works in and the services behind it.
A block is one unit of work in an energy model workflow, such as optimising future capacities.
A playbook is blocks chained together into something you can run.
Data is each project's model, scenarios, and results, which Manta keeps in one store (a [data record](#data)).

## Manta and its surroundings

The diagram below shows who works with Manta, its three areas, and the open-source projects that each area is built on.

![Analysts and modellers run studies in a browser. Administrators deploy and run an instance. Modelling tool developers write blocks and playbooks. Manta has three areas: the platform, data, and blocks and playbooks. The platform is built on Prefect, Keycloak, PostgreSQL, and SeaweedFS. Data is built on datarecord and DuckDB. Blocks and playbooks are built on a modelling framework, such as PyPSA, and a solver, such as HiGHS or a proprietary solver. Docker runs the parts of Manta, and each block, in containers. Kubernetes is planned to run them.](../static/diagrams/parts-neighbours.drawio.svg){ .diagram }

Three groups of people work with Manta.
Analysts and modellers run studies in a browser.
Modelling tool developers write the analyses that those studies run.
Administrators deploy Manta and keep one installation of it running (an instance).
To learn more about who Manta is built for, see [Users and scope](../user-guide/scope.md#who-uses-manta).

Manta is built on existing open-source tools; it does not replace or rebuild them.
The modelling itself happens in a modelling framework such as [PyPSA](https://pypsa.org), with a solver such as [HiGHS](https://highs.dev).
Manta calls the framework inside a block, which runs in a container.
Because the framework runs inside the block, the platform depends on no modelling framework.
Currently, every block uses PyPSA.
The web app and the data records follow the data schema of PyPSA.
We plan to add blocks that use [other modelling frameworks](../roadmap/what-manta-will-become.md#other-modelling-frameworks).
For the technology behind each part, see [Technology choices](technology-choices.md).

## How the parts work together

The diagram below shows the parts of Manta in their three areas and the order in which a study uses them.

![An analyst or modeller uses the web app. The web app asks the backend for projects and runs. The backend starts and follows a run on the runner. The runner runs each block of a playbook, and a playbook library supplies the blocks. Each block reads and saves layers of the data record. The web app reads models and results from the data record through the datarecord session. The backend keeps track of the revisions of the data record. The web app, the backend, the runner, and the datarecord session are the platform. A playbook, the playbook library, and the playbook package are the area of blocks and playbooks, which also runs without the platform. Other playbook libraries are planned.](../static/diagrams/parts-overview.drawio.svg){ .diagram }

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
| [Backend](#backend)                             | `backend/`                                                               | The backend requires the runner, `playbook`, a playbook library, and the services that a deployment starts, such as the database. |
| [Runner](#runner)                               | `runner/`                                                                | The runner requires `playbook`, Prefect, and the container image of a playbook library. |
| [Datarecord session](#datarecord-session)       | `datarecord-session/`                                                    | A session requires the backend, which starts it and checks who sends each query. |
| [The `playbook` package](#the-playbook-package) | `playbook/`                                                              | `playbook` runs a playbook in one Python process, with no other part.   |
| [Playbook library](#playbook-library)           | `playbook-library/`                                                      | A playbook library requires `playbook` and its own modelling tool. You can [write new blocks and playbooks](../howto/prepare-for-manta.md#split-your-workflow-into-blocks) with `playbook-library` as your example.         |
| [Data records](#data)                           | The [`datarecord` repository](https://github.com/energy-models/datarecord) | `datarecord` reads and writes a data record with no dependency on Manta, so your own tool can [adopt it](../howto/prepare-for-manta.md#convert-your-model-to-data-records-and-back).        |
| [Deployment files](#deployment-files)           | `docker/`, `scripts/deploy/`, and the deployment workflows in `.github/workflows/` | The deployment files start every other part, so they depend on all of them.                             |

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
This handover means that the backend depends on no modelling framework and that a long run continues while the backend restarts.
We plan to add more application logic to the backend, such as shared projects and [access by role](../roadmap/what-manta-will-become.md#sign-in-roles-and-audit-records).

### Runner

The runner is the service that carries out a run.
It goes through the playbook in order and runs each block in an isolated environment with the block's own software (a container).
This isolation ensures that blocks with conflicting software can run in the same playbook.
The runner schedules its work with [Prefect](https://www.prefect.io), an open-source orchestration tool, and is designed to work with any playbook library.

### Datarecord session

A datarecord session is a small service that serves one project's [data record](#data) to one user's browser.
The backend starts a session for a user and a project.
The web app reads the data record by sending queries to the session, which accepts only queries that read.
The backend checks that each query comes from the owner of the project.
When a user saves a draft scenario to the project, the backend commits it through the session.
The blocks of a run save their results to the data record without a session.

## Blocks and playbooks

This area contains the analyses that Manta runs.
Both of its parts work without the platform, so a modelling tool developer can write and test a block on a laptop without running Manta.
For more details on blocks and playbooks, see [Playbooks and blocks](../user-guide/playbooks.md).

### The `playbook` package

`playbook` is the Python package that defines what a block and a playbook are.
It checks a playbook before anything runs and can run a whole playbook in one Python process.
The backend checks a run with the same package, so the check is the same on a laptop and in Manta.
`playbook` contains no block of its own and depends on no other part of Manta.

### Playbook library

A playbook library is a Python package of blocks and playbooks, with the modelling tool that its blocks use.
`playbook-library` is the playbook library included in Manta and currently the only one.
It has blocks that answer two planning questions with PyPSA: what to build and when (capacity expansion) and how the system runs hour by hour (dispatch).
[Planned parts](#planned-parts) has the plan for running other playbook libraries with Manta.

## Data

A data record is the store in which Manta keeps a project's model, scenarios, and results as layers of tables.
The input model is the first layer.
Each block of a run adds a layer with its result.
Manta overwrites no layer, so you can trace every result back to the model and the blocks that produced it.
[Concepts](../user-guide/concepts.md#data-record) defines the term for a user of the web app.

Manta stores each data record with [`datarecord`](https://energy-models.github.io/datarecord/), an open-source Python package with a repository and documentation of its own.
`datarecord` works without Manta: a modeller can keep the variants of a dataset with it and read them with pandas, DuckDB, or PyPSA.
Currently, the tables of a data record in Manta follow the data structure of PyPSA.
[Planned parts](#planned-parts) has the plan for the schema.
The web app reads a data record through the [datarecord session](#datarecord-session), a part of the platform.

## Deployment files

An administrator starts an instance of Manta with the deployment files.
Currently, they are Docker Compose files, GitHub workflows, and deployment scripts.
They start Manta on a developer's laptop and on one virtual machine in the cloud for each hosted instance.
We plan to deploy Manta with [Kubernetes](../roadmap/what-manta-will-become.md#kubernetes), in the cloud and on an organisation's own servers.
For more detail, see [Deployment](deployment/deployment.md).

## Where a contribution goes

The diagram below shows which part each kind of contributor works in.

![A modelling tool developer changes a block or a playbook in the playbook library and the rules for defining them in the playbook package. A data engineer changes how a data record is stored in datarecord and the views that the web app queries in the datarecord session. A frontend developer changes a page or a chart in the web app. A backend developer changes a route or a check in the backend and how a run is scheduled in the runner. An administrator changes where and how Manta runs in the deployment files.](../static/diagrams/parts-contributions.drawio.svg){ .diagram }

Each part has its own folder, its own tests, and its own guide, so a contributor to one part doesn't need to understand the others.
Tests in the repository keep the parts separate.
They fail if `playbook` or a playbook library imports the backend or Prefect, or if the runner imports the backend or a playbook library.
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
  A new block or a new modelling framework then requires no change to Manta.
  [What Manta will become](../roadmap/what-manta-will-become.md#playbook-libraries-outside-this-repository) lists the work it needs.
- We plan to publish `playbook` as a package, with a command that runs a playbook from a terminal.
  [Issue #122](https://github.com/manta-plan/manta/issues/122) tracks the command.
- We plan to move to a schema for data records that is less tied to one modelling framework.
- We plan to deploy Manta on Kubernetes and on an organisation's own servers.

## Where to read next

You can now tell which part of Manta a question or a contribution concerns.
To continue, pick your [reading path](../index.md#where-to-start) on the docs home page.
