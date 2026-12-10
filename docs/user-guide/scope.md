<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Users and scope

Manta's architecture follows from who uses it and where it runs.
This page names the users Manta is designed for, the places it is meant to run, and the constraints those place on the design.
The [architecture and design pages](../explanation/index.md) refer back to these constraints.

!!! warning "Aims, not what Manta currently does"

    Most of this page states what Manta is designed to become, from its roadmap and its security review.
    Where a section describes what Manta currently does, it says so.

## What Manta is

Manta is an open-source web application for energy system modelling and analysis, built by Open Energy Transition.
It aims to make energy modelling possible without writing code.
Its features fall into four groups:

- Data: inspect and manage energy system data.
- Modelling: build and configure models.
- Orchestration: run analyses as playbooks and scale the compute they need.
- Results: explore results in interactive charts and build reports.

Three properties set Manta apart from other modelling tools: it is open source, it is not tied to one modelling framework, and you can change a modelling analysis by choosing blocks and settings, without writing code.

## Who uses Manta

Manta is designed for six kinds of user, who each ask something different of the architecture:

| User             | What they do                                              | What the architecture owes them                                          |
| ---------------- | --------------------------------------------------------- | ------------------------------------------------------------------------ |
| Analyst          | Runs playbooks and analyses scenarios                     | A way to set up and start a run without code and to follow it             |
| Modeller         | Builds models and the playbooks that analysts run         | Checks that catch a mistake before a run starts                           |
| Block author     | Writes new blocks, in a block library of their own        | A way to package block code with its own dependencies, which Manta then runs |
| Stakeholder      | Reads and explores results and reports                    | Ways to read results without knowing how runs work                         |
| Administrator    | Manages who can access what                               | Access control that maps onto projects and runs                           |
| Maintainer       | Builds Manta and runs a hosted service of it              | Monitoring, logs, isolated failures, and parts that upgrade on their own  |

The web app serves the analyst first.
The [user guide](index.md) calls its reader a modeller, because one person currently does both jobs.

The block author has the largest effect on the architecture.
Their code comes with dependencies that Manta's own backend could never install side by side.
Manta still has to run that code.
The environment per block, the catalogue, and the container per step all follow from that one need.
[Blocks, playbooks and the catalogue](../explanation/blocks-and-playbooks.md) and [Deployment topology](../explanation/deployment.md) explain those parts.

Manta's main users are grid operators and regulators.
They need security fit for industry, deployment on their own servers, and playbooks they can change without code.
Researchers, think tanks, and Open Energy Transition's own modellers come second.
They can already model without Manta, but may want its charts, reports, and model building.

## Where Manta runs

Manta is a web application, hosted on a cloud service or on a client's own servers.
A desktop application is out of scope, but you can still run the whole stack on one machine with Docker.

The same system has to run in three places: a developer's Docker Compose stack, a service that Open Energy Transition hosts, and a client's own cluster.
Nothing in how runs execute may assume one machine or a shared file system.
That is why a [record](../explanation/blocks-and-playbooks.md#records) is a pointer into an object store, and why each step runs in a container of its own.

## Data and security

Manta's security review classes it as high-risk, because its later releases are meant to handle confidential client data and personal information.
Until those releases, Manta uses public data only and collects no personal information beyond what a sign-in needs.
The [security policy](https://github.com/manta-plan/manta/blob/main/SECURITY.md) states what Manta currently guarantees: nothing beyond best effort while it is in alpha.

Manta is designed for the data it handles to move from public data to internal and confidential data.
Keeping runs apart from each other is a security control, not only a convenience for operators.
A block runs its author's code, which is meant to run next to confidential grid data one day.
[Open questions](../explanation/open-questions.md#the-trust-boundary-for-third-party-blocks) lists what is still to decide about third-party blocks.

Deployments that Open Energy Transition runs are to be hosted in the EU, for GDPR and data residency.
Development, staging, and production are to be kept apart, with isolated production keys.
Nothing is to be pushed from a local machine straight to production.

## Open source and open governance

Manta lives in its own GitHub organisation, so that its governance can be shared later.
Its parts have boundaries that an outside contributor can work within.
`playbook` in particular is meant to be usable and testable without the rest of Manta.
[Architecture](../explanation/architecture.md#the-packages-and-their-dependencies) lists the tests that check this.

## Audit

All application state is meant to live in PostgreSQL: users, projects, runs, solver licences, and audit records.
Audit logs are meant to be kept in one place, with access tightly controlled.
Currently, the database holds users, projects, and runs, while Prefect's own database holds run state.
Manta keeps no audit records and manages no solver licences.

With these users and constraints in mind, you can judge whether a design choice serves the block author and the analyst together.
A choice that needs one machine, one shared environment for all blocks, or a backend that imports block code works against them.
