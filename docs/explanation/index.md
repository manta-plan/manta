<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Architecture and design

These pages explain why we have built Manta in the way we have.
Most of them are aimed at a developer who wants to understand the system before changing it.
For exact interfaces, see the [reference pages](../reference/index.md).
To learn more about Manta's target users and the use-cases it aims to serve, see [Users and scope](../user-guide/scope.md).

## Start here

This page is for every reader, and it requires no knowledge of code.

- [The parts of Manta](parts.md): open it to see what Manta is made of, where the code of each part is, and what is built today.

## How Manta works

These pages describe Manta as it is in the code today.

- [Architecture](architecture.md): open it to see how the packages and services fit together, and how data and workflows move through them.
- [Orchestration with Prefect](orchestration.md): open it to learn the Prefect ideas Manta relies on, and how Manta runs playbooks with them.
- [Blocks, playbooks and the catalogue](blocks-and-playbooks.md): open it to see why blocks are described as data, and how playbooks chain and check them.
- [Run lifecycle](run-lifecycle.md): open it to follow a run from the block image to its result, and see where each check and failure happens.
- [Deployment topology](deployment.md): open it to see how environments become images, how the stack is set up, and what changes on Kubernetes.

## Where Manta is going

These pages describe work that is decided but not built, and questions that are still open.

- [Planned changes](planned-changes.md): open it to see the decided changes and what stands in their place today.
- [Open questions](open-questions.md): open it to see the design questions still to answer, and the options for each.
