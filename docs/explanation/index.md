<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# How Manta works

These pages explain how Manta is built and why, one part of Manta at a time.
Each group below is for one kind of reader, and its pages require no page outside the group except [The parts of Manta](parts.md).
For exact interfaces, see the [reference pages](../reference/index.md).
To find the pages for your role across the whole documentation, see the [reading paths](../index.md#where-to-start) on the docs home page.

## Start here

These pages are for every reader, and they require no knowledge of code.

- [The parts of Manta](parts.md): open it to see what Manta is made of, where the code of each part is, and what is built today.
- [Technology choices](technology-choices.md): open it to see why Manta is built on each of its main technologies, and what each choice costs.

## Blocks and playbooks

This group is for modelling tool developers, who maintain a modelling framework, a workflow, or a tool that a workflow uses, and want to run it in Manta.

- [Why blocks and playbooks](playbooks/why.md): open it to see why you would describe a workflow as blocks and a playbook, with or without Manta.
- [Blocks, playbooks and the catalogue](playbooks/blocks-and-playbooks.md): open it to see why blocks are described as data, and how playbooks chain and check them.
- [Environments and playbook libraries](playbooks/environments.md): open it to see how a block gets its dependencies, and how a playbook library reaches Manta.

## Data

This group is for data engineers, who work on `datarecord`, on the schema, or on data that goes into Manta.

- [Data records](data/data-records.md): open it to see what a data record is, and why Manta keeps a study's data this way.
- [The data schema](data/schema.md): open it to see the schema of a data record today, and the parts that depend on it.
- [How the web app reads a data record](data/reading.md): open it to follow a query from the browser to a project's data.

## Platform

This group is for Manta developers, who change the web app, the backend, or the runner.

- [Architecture](platform/architecture.md): open it to see how the packages and services fit together, and how data and workflows move through them.
- [The backend](platform/backend.md): open it to see the services inside the backend, and the work it leaves to other parts.
- [Orchestration with Prefect](platform/orchestration.md): open it to learn the Prefect ideas Manta relies on, and how Manta runs playbooks with them.
- [Run lifecycle](platform/run-lifecycle.md): open it to follow a run from the block image to its result, and see where each check and failure happens.

## Deployment and security

This group is for operators, who deploy and run Manta, and for people who review its security.

- [Deployment](deployment/deployment.md): open it to see where Manta runs today, what each place requires, and what changes on Kubernetes.
- [Trust boundaries](deployment/trust-boundaries.md): open it to see whose code runs where, and what that code can reach.

## Roadmap and open questions

This group is for every reader who asks what Manta will become, or which questions are still open.

- [What Manta will become](roadmap/what-manta-will-become.md): open it to see the parts that are designed and not built, with the milestone of each.
- [Open questions](roadmap/open-questions.md): open it to see the design questions still to answer, and the options for each.
