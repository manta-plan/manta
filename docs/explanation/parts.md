---
tags:
  - Everyone
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# The parts of Manta

Manta is built from parts that each do one job, in three areas: the platform, blocks and playbooks, and data.
This page describes each part, where its code is, whether it works without the rest of Manta, and what is built today.
It is for everyone who wants to know what Manta is made of, and it requires no knowledge of code.
If you do not plan to change Manta, you can stop after this page.

## Manta and its surroundings

The diagram below shows who works with Manta, its three areas, and the open-source projects that each area is built on.

![Analysts and modellers run studies in a browser, operators deploy and run an instance, and modelling tool developers write blocks and playbooks. Manta has three areas: the platform, data, and blocks and playbooks. The platform is built on Prefect, Keycloak, PostgreSQL, and SeaweedFS. Data is built on datarecord and DuckDB. Blocks and playbooks are built on PyPSA and HiGHS. Docker runs the parts of Manta, and each block, in containers.](../static/diagrams/parts-neighbours.drawio.svg){ .diagram }

Three groups of people work with Manta.
Analysts and modellers run studies in a browser.
Modelling tool developers write the analyses that those studies run.
Operators deploy Manta and keep one installation of it running (an instance).
To learn more about these groups, see [Users and scope](../user-guide/scope.md).

Manta sits on top of existing open-source tools and replaces none of them.
The modelling itself happens in a tool such as [PyPSA](https://pypsa.org), with the solver [HiGHS](https://highs.dev), and Manta calls that tool only from inside a block.
So the platform never depends on one modelling tool, and a block can use another.
Currently, every block uses PyPSA, and the web app and the data records follow PyPSA's terms.
For the technology behind each part, see [Architecture](architecture.md#technologies).

## How the parts work together

The diagram below shows the parts of Manta in their three areas, and the order in which a study uses them.

![An analyst or modeller works in the web app. The web app asks the backend for projects and runs. The backend starts a run on the runner. The runner runs each block of a block library. Each block reads and saves layers of the data record. The web app reads models and results from the data record through the datarecord session. The web app, the backend, and the runner are the platform. The block library and the playbook package are the area of blocks and playbooks, which also runs without the platform. Other block libraries are planned.](../static/diagrams/parts-overview.drawio.svg){ .diagram }

A run performs its analysis as blocks chained together into something you can run (a [playbook](../user-guide/concepts.md)).
A block is one unit of work in an energy model workflow, such as optimising future capacities.

The numbers in the diagram give the order of a study:

1. A user works in the web app, in a browser.
2. The web app asks the backend for the user's projects and runs.
3. When the user starts a run, the backend checks the settings and hands the run to the runner.
4. The runner runs each block of the chosen playbook in a container of its own.
5. Each block reads the model from the project's data record, and saves its result as a new layer.
6. The web app reads models and results from the data record, through the datarecord session.

The table below shows where the code of each part is, and whether the part works without the rest of Manta.
Each folder is in the [Manta repository](https://github.com/manta-plan/manta).

| Part                                            | Code                                                                     | Without the rest of Manta                                               |
| ----------------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| [Web app](#web-app)                             | `frontend/`                                                              | The web app requires the backend and a datarecord session.              |
| [Backend](#backend)                             | `backend/`                                                               | The backend requires the runner and the services of a deployment.       |
| [Runner](#runner)                               | `runner/`                                                                | The runner requires Prefect and the container image of a block library. |
| [Datarecord session](#datarecord-session)       | `datarecord-session/`                                                    | A session requires the backend, which starts it and checks its queries. |
| [The `playbook` package](#the-playbook-package) | `playbook/`                                                              | `playbook` runs a playbook in one Python process, with no other part.   |
| [Block libraries](#block-libraries)             | `playbook-library/`                                                      | A block library requires `playbook` and its own modelling tool.         |
| [Data records](#data)                           | The [datarecord repository](https://github.com/energy-models/datarecord) | datarecord reads and writes a data record with no part of Manta.        |
| [Deployment files](#deployment-files)           | `docker/` and `scripts/deploy/`                                          | The deployment files start the other parts.                             |

## The platform

The platform is what a user sees as one application.
Its four parts work only together.

### Web app

The web app is the set of pages that a user works in, from signing in to analysing results.
It runs in the user's browser, and it gets everything it shows from the backend and from a datarecord session.
Today a user can create a project, view its model, start and follow a run, and build dashboards of the results.
For the full list by stage, see [what the web app supports today](../user-guide/index.md#what-the-web-app-supports-today).

### Backend

The backend is the service that the web app talks to.
It keeps accounts, projects, and runs, and it checks a playbook's settings before a run starts.
The backend hands each run to the runner and reads the state of the run back.
So the backend contains no modelling tool, and a long run continues while the backend restarts.

### Runner

The runner carries out a run.
It goes through the playbook in order, and runs each block in an isolated environment with the block's own software (a container).
This isolation ensures that blocks with conflicting software can run in the same playbook.
The runner schedules its work with [Prefect](https://www.prefect.io), an open-source orchestration tool, and it depends on no block library.

### Datarecord session

A datarecord session is a small service that serves one project's data to one user's browser.
The backend starts a session for a user and a project, and checks every query that the web app sends to it.
The web app only reads through a session, and a run adds its results through the blocks.

## Blocks and playbooks

This area contains the analyses that Manta runs, and both of its parts work without the platform.
So a modelling tool developer can write and test a block on a laptop, with no service running.
For more detail on blocks and playbooks, see [Playbooks and blocks](../user-guide/playbooks.md).

### The `playbook` package

`playbook` is the Python package that defines what a block and a playbook are.
It checks a playbook before anything runs, and it can run a whole playbook in one Python process.
The backend checks a run with the same package, so the check is the same on a laptop and in Manta.
`playbook` contains no block of its own and depends on no other part of Manta.

### Block libraries

A block library is a Python package of blocks and playbooks, with the modelling tool that its blocks use.
`playbook-library` is the block library included in Manta.
Its blocks answer two planning questions with PyPSA: what to build and when (capacity expansion), and how the system runs hour by hour (dispatch).
Currently, Manta runs the blocks of `playbook-library` only, so a new block is a change to that library.
[Planned parts](#planned-parts) has the plan for other block libraries.

## Data

A data record is the store in which Manta keeps a project's model, scenarios, and results as layers of tables.
The input model is the first layer, and each block of a run adds a layer with its result.
Manta overwrites no layer, so you can trace every result back to the model and the blocks that produced it.
[Concepts](../user-guide/concepts.md) defines the term for a user of the web app.

Manta stores each data record with [datarecord](https://energy-models.github.io/datarecord/), an open-source Python package with a repository and documentation of its own.
datarecord works without Manta: a modeller can keep the variants of a dataset with it, and read them with pandas, DuckDB, or PyPSA.
Currently, the tables of a data record in Manta follow the data structure of PyPSA.
[Planned parts](#planned-parts) has the plan for the schema.

## Deployment files

The deployment files describe which parts start on a machine, and how they connect to each other and to the services in the first diagram.
Today they are Docker Compose files, which start Manta on a laptop or on one virtual machine.
A GitHub workflow builds a container image of each part, and deploys the images to a virtual machine on Google Cloud.
For more detail, see [Deployment topology](deployment.md).

## Where a contribution goes

The diagram below shows which part each kind of contributor works in.

![A modelling tool developer changes a block or a playbook in the block library, and what a block or a playbook may declare in the playbook package. A data engineer changes how a data record is stored in datarecord, and the views that the web app queries in the datarecord session. A frontend developer changes a page or a chart in the web app. A backend developer changes a route or a check in the backend, and how a run is scheduled in the runner. An operator changes where and how Manta runs in the deployment files.](../static/diagrams/parts-contributions.drawio.svg){ .diagram }

Each part has its own folder, its own tests, and its own guide, so a contributor to one part can leave the others alone.
Tests in the repository keep it that way: they fail if `playbook` or a block library imports code of the platform.
[Architecture](architecture.md#the-packages-and-their-dependencies) lists these rules.

The table below shows the guide to read before you change each part.

| To change                          | Read                                                                        |
| ---------------------------------- | --------------------------------------------------------------------------- |
| A block, a playbook, or `playbook` | [playbook and playbook-library](../contributing/playbook.md)                |
| How a data record is stored        | The [datarecord documentation](https://energy-models.github.io/datarecord/) |
| The datarecord session             | [datarecord-session](../contributing/datarecord-session.md)                 |
| The web app                        | [Frontend](../contributing/frontend.md)                                     |
| The backend                        | [Backend](../contributing/backend.md)                                       |
| The runner                         | [runner](../contributing/runner.md)                                         |
| A deployment                       | [Test deployment](../contributing/test-deployment.md)                       |

## Planned parts

!!! warning "Planned"

    This section describes work that is not built yet.
    [Planned changes](planned-changes.md) has the detail, and the [milestones](https://github.com/manta-plan/manta/milestones) track the work.

- We plan for a block library to live in a repository of its own.
  A new block or a new modelling tool then requires no change to Manta.
  [Issue #188](https://github.com/manta-plan/manta/issues/188) tracks this work.
- We plan to publish `playbook` as a package, with a command that runs a playbook from a terminal.
  [Issue #122](https://github.com/manta-plan/manta/issues/122) tracks the command.
- We plan to move to a schema for data records that is less tied to one modelling framework.
- We plan to add the stages of a study that the web app does not support yet, such as defining a scenario.
- We plan to deploy Manta on Kubernetes, and on an organisation's own servers.

## Where to read next

With these parts in mind, you can tell which part a question or a change belongs to, and which parts it leaves alone.
To continue, pick your [reading path](../index.md#where-to-start) on the docs home page.
