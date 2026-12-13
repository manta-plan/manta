<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Concepts

This page defines the terms that Manta uses, in the order you come across them in a project.

## Project

A project is one energy system study.
Its [data record](#data-record) holds the model you attach to it, together with the scenarios, runs, and results of the study.

## Model

A model is a description of an energy system.
It contains the network of the system, its technologies and their costs, and its time series.

## Scenario

A scenario is the base model plus an ordered set of changes, such as a higher carbon price or a new interconnector.

## Playbook

A playbook is a ready-made sequence of analysis steps, each with settings that you can change.
For more detail on playbooks, see [Playbooks and blocks](playbooks.md).

## Block

A block is one unit of work in a playbook, such as aggregating a model's time series or optimising future technology capacities.

## Run

A run is one analysis of a model, from input to results: a playbook applied to the model with the settings you chose.
Manta keeps a version of everything a run uses: the input model, the playbook, the software each block runs, and the settings.
So the same run always gives the same results (it is deterministic).
Anyone can repeat a run and trace each of its results back to what produced it.

## Data record

A data record is the store in which Manta keeps a project's model, scenarios, and results as layers of tables.
The input model is the first layer.
Each scenario adds a layer of changes on top of it.
Each block in a run reads the layers it needs, which can include the input model, scenario layers, and the result layers of earlier blocks.
It then adds a result layer of its own.

## Dashboard

A dashboard is a set of tabs whose elements chart the results of one or more runs.
A frozen dashboard keeps its layout and numbers as they were when you froze it.

## Element

An element is one chart, table, note, or filter on a dashboard tab.

## See also

- [How a project works in Manta](how-a-project-works.md) explains each stage of a project.
- [Playbooks and blocks](playbooks.md) lists the playbooks and blocks that Manta includes.
