<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Planned changes

This page lists the changes to Manta's architecture that are decided but not built, and what currently exists in their place.
Questions that are not decided yet are on [Open questions](open-questions.md).
The [GitHub milestones](https://github.com/manta-plan/manta/milestones) track the work itself.
Where this page and a milestone differ, the milestone wins.

## Milestones and security focus

Manta's milestones run from a working vertical slice to a release with the features of proprietary tools:

- [M1: Vertical Slice](https://github.com/manta-plan/manta/milestone/5): a user loads a model, runs a playbook on it and views the results, end to end.
- The M2 milestones: run a simple PyPSA playbook, integrate the `datarecord` package, move the web app from its prototype, and welcome outside contributors.
- [M3: MVP Launch](https://github.com/manta-plan/manta/milestone/1): a live production instance, hosted by Open Energy Transition, with monitoring.
- [M4: Feature Parity](https://github.com/manta-plan/manta/milestone/2): the features of proprietary tools, still built on PyPSA, with reproducible and auditable analysis.
- [M5: Flexible, Multi-framework](https://github.com/manta-plan/manta/milestone/3): more than one modelling framework and blocks that users extend.

Manta's security review sets a security focus for each phase.
Up to the M2 milestones, Manta runs on development machines with public test data.
In that phase, the repository gets its security tooling, branch protection, and policies.
The MVP stays on public data, offers anonymous guest access, and gets an external penetration test and a threat model before launch.
The first release for confidential data adds single sign-on with multi-factor authentication, role-based access control, a vulnerability disclosure programme, and service levels.

## Playbooks stored in Manta

A run request currently contains the name of a playbook that `playbook-library` ships, together with its settings.
Manta keeps the playbook's name, inputs, and settings in the `runs` row.
The backend reads the playbook document back from the Prefect flow run.

We plan to add a `playbooks` table, scoped to a project, that contains playbook documents.
A run then refers to a stored playbook.
Its request contains only the values of the playbook's inputs.
The table comes with endpoints to create, read, and update a playbook.

A nested playbook names another playbook by locator.
We plan to add a `PlaybookLoader` that looks up such a locator in this table, keyed by the playbook's uuid.
This key has to be stable, because the check for a playbook inside itself compares the keys that a loader reports.
An unstable key would miss a real loop or report a false one.

## Block and drawing endpoints

`GET /v1/playbooks/{playbook_name}` currently returns each step's block summary and settings schema.
No endpoint returns the whole catalogue, and nothing draws a playbook.

We plan to add two endpoints:

- `GET /v1/blocks` returns the catalogue, so that the web app can offer every block and build a settings form for each one.
- A drawing endpoint returns a playbook as plain nodes and edges: which steps run and the dimensions before each step.

Drawing a playbook must never start a solver, so `playbook` works out the drawing without running any step.
The web app then draws the playbook, greys out the steps the settings switch off, and colours each step with its state during a run.
It marks a problem on the step and the field that each issue names.

We plan to give the drawing data a version integer, as the catalogue carries `catalogue_version`.
Without it, a change to the shape of nodes or edges would make an old web app draw the wrong picture without any error.
The web app relies on the `/v1` REST API as its contract, so the backend can translate between shapes behind it.
For the catalogue file itself, we plan to have the backend check `catalogue_version` at startup and refuse a file whose shape it cannot read.
Manta builds no negotiation between versions until something needs it.

## Runs that start from and return records

A run request currently names its starting record as a store URL and a revision uuid.
To find a run's outputs, the backend reads the artifact that each of the run's block runs publishes to Prefect.

With the `datarecord` integration of milestone M2.2, we plan to track data records in Manta's own database.
A run then starts from the project's model and lists the records it produced.
Each record's content is served from an endpoint of its own, under `/v1/data-records/`.
Whether the run row also keeps its final record is still open, as [Open questions](open-questions.md#storing-a-runs-final-record) states.

## Resource requirements

No block currently states the CPU, memory, or time it needs.
On one machine that is tolerable, but on a cluster a solver pod with no memory limit can take down its node.

Only the block author knows that a model needs 32 GiB, so we plan to have each block declare its requirement.
The requirement then passes with each step to the infrastructure that starts the step, such as a Kubernetes Job.
Whether the requirement is a fixed number or depends on the size of the data is [open](open-questions.md#resource-requirements).

## Block libraries outside this repository

`playbook-library` currently lives in this repository.
The backend imports it to read its playbooks and catalogue, and the block image is built from it here.
To add a block, or a new modelling framework, you therefore have to change this repository.

The plan has four parts:

- `playbook` and `runner` are published to PyPI and conda-forge, each from its own folder, with CI that versions them apart from the application.
- `playbook-library` moves to a repository of its own, which depends on the published `playbook` and serves as the example for every other block library.
- Each block library builds and publishes its own `bare` image.
  Manta builds only the `block-prefect-runtime` layer on top of it.
- The backend stops importing any block library.
  Instead, a library's catalogue and playbooks reach the backend through endpoints for syncing.

With these parts in place, a block library pins the version of `playbook` it was built against, as Manta pins any other dependency.
A new catalogue reaches a running backend without a redeploy of Manta.

## Kubernetes

Manta currently runs only as a Docker Compose stack.
[Deployment topology](deployment.md#kubernetes) describes the planned Kubernetes target.

Running on Kubernetes needs five things:

- The block pool changes to type `kubernetes`.
  The playbook pool stays a `process` pool.
- Kubernetes manifests, in a repository of their own, create the workers with the image, namespace, service account, secrets, and resource limits of each.
- Block images are pushed to a container registry, which the step pods pull from.
- Blocks declare their resource requirements, as the section above describes.
- Each step pod gets credentials scoped to its run's data and a network policy that allows only the Prefect API and the object store.

Three prerequisites are already in place.
Because records live in the object store, a fresh pod with an empty disk reads its input.
The playbook worker reads each step's output record from a Prefect artifact through the Prefect API, which works across machines.
Both deployments also record their flow as a module path, `runner.flows:<flow>`, which resolves the same way inside any image that installs `runner`.

## External systems

We plan to connect Manta to three external systems that it does not currently talk to:

- An identity provider that a client already runs, for single sign-on over OpenID Connect or SAML.
  The local stack currently runs Keycloak for sign-in.
- A licence server for commercial solvers, from which a block checks out a licence.
- A provider of language models for assistance in the web app, either Ollama on the client's own servers or a commercial provider.

We plan to keep audit records in PostgreSQL with the rest of the application state, in one place with tightly controlled access.

## Changes that build on a stopgap

You can now judge whether a change you plan builds on the planned design or on a stopgap that currently stands in for it.
Code that leans on a stopgap, such as the backend's import of `playbook-library`, has to change again when the planned design is built.
