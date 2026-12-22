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

![Two ways to run a playbook. On your laptop, the playbook package checks the playbook, then runs each block in the playbook's Python environment. Each block reads a revision of a data record in a local directory and commits a new one. In Manta, the web app has a settings form for each step, the backend checks the playbook with the playbook package, and the runner hands each block to Prefect. Each block runs in a container of its own, unless Manta can reuse an earlier output. It reads a revision of the project's data record and commits a new one, and the web app reads the results from there.](../../static/diagrams/playbook-with-without-manta.drawio.svg){ .diagram }

## A playbook in one Python process

You can run a playbook on your laptop with the `playbook` package alone.
`playbook` depends on no other Manta package: a test fails if it imports `manta`, Prefect, Docker, Kubernetes, Celery, or Airflow.
Without a runner, a playbook runs each block in the current Python process, so you can stop in a block with a debugger as you would in a script.
[Write and run a playbook](../../howto/write-and-run-a-playbook.md) shows a whole run, and the [`playbook` API](../../reference/playbook/api.md) names the functions it uses.
Currently, a whole playbook runs from Python only.
We plan to add a command that runs a playbook from a terminal, which [What Manta will become](../../roadmap/what-manta-will-become.md#a-command-that-runs-a-playbook) tracks.

Before any step runs, `playbook` checks the playbook against its inputs and reports every issue at once: unknown inputs, missing [dimensions](../../user-guide/concepts.md#dimension) (the axes that data varies over), and settings that a block does not have.
A script finds the same mistakes one at a time, each only after the steps before it have run.

The configuration of a block (its settings, each with its type and default) is defined in the block as a pydantic model, so `playbook` refuses a setting that is not defined there.
A misspelt setting, such as `n_hour` for `n_hours`, is therefore an error before the run rather than a silent default.
A script that reads its configuration file with `config.get("n_hours", 24)` would run with the default without a word.

A [data record](../../user-guide/concepts.md#data-record) is where Manta keeps a project's model, scenarios, and results, one saved state at a time (a data record revision).
Each step reads the revision that the step above it returned and commits at least one revision of its own on top, in the same data record.
A finished run is therefore a chain of revisions in one data record.
You can open the revision of any step to see the model as that step left it, as [The revisions a run adds to the data record](../../user-guide/playbooks.md#the-revisions-a-run-adds-to-the-data-record) shows.

With `inputs` and `if`, you can define several variants of a workflow in one playbook.
In `capacity-expansion-plus-dispatch`, the input `expansion_mode` chooses between three ways to optimise capacities: `overnight`, `myopic`, and `perfect`.
You keep one playbook for the three variants, where a set of scripts would need a copy, or a branch in the code, for each.

## What it costs to describe a workflow as blocks

Writing a workflow as blocks asks for work up front that a script does not.

- Each block is a subclass of `Block` in which you define its environment (`ENV`), its settings (`CONFIG`), and the dimensions it needs, adds, and removes (`DIMS`).
  To see how this looks in full, see our [Write and run a block](../../howto/write-and-run-a-block.md) page.
- A block reads and writes its data as revisions of a data record, so your model data needs [a schema](../../howto/prepare-for-manta.md#describe-your-model-data-as-a-schema) before the first block can run.
- A playbook library registers each block by name and commits a generated catalogue: the description of every block, with its settings as JSON schema.
  A playbook developer must write the catalogue again after every change to a block.
  A test of the library fails until they do.

## A playbook and a workflow manager

A workflow manager such as [Snakemake](https://snakemake.github.io/) builds a graph of jobs from the input and output files of its rules.
A playbook is analogous to this in many ways, as we describe in [Prepare a modelling framework or workflow for Manta](../../howto/prepare-for-manta.md#map-your-workflow-to-the-parts-of-manta).

A playbook is a list of steps that run one at a time, in order.
In that regard, it is more aligned to a [GitHub action](https://docs.github.com/en/actions) job than it is a Snakemake workflow.
Its format has no key to pass any revision but the one from the step above.
Snakemake, by contrast, runs every job whose inputs exist and can read the outputs of _any_ earlier rule.

Although many of the modelling workflows we work with usually (e.g., [PyPSA-Eur](https://github.com/PyPSA/pypsa-eur), [PyPSA-Earth](https://github.com/pypsa-meets-earth/pypsa-earth)) are orchestrated by Snakemake, we chose to deviate from that approach for a few reasons:

1. We want blocks to be plug-and-play, so that a playbook can be built from them in any order (provided they are dimensionally consistent).
1. We do not want a file-based tracking system for deciding when to run a workflow step, and which steps to run.
   This approach, used by Snakemake, is not well aligned to remote data storage, especially when the file/folder pointer can remain the same, with only a layer being added.
1. We want to be able to dynamically modify the workflow steps to run in future iterations, such as to iterate until a convergence criterion is met.
   This is possible with Snakemake, using `checkpoints`, but it is quite an involved process.
1. We want to be able to visualise the steps in the workflow, including the effect of conditions and settings on that workflow, in the Manta application.
   We could not do this with Snakemake without calling Python to re-build the Directed Acyclic Graph (DAG) each time a user makes a change.
   Our design enables the frontend to get all the information it needs from a pre-built JSON catalogue, removing this dependency requirement.
1. We want the workflow to be defined in a single YAML file, with strict rules for some aspects of how each step is defined (e.g., only data record in / out).
   This ensures playbooks are easier for modellers to build and that they can be built directly in a future release of Manta.
   Snakemake is much more powerful and therefore has a more verbose syntax, much of which we do not need to leverage.

The `playbook` package does not orchestrate a workflow; it is only used to define one.
It can run the steps in a playbook one-by-one but without any of the functionality an orchestrator might provide (e.g., containerisation, resource management, parallelisation).
You need a _runner_ to manage your workflow.
Manta's `PrefectBlockRunner` is a `BlockRunner` built on [Prefect](https://www.prefect.io/docs), a workflow manager.
You could choose to build a comparable one on Snakemake, if you want to leverage the `playbook` package for your own study needs, outside the Manta project.

## What Manta adds

Manta runs each block in a container built from the environment defined by the block.
This isolation ensures that blocks with conflicting dependencies can run in one playbook.
To learn how you enable Manta to run a block with its required dependencies, see [Environments and playbook libraries](environments.md).

Before it starts a run, Manta checks a playbook against the catalogue, without importing any block.
From the catalogue, the web app builds a settings form for each step.
This enables it to check user inputs against the settings schema and raise any issues when they arise.

To reduce time and resource use, Manta does not run a step again when an earlier run already wrote its output from the same input revision, with the same settings, in the same image.
When you change one setting of a later step, only that step and the steps after it run again.
[Reusing an earlier output](../platform/run-lifecycle.md#reusing-an-earlier-output) states what counts as "the same".

Manta keeps each run's revisions in the project's data record, and provides it plus metadata (about what is a scenario, how the run performed, etc.) to the web app so it can render everything for the user.
