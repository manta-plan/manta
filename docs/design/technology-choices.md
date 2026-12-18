---
tags:
  - Everyone
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Technology choices

This page explains the main technical choices behind Manta, which alternatives were considered, and what each choice costs.
It is for everyone who is curious about Manta's design.
It assumes you have read [The parts of Manta](parts.md).
It covers the early decisions and the choices that matter to readers outside the team, such as users and stakeholders.
The development team records its more technical decisions in [architecture decision records](../contributing/decisions/index.md).

## The technology of each part

The table below shows the main technology of each part of Manta.

| Part                               | Technology                                                                                         |
| ---------------------------------- | -------------------------------------------------------------------------------------------------- |
| Web app                            | TypeScript and React                                                                               |
| Backend                            | Python 3.14, FastAPI, SQLAlchemy, and Alembic                                                      |
| Datarecord session                 | Python 3.14, FastAPI, and DuckDB                                                                   |
| `playbook` and `playbook-library`  | Python 3.12 or later, Pydantic, and pixi for the block environments                                |
| Runner                             | Python 3.12 or later and Prefect 3, which has its own database on the shared PostgreSQL server     |
| Block execution                    | A Prefect work pool of type `docker`, with one fresh container per step                            |
| Application database               | PostgreSQL                                                                                         |
| Model data                         | `datarecord` stores, which are Parquet files read through DuckDB, in an S3-compatible object store |
| Object store                       | SeaweedFS                                                                                          |
| Identity provider                  | Keycloak, over OpenID Connect                                                                      |

Every part that the team writes, except the web app, is in Python, the language that blocks are written in.

## A web app

Manta is an application that runs in a browser (a web app), so its users install nothing.

We chose a web app for three reasons:

- Organisations that hold confidential grid data need to run Manta on their own servers.
  Their staff often cannot install software on their own computers.
- A large model requires more memory and more processors than a laptop has, so the modelling has to run on a server in any case.
- A new user can try a hosted instance without any setup.

The alternative was an application that each user installs on their own computer.
It requires no server and works offline.
We rejected it because every user then needs permission to install it and a computer large enough for their model.

A web app has a cost: someone has to run an instance, with its servers, its sign-in, and its upgrades.
Open Energy Transition hosts the instance of the first public version.
[What Manta will become](../roadmap/what-manta-will-become.md#kubernetes) describes the plan for a deployment on an organisation's own servers.

## A container for each block

Each step of a run runs its block in a container of its own.
A container is an isolated process, started from a packaged set of software (an image).

We chose this for four reasons:

- Two blocks with dependencies that conflict, such as two modelling frameworks, can run in one playbook.
- The platform installs no solver and no modelling framework, so it is not tied to one framework, such as PyPSA.
- A block runs the same way on a laptop, on one server, and on a cluster.
- The memory and the processors of a block are free again when the block ends.

The alternative was to call the modelling framework from the backend, in one shared Python environment.
That is simpler to build, but it ties Manta to one framework and to one set of dependencies.

A container for each block has three costs.
Each step takes time to start its container.
A step whose output an earlier run already wrote starts no container, because Manta [reuses that output](platform/run-lifecycle.md#reusing-an-earlier-output).
Each environment requires an image that someone builds and publishes.
Data moves between two steps through the object store, not in memory.
[Environments and playbook libraries](playbooks/environments.md) explains how a block gets its image.

## Prefect

[Prefect](https://docs.prefect.io) is the open-source tool that schedules a run and keeps its state.

We chose Prefect for three reasons:

- A workflow in Prefect is plain Python, the language of the blocks and the backend.
- The same workflow runs in one process on a laptop, in Docker containers, or on Kubernetes, with no change to its code.
- Prefect already stores and shows the state and the logs of every run, so Manta doesn't have to build that itself.

We compared it with two other tools.
Dagster is built around the datasets that a workflow produces, which does not fit a tool that runs any chain of blocks.
Argo Workflows describes its workflows in YAML files and runs them only inside a Kubernetes cluster, so a developer could not run one on a laptop.

Prefect has two costs.
An instance has a Prefect server and its database to run.
Each block image contains Prefect.
[Orchestration with Prefect](platform/orchestration.md) explains how Manta uses it.

## Kubernetes as the planned production target

!!! warning "Planned"

    This section describes work that is not built yet.
    [What Manta will become](../roadmap/what-manta-will-become.md#kubernetes) lists the work it needs.

Today Manta runs with Docker Compose, on a developer's laptop and on one virtual machine for each hosted instance.
We plan to run it in production on Kubernetes, the open-source system that runs containers across a group of machines.

We chose Kubernetes for two reasons:

- An organisation can run it on its own servers or use it from any large cloud provider, so one deployment setup covers both.
- Each step of a run gets a machine's resources only while it runs, so an instance can run many scenarios at once and costs less while nothing runs, for example overnight.

Kubernetes has two costs.
A cluster requires more skill to run than one machine does.
It also leaves out high-performance computing clusters, where a scheduler starts every job.
For those, we plan [a command that runs a playbook](../roadmap/what-manta-will-become.md#a-command-that-runs-a-playbook) without running Manta.
[Deployment](deployment/deployment.md#kubernetes) describes the planned target in detail.

## `datarecord` with DuckDB

[`datarecord`](https://energy-models.github.io/datarecord/) is the open-source Python package that stores a data record: a project's model, scenarios, and results as layers of tables.
It keeps the tables as Parquet files and reads them through [DuckDB](https://duckdb.org), a database engine that runs inside another program.

We chose it for three reasons:

- Each scenario and each block adds a layer and overwrites nothing, so every result can be traced to the model and the blocks that produced it.
- A data record contains its own schema, so a record can be shared and read without Manta.
  The `playbook` package can also check, before a run starts, that the settings of each step name properties and coordinates that the record contains.
- DuckDB reads the files where they are, in the object store, and also runs in the browser.
  The web app sends queries from the browser to the user's [datarecord session](parts.md#datarecord-session), which reads the data record, so a chart comes straight from the data record.
  For many charts on the Analyse tab, the browser keeps a small table of values that the session has added up and answers changes of a filter from it, as [ADR 938](../contributing/decisions/0938-browser-tables-in-analyse.md) records.

The alternative was to keep each model and each result as a file of the modelling framework, such as a PyPSA network file.
That ties the platform to one framework.
A file also has no record of the model and the settings that it came from.

The costs are that `datarecord` is a young package, developed alongside Manta, and that another tool requires `datarecord` or DuckDB to read a data record.
[Data records](data/data-records.md) explains the design.

## An object store with an S3 interface

Manta keeps every data record in an object store: a service that stores files under names and serves them over the network.
The store has the interface of Amazon S3, which most storage services and tools support.

We chose an object store for two reasons:

- Each step of a run starts in a new container with an empty disk and reads its input from the store, so no two machines have to share a disk.
- Every cloud provider offers such a store, so a deployment can use the one it has.

The alternative was a disk that every container shares.
It is simpler on one machine, but it does not carry over to a cluster.
An object store has a cost: every read and write of model data goes over the network, even when Manta runs on one machine.

Today every instance runs [SeaweedFS](https://github.com/seaweedfs/seaweedfs) as its object store, which has an Apache licence.
We ruled out MinIO and Garage because of their AGPL licence, Ceph because it is heavy to run for a small instance, and RustFS because it was new.

## Keycloak

[Keycloak](https://www.keycloak.org) is the open-source service that signs users in (the identity provider).

We chose it because sign-in is security-critical code that we did not want to write ourselves.
Keycloak can also pass a sign-in to the identity provider that an organisation already runs, through configuration and with no change to Manta.
The alternative was to build sign-in into the backend.

Keycloak has a cost: it is a large service, with its own database on the shared PostgreSQL server.
Even a small instance has to run and configure it.
[What Manta will become](../roadmap/what-manta-will-become.md#sign-in-roles-and-audit-records) describes the planned sign-in through an organisation's own identity provider.

## One repository for all packages

The web app, the backend, the runner, the datarecord session, `playbook`, and `playbook-library` are in one repository.

We chose one repository for three reasons:

- A change that spans several parts, such as a new setting of a block and the form that shows it, is one pull request.
  Many changes are of this kind while Manta is young, so one repository speeds up development.
- The tests run the playbooks and the blocks together, so a block that changes cannot break a playbook unnoticed.
  For the same reason, a playbook does not yet have to state the version of the blocks it was written for.
- Tests keep the packages apart, so a package can move to a repository of its own later with little work.

The alternative was a repository for each package, each with versions of its own.

One repository has two costs.
A new block or a new modelling framework requires a change to Manta's repository.
No package is published with a version of its own.
We plan to move `playbook-library` to a repository of its own, as [What Manta will become](../roadmap/what-manta-will-become.md#playbook-libraries-outside-this-repository) describes.
A playbook then has to state which blocks it was written for, which is an [open question](../roadmap/open-questions.md#catalogue-versions-and-pinned-playbooks).
