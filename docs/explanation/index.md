<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# How Manta works

These pages explain how Manta is built and why, one part at a time.
They are grouped by reader, and each group requires only [The parts of Manta](parts.md), so you can read your group without the others.
For exact interfaces, see the [reference pages](../reference/index.md).
For the pages for your role across the whole documentation, see the [reading paths](../index.md#where-to-start) on the docs home page.

## Start here

For every reader, with no knowledge of code required.

- [The parts of Manta](parts.md): what Manta is made of, where the code of each part is, and what is built today.
- [Technology choices](technology-choices.md): why Manta is built on each of its main technologies, and what each choice costs.

## Blocks and playbooks

For modelling tool developers, who maintain a modelling framework, a workflow, or a tool that a workflow uses, and want to run it in Manta.

- [Why blocks and playbooks](playbooks/why.md): why you would describe a workflow as blocks and a playbook, with or without Manta.
- [Blocks, playbooks and the catalogue](playbooks/blocks-and-playbooks.md): why blocks are described as data, and how playbooks chain and check them.
- [Environments and playbook libraries](playbooks/environments.md): how a block gets its dependencies, and how a playbook library reaches Manta.

## Data

For data engineers, who work on `datarecord`, on the schema, or on data that goes into Manta.

- [Data records](data/data-records.md): what a data record is, and why Manta keeps a study's data this way.
- [The data schema](data/schema.md): the schema of a data record today, and the parts that depend on it.
- [How the web app reads a data record](data/reading.md): the path of a query from the browser to a project's data.

## Platform

For Manta developers, who change the web app, the backend, or the runner.

- [Architecture](platform/architecture.md): how the packages and services fit together, and how data and workflows move through them.
- [The backend](platform/backend.md): the services inside the backend, and the work it leaves to other parts.
- [Orchestration with Prefect](platform/orchestration.md): the Prefect ideas Manta relies on, and how Manta runs playbooks with them.
- [Run lifecycle](platform/run-lifecycle.md): a run from the block image to its result, with the place of each check and failure.

## Deployment and security

For operators, who deploy and run Manta, and for people who review its security.

- [Deployment](deployment/deployment.md): where Manta runs today, what each place requires, and what changes on Kubernetes.
- [Trust boundaries](deployment/trust-boundaries.md): whose code runs where, and what that code can reach.

## Roadmap and open questions

For every reader who asks what Manta will become, or which questions are still open.

- [What Manta will become](roadmap/what-manta-will-become.md): the parts that are designed and not built, with the milestone of each.
- [Open questions](roadmap/open-questions.md): the design questions still to answer, and the options for each.
