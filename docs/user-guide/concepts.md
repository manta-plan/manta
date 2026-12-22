<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Concepts

This page defines the terms and concepts that Manta uses.

## Project

A project is one energy system study.
Its [data record](#data-record) holds the model you attach to it, together with the scenarios, runs, and results of the study.

## Model

A model is a description of an energy system.
It contains the network of the system, its technologies and their costs, and its time series.

## Scenario

A scenario is the base model plus an ordered set of changes, such as a higher carbon price or a new interconnector.

## Playbook

A playbook is a set of [blocks](#block) chained together into something you can run, each block with settings that you can change.
For more detail on playbooks, see [Playbooks and blocks](playbooks.md).

## Block

A block is one unit of work in an energy model workflow, such as aggregating a model's time series or optimising future technology capacities.

## Run

A run is one analysis of a model, from input to results: a playbook applied to the model with the settings you chose.
Manta records the [data record revision](#data-record) that a run starts from, its playbook, its inputs, and its settings.
So anyone with access to the project can repeat a run and trace each of its results back to what produced it.
Each block runs in a container image pinned to a digest (an identifier of one exact build of the image), which Prefect records for each step.
However, Manta does not yet record the version of each tool in that image.
See [Reproducing a study](how-a-project-works.md#tracing-a-result) for more information.

## Data record

A data record is where Manta keeps a project's model, its scenarios, and the results of its runs.
Manta saves it one data record revision at a time.

A **data record revision** (a revision, for short) is one saved state of a data record, made by one commit.
Each revision stores only its own rows, called its **layer**, on top of the revision below it.
Reading a revision gives the whole model: its own layer combined with the layer of every revision below it,
where the newer layer wins if two layers hold the same row.

The input model is the first revision, on top of which each scenario adds its changes as revisions.
Each block in a run reads the revision it starts from, which can be the input model, a scenario, or the result of an earlier block,
and then commits at least one revision of its own on top.
[The revisions a run adds to the data record](playbooks.md#the-revisions-a-run-adds-to-the-data-record) follows the revisions of one run.

!!! tip "Revisions compared with git"

    A revision is like a git commit: a saved state that you can name, read, and start a run from.
    Its layer is like the changes that the commit adds on top of its parent, so the chain of revisions is like the history of a branch.
    A scenario's name moves to each revision committed to it, as a git branch does, but `base` stays on the input model, like a git tag.
    The comparison stops at merging, because a revision always has one parent.

## Dimension

A dimension is an axis that the data of a model varies over, such as `bus`, `entity`, or `snapshot`.
[Describe your model data as a schema](../howto/prepare-for-manta.md#describe-your-model-data-as-a-schema) shows the dimensions, properties, and attributes of a model in detail.

## Property

A property is one value for each label of a dimension, such as the `country` of each bus.

## Attribute

An attribute is a set of values that vary over one or more dimensions, with a data type, a unit, and a default (e.g. the dispatch `p` of each asset at each snapshot).

## Snapshot

A snapshot is one point in time of a model, such as 1 January 2030 at 00:00.
The snapshots of a model are the labels of its `snapshot` dimension.

## Investment period

An investment period is one modelled year, with its own snapshots, in which new capacity can be built, such as 2030, 2040, or 2050.

## Dashboard

A dashboard is a set of tabs whose elements chart the results of one or more runs.
A frozen dashboard keeps its layout and numbers as they were when you froze it.

## Element

An element is one chart, table, note, or filter on a dashboard tab.

## See also

- [How a project works in Manta](how-a-project-works.md) explains each stage of a project.
- [Playbooks and blocks](playbooks.md) explains how Manta runs a playbook.
