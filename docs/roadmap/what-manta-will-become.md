---
status: planned
tags:
  - Everyone
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# What Manta will become

This page describes the parts of Manta that are designed but not built.
For each one, it also says what exists in its place today.
It is for everyone who wants to know where Manta is going and assumes you have read [The parts of Manta](../design/parts.md).
Questions that are not decided yet are on [Open questions](open-questions.md).
The plans for AI have a page of their own, [AI in Manta](ai.md).

!!! warning "Planned"

    Apart from the sentences that start with "Today", this page describes how Manta is meant to work, not how it works.
    For the features you can use now, see [what the web app supports today](index.md#what-the-web-app-supports-today).

## Milestones

The first public version of Manta (the MVP) is the milestone [M3: MVP Launch](https://github.com/manta-plan/manta/milestone/1).
It is a live instance, hosted by Open Energy Transition, that works on public data.
The work on this page comes after the MVP, in two milestones:

- [M4: Feature Parity](https://github.com/manta-plan/manta/milestone/2) adds the features of proprietary tools, still built on PyPSA, with analysis that can be reproduced and audited.
- [M5: Flexible, Multi-framework](https://github.com/manta-plan/manta/milestone/3) adds more than one modelling framework.
  It also adds blocks and playbooks that users write.

Each section below names the milestone of its work and the issue that tracks it.
The milestones on GitHub have the dates.
Where a milestone on GitHub differs from this page, the milestone is right.

## Blocks and playbooks

A block is one unit of work in an energy model workflow.
A playbook is blocks chained together into something you can run.
A playbook library is a Python package of blocks and playbooks, with the modelling tool that its blocks use.

### Playbook libraries outside this repository

Today Manta ships one playbook library, `playbook-library`, in the Manta repository.
The backend reads the playbooks and the description of every block (its catalogue) of each library listed in the `MANTA_BLOCK_SOURCES` environment variable, from the copy of the library installed with the backend.
The block image, however, is built from `playbook-library` alone, in the same repository.
So a block of another library can be listed and checked, but it runs only once its environment has [an image that you build yourself](../howto/add-a-playbook-library.md#build-an-image-for-your-blocks).

We plan four changes, which [issue #188](https://github.com/manta-plan/manta/issues/188) tracks in M4:

- `playbook` and `runner` are published to PyPI and conda-forge, each with a version of its own.
- `playbook-library` moves to a repository of its own, where it depends on the published `playbook` and is the example for every other playbook library.
- Each playbook library builds and publishes an image of its blocks and their dependencies.
  Manta builds only its own runtime layer on top of that image.
- The backend installs no playbook library.
  The catalogue and the playbooks of a library reach it through routes for syncing.

A playbook library then pins the version of `playbook` it was built against, as Manta pins any other dependency.
A new catalogue then reaches a running backend without a redeploy of Manta.

The community owns the repository of `playbook-library`, as it owns Manta.
A contributed block passes peer review and security checks there.
In M5, we plan to investigate a marketplace of blocks and playbooks, with a structure for governance, security, and maintenance.
[Open questions](open-questions.md#the-trust-boundary-for-third-party-blocks) lists what is still to decide about blocks from third parties.

### Resource requirements

Today the CPU and the memory that a block requires cannot be defined in the block.
An instance applies [one memory limit and one CPU limit](../design/platform/orchestration.md#how-much-memory-and-cpu-a-block-may-use) to every block container.
A block that requires more memory than that limit fails.

Only the author of a block knows that a model requires 32 GiB, so we plan for these requirements to be defined in the block.
Manta then passes them with each step to the infrastructure that starts the step and can override them.
[Issue #192](https://github.com/manta-plan/manta/issues/192) tracks this work in M4.
The first form is a fixed default that the author declares, which a user can override in the web app.
A requirement that depends on the size of the data is a further goal.
Its form is an [open question](open-questions.md#resource-requirements).

### A command that runs a playbook

Today `playbook` runs a playbook from Python in one process and has a command that runs one block.
No command runs a whole playbook.
We plan to add one, so that a playbook can run from a terminal, for example on a computing cluster.
[Issue #122](https://github.com/manta-plan/manta/issues/122) tracks the command in M5.

### Other modelling frameworks

Today every block uses PyPSA.
The web app and the data records follow the data structure of PyPSA.
Our goal is to support as many modelling frameworks as the community is able to contribute.
[Issue #121](https://github.com/manta-plan/manta/issues/121) tracks the use of a framework other than PyPSA in M5.
To prepare a framework today, see [Prepare a modelling framework or workflow for Manta](../howto/prepare-for-manta.md).

## Data

A data record is the store in which Manta keeps a project's model, scenarios, and results as layers of tables.

### The schema of a data record

Today the tables of a data record follow the data structure of PyPSA.
We plan to move to a schema that is less tied to one modelling framework.
Others are working on such a schema.
Manta works with them and adopts the schema when it is ready.

### The layers of a run

Today a run request names the data record and the layer that the run starts from.
Each step saves a layer and reports it to Prefect, the tool that schedules a run.
The backend reads the results of a run from Prefect.
Manta's own database has no list of the layers that a run read or wrote.

We plan to record those layers in Manta's database.
This is tracked by [issue #370](https://github.com/manta-plan/manta/issues/370) in M4.
Where Manta keeps the description of each layer after the MVP is not decided.
[Issue #369](https://github.com/manta-plan/manta/issues/369) has the options.

## Platform

The platform is the web app, the backend, the runner, and the datarecord session.

### Playbooks that users write

Today a run names one of the playbooks that a playbook library installed with the backend includes (e.g. `playbook-library`) and gives values for the inputs and settings of that playbook.
A user cannot save a playbook of their own in Manta.

We plan for Manta to store playbooks in each project and for a run to refer to a stored playbook.
[Issue #187](https://github.com/manta-plan/manta/issues/187) tracks how Manta stores playbooks and runs, in M4.
Users can then arrange blocks into playbooks of their own, as text or in the web app.
This is tracked by [issue #18](https://github.com/manta-plan/manta/issues/18) in M5.

A playbook can contain another playbook.
Manta checks that no playbook contains itself.
That check compares identifiers, so each stored playbook is to keep one stable identifier.

### A drawing of a playbook

Today the backend returns one playbook as its author wrote it, with the schema of the configuration of each block that the playbook uses.
When the backend checks the inputs and settings of a run, it also returns the steps that those inputs switch off.
The web app works out a flow of the steps from these, dims the steps that are switched off, and shows the state of each step during a run.
The backend has no route that returns the whole catalogue and no route that returns a drawing of a playbook.

We plan two routes:

- One route returns the catalogue, so that the web app can offer every block and build a form for its settings.
- One route returns a playbook as plain nodes and edges: the steps that run and the dimensions before each step.

`playbook` is to work out the drawing without running any step, because drawing a playbook must never start a solver.
The web app can then draw a playbook from those nodes and edges.
The drawing data is to have a version number, because an older web app would otherwise draw a changed shape wrongly, with no error.
The backend is also to check the `catalogue_version` of the catalogue when it starts and refuse a catalogue whose shape it cannot read.

No issue tracks these routes yet.
They prepare the web app for playbooks that users write, which is in M5.

### Sign-in, roles, and audit records

Today Manta signs users in with Keycloak, an open-source identity service that runs as part of each instance.
A visitor can also enter as a guest.
Manta has no roles and keeps no audit records.

We plan three changes in M4, for organisations that handle confidential data:

- Single sign-on through the identity provider that an organisation already runs, over OpenID Connect or SAML.
  [Issue #273](https://github.com/manta-plan/manta/issues/273) tracks the first part of this work.
- Users and roles, so that access to a project depends on the role of a user.
  [Issue #125](https://github.com/manta-plan/manta/issues/125) and [issue #83](https://github.com/manta-plan/manta/issues/83) track this work.
- Audit records, kept in PostgreSQL with the rest of the application state, in one place with tightly controlled access.
  [Issue #88](https://github.com/manta-plan/manta/issues/88) tracks this work.

## Deployment and security

### Kubernetes

Today Manta runs as a Docker Compose stack, on a developer's laptop and on one virtual machine for each hosted instance.
We plan to run Manta on Kubernetes, in the cloud and on an organisation's own servers.
Each step of a run then runs in a pod of its own, with the resources defined by its block and with credentials for the data of its own run only.
To learn more about that target and the changes it requires, see [Deployment](../design/deployment/deployment.md#kubernetes).

This work is in M4.
[Issue #190](https://github.com/manta-plan/manta/issues/190) and [issue #77](https://github.com/manta-plan/manta/issues/77) track the execution of blocks on Kubernetes.
[Issue #117](https://github.com/manta-plan/manta/issues/117) tracks the automated deployment of a cluster.
[Issue #115](https://github.com/manta-plan/manta/issues/115) tracks a deployment on an organisation's own servers.

### Solver licences

Today the blocks use HiGHS, an open-source solver that requires no licence.
We plan for a block to check out a licence for a commercial solver from a licence server.
[Issue #109](https://github.com/manta-plan/manta/issues/109) tracks this work in M4.

### Confidential data

Today Manta works on public data only and collects no personal information beyond what a sign-in requires.
[Users and scope](../user-guide/scope.md#data-and-security) describes the data that Manta is designed to handle later.

Before Manta handles confidential data, we plan to add single sign-on with multi-factor authentication, role-based access, a policy for reporting vulnerabilities, and service levels.
[Issue #292](https://github.com/manta-plan/manta/issues/292) tracks the policy.
[Issue #293](https://github.com/manta-plan/manta/issues/293) tracks a guide to hardening a deployment on an organisation's own servers.
Both are in M4.

## Reading this page

With these sections, you can judge whether a feature you need is built, planned for a milestone, or not planned yet.
A developer can also judge whether a change builds on the design or on a stopgap.
Code that relies on a stopgap, such as the backend's dependency on `playbook-library`, has to change again when the planned design is built.
