---
tags:
  - Everyone
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Technology choices

This page explains the main technical choices behind Manta, which alternatives were considered, and what the choice costs.
It is for everyone who is curious about Manta's design, and it assumes you have read [The parts of Manta](parts.md).
This page lists the initial decisions and ongoing high-level choices relevant to an external audience (like users or stakeholders); the development team records decisions at a more technical level in [architecture decision records](../contributing/decisions/index.md).

## The technology of each part

The table below shows the main technology of each part of Manta.

| Part                 | Technology                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------ |
| Web app              | TypeScript and React                                                                             |
| Backend              | Python 3.14, FastAPI, SQLAlchemy and Alembic                                                     |
| Modelling packages   | Python 3.12 or later, Pydantic, and pixi for the block environments                              |
| Orchestration        | Prefect 3, with its own database on the shared Postgres server                                   |
| Block execution      | A Prefect work pool of type `docker`, with one fresh container per step                          |
| Application database | PostgreSQL                                                                                       |
| Model data           | `datarecord` stores, which are Parquet files read through DuckDB, in an S3-compatible object store |
| Object store         | SeaweedFS                                                                                        |
| Identity provider    | Keycloak, over OpenID Connect                                                                    |

Every part except the web app is Python, to align with the language blocks are defined and written in.

## A web app

Manta is an application that runs in a browser (a web app), and its users install nothing.

We chose a web app for three reasons:

- Organisations that hold confidential grid data need to run Manta on their own servers, and their staff often cannot install software on their own computers.
- A large model requires more memory and more processors than a laptop has, so the modelling has to run on a server in any case.
- A new user can try a hosted instance without any setup.

The alternative was an application that each user installs on their own computer.
It requires no server, and it works offline.
We did not choose it because every user then needs permission to install it, and a computer large enough for their model.

A web app has a cost: someone has to run an instance, with its servers, its sign-in, and its upgrades.
Open Energy Transition hosts the instance of the first public version, and [What Manta will become](roadmap/what-manta-will-become.md#kubernetes) describes the plan for how an organisation can deploy Manta on their own servers.

## A container for each block

Each block of a run runs in a container of its own.
A container is an isolated process, started from a packaged set of software (an image).

We chose this for four reasons:

- Two blocks with dependencies that conflict, such as two modelling frameworks, can run in one playbook.
- The platform installs no solver and no modelling framework, so it is not tied to e.g. PyPSA.
- A block runs the same way on a laptop, on one server, and on a cluster.
- The memory and the processors of a block are free again when the block ends.

The alternative was to call the modelling framework from the backend, in one shared Python environment.
That is simpler to build, but it ties Manta to one framework and to one set of dependencies.

The costs are the time to start a container for each step, and an image to build and publish for each environment.
Data also moves between two steps through the object store, and not in memory.
[Environments and playbook libraries](playbooks/environments.md) explains how a block gets its image.

## Prefect

[Prefect](https://docs.prefect.io) is the open-source tool that schedules a run and keeps its state.

We chose Prefect for three reasons:

- A workflow in Prefect is plain Python, the language of the blocks and the backend.
- The same workflow runs in one process on a laptop, in Docker containers, or on Kubernetes, and the code stays the same.
- Prefect has a asystem and an interface for the state and the logs of every run, so Manta doesn't need to reinvent the wheel.

We compared it with two other tools.
Dagster is built around the datasets that a workflow produces, which fits a tool that runs any chain of blocks badly.
Argo Workflows runs only inside a Kubernetes cluster, and its workflows are YAML files, so a developer could not run one on a laptop.

Prefect has a cost: an instance has a Prefect server and its database to run, and each block image contains Prefect.
[Orchestration with Prefect](platform/orchestration.md) explains how Manta uses it.

## Kubernetes as the planned production target

!!! warning "Planned"

    This section describes work that is not built yet.
    [What Manta will become](roadmap/what-manta-will-become.md#kubernetes) lists the work it needs.

Today Manta runs with Docker Compose, on a developer's laptop and on the single virtual machine that hosts the MVP for beta testing.
We plan to run it in production on Kubernetes, the open-source system that runs containers across a group of machines.

We chose Kubernetes for two reasons:

- Every large cloud provider offers it, and an organisation can run it on its own servers, so one deployment setup covers both.
- Each step of a run gets a machine's resources only while it runs, so an instance can run many scenarios at once when needed and can cost less when nothing is running overnight.

Kubernetes has two costs.
A cluster requires more skill to run than one machine does.
It also leaves out high-performance computing clusters, where a scheduler starts every job.
For those, we plan [a command that runs a playbook](roadmap/what-manta-will-become.md#a-command-that-runs-a-playbook) without running Manta.
[Deployment](deployment/deployment.md#kubernetes) describes the planned target in detail.

## `datarecord` with DuckDB

[`datarecord`](https://energy-models.github.io/datarecord/) is the open-source Python package that stores a data record: a project's model, scenarios, and results as layers of tables.
It keeps the tables as Parquet files and reads them through [DuckDB](https://duckdb.org), a database engine that runs inside another program.

We chose it for three reasons:

- Each scenario and each block adds a layer and overwrites nothing, so every result can be traced to the model and the blocks that produced it.
- A data record contains its own schema, so a record can be shared and read without Manta.
  It also means we can check whether a record contains the dimensions and attributes a playbook needs before running it, to catch potential errors early.
- DuckDB queries the files where they are, on a server and in the browser, so the web app charts a result straight from the data record.

The alternative was to keep each model and each result as a file of the modelling framework, such as a PyPSA network file.
That ties the platform to one framework, and a file has no record of the model and the settings that it came from.

The costs are that `datarecord` is a young package, developed alongside Manta, and that another tool requires `datarecord` or DuckDB to read a data record.
[Data records](data/data-records.md) explains the design.

## An object store with an S3 interface

Manta keeps every data record in an object store: a service that stores files under names and serves them over the network.
The store has the interface of Amazon S3, which most storage services and tools support.

We chose an object store for two reasons:

- Each step of a run starts in a new container with an empty disk, and reads its input from the store, so no two machines share a disk.
- Every cloud provider offers such a store, so a deployment can use the one it has.

Today every instance runs [SeaweedFS](https://github.com/seaweedfs/seaweedfs) as its object store, which has an Apache licence.
We ruled out MinIO and Garage because of their AGPL licence, Ceph because it is heavy to run for a small instance, and RustFS because it was new.

The alternative was a disk that every container shares.
It is simpler on one machine, and it does not carry over to a cluster.
An object store has a cost: every read and write of model data goes over the network, even if Manta is run on a single machine.

## Keycloak

[Keycloak](https://www.keycloak.org) is the open-source service that signs users in (the identity provider).

We chose it because sign-in is security-critical code that we did not want to write ourselves.
Keycloak can also pass a sign-in to the identity provider that an organisation already runs, through configuration and with no change to Manta.
The alternative was to build sign-in into the backend.

Keycloak has a cost: it is a large service with a database of its own, and a small instance has to run and configure it.
[What Manta will become](roadmap/what-manta-will-become.md#sign-in-roles-and-audit-records) describes the planned sign-in through an organisation's own identity provider.

## One repository for all packages

The web app, the backend, the runner, the datarecord session, `playbook`, and `playbook-library` are in one repository.

We chose one repository for three reasons:

- A change that spans several parts, such as a new setting of a block and the form that shows it, is one pull request.
  In the early stages of development, many changes are of this nature, and having a monorepo speeds up development.
- The tests run the playbooks and the blocks together, so a block that changes cannot break a playbook unnoticed.
  For the same reason, a playbook does not yet have to state the version of the blocks it was written for.
- Tests keep the packages apart, so a package can move to a repository of its own later with little work.

The alternative was a repository for each package, each with versions of its own.

One repository has a cost: a new block or a new modelling framework requires a change to Manta's repository, and no package has a version of its own.
We plan to move `playbook-library` to a repository of its own, as [What Manta will become](roadmap/what-manta-will-become.md#playbook-libraries-outside-this-repository) describes.
A playbook then has to state which blocks it was written for, which is an [open question](roadmap/open-questions.md#catalogue-versions-and-pinned-playbooks).
