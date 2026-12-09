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

This page is for every reader, and it requires no knowledge of code.

- [The parts of Manta](parts.md): open it to see what Manta is made of, where the code of each part is, and what is built today.

## Blocks and playbooks

This group is for modelling tool developers, who maintain a modelling framework or write blocks and playbooks.

- [Blocks, playbooks and the catalogue](playbooks/blocks-and-playbooks.md): open it to see why blocks are described as data, and how playbooks chain and check them.

## Platform

This group is for Manta developers, who change the web app, the backend, or the runner.

- [Architecture](platform/architecture.md): open it to see how the packages and services fit together, and how data and workflows move through them.
- [Orchestration with Prefect](platform/orchestration.md): open it to learn the Prefect ideas Manta relies on, and how Manta runs playbooks with them.
- [Run lifecycle](platform/run-lifecycle.md): open it to follow a run from the block image to its result, and see where each check and failure happens.

## Deployment and security

This group is for operators, who deploy and run Manta, and for people who review its security.

- [Deployment topology](deployment/deployment.md): open it to see how environments become images, how the stack is set up, and what changes on Kubernetes.

## Roadmap and open questions

This group is for every reader who asks what Manta will become, or which questions are still open.

- [What Manta will become](roadmap/what-manta-will-become.md): open it to see the parts that are designed and not built, with the milestone of each.
- [Open questions](roadmap/open-questions.md): open it to see the design questions still to answer, and the options for each.
