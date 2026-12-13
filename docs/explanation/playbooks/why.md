---
tags:
  - Modelling tool developers
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Why blocks and playbooks

This page explains what a modelling workflow gains, and what it gives up, when it is written as blocks and a playbook, both on a laptop and in Manta.
It is for modelling tool developers who know Python and a modelling framework.
It requires [The parts of Manta](../parts.md).
A block is one unit of work in an energy model workflow.
A playbook is blocks chained together into something you can run.

!!! warning "Work in progress"

    This page is an outline.
    The points below show its planned structure and content.
    The text is still to write.

!!! warning "Work in progress: diagram"

    A diagram is planned here: One playbook with and without Manta.
    It answers what stays the same and what Manta adds, for modelling tool developers.

## A playbook in one Python process

- The `playbook` package depends on no other Manta package.
  A test fails if it imports `manta`, Prefect, Docker, Kubernetes, Celery, or Airflow.
- `Playbook.run` calls `execute_playbook`, which runs each block in the current process with `LocalBlockRunner` when it gets no runner.
- Before any step runs, `playbook` checks the playbook against its inputs and reports every issue at once: unknown inputs, missing dimensions, and settings that a block does not have.
- Each block declares its settings as a pydantic model, so a misspelt setting is refused before the run and not replaced by its default.
- Each step runs on the revision that the step above it returned, so a finished run is a chain of revisions in one data record.
- With `inputs` and `if`, one playbook offers several variants of a workflow, such as three ways to optimise capacities.
  One input chooses between them.

## What it costs to describe a workflow as blocks

- Each block is a subclass of `MantaBlock` that declares its environment (`ENV`), its settings (`CONFIG`), and the dimensions it needs, adds, and removes (`DIMS`).
- A block reads and writes its data as revisions of a data record, so the model data needs a schema first.
- A playbook library registers each block by name and keeps a generated catalogue, which is regenerated after every change to a block.
- A condition in `if` refers only to inputs and cannot look at the data.
- A playbook cannot pass one step's result into another step's settings.
  It lists the dimensions of its starting data in `initial_data`.
- For the reasons behind these limits, see [What this design costs](blocks-and-playbooks.md#what-this-design-costs).

## A playbook and a workflow manager

- [Prepare a modelling framework or workflow for Manta](../../howto/prepare-for-manta.md#map-your-workflow-to-the-parts-of-manta) maps a run script, or the graph of a workflow manager such as Snakemake, to a playbook.
- A playbook is a list of steps that run in order.
  Its format has no key to pass any revision but the one from the step above.
- `playbook` knows which steps run before any step runs, because `if` refers only to inputs, so a check and a run always agree on them.
- A playbook does not schedule its blocks: a `BlockRunner` does.
  Manta's `PrefectBlockRunner` is one built on Prefect, a workflow manager.
- Still to write: how these checks and this scheduling compare with those of a workflow manager, such as Snakemake, and the cases where a workflow manager fits better.

## What Manta adds

- Manta runs each block in a container built from the environment that the block names, so blocks with conflicting dependencies can run in one playbook.
- Manta checks a playbook against the catalogue, without importing any block, before it starts a run.
- From the catalogue, the web app builds a settings form for each step and shows each problem that the check reports, on its field or in a list.
- Manta keeps each run's revisions in the project's data record, where the web app reads the results.
- To learn how a block brings its own dependencies to Manta, see [Environments and playbook libraries](environments.md).

With these points in view, you can judge whether to write your workflow as blocks and a playbook for your own use, for Manta, or both.
