<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Concepts

This page defines the terms that the user guide uses, in the order you will come across them.
Some terms belong to stages that the web app currently supports only in part.
See the [table of stages](index.md#what-the-web-app-supports-today) for when to expect them.

Project
:   A project is one energy system study.
Its data record holds the model you attach to it, together with the scenarios, runs, and results of the study.

Model
:   A model is a description of an energy system that a solver can optimise: its network, technologies, costs, and time series.
Manta currently describes a model in the terms of the [PyPSA](https://pypsa.org) energy modelling framework and can import PyPSA models.
For the frameworks we plan to support, see [Models](how-a-project-works.md#models).

Scenario
:   A scenario is the base model plus an ordered set of changes, such as a higher carbon price or a new interconnector.

Block
:   A block is one unit of work in an energy model workflow, such as aggregating the model's time series or optimising future technology capacities.

Playbook
:   A playbook is a ready-made set of blocks chained together into an analysis that you can run, with settings that you can change.
[Playbooks and blocks](playbooks.md) explains what one is made of.

Run
:   A run is one pass of a playbook over a model scenario, with the inputs and settings you chose.
Its status shows whether it is waiting, running, completed, or failed.

Data record
:   A data record is the store in which Manta keeps a project's model, scenarios, and results as layers of tables, each on top of the one before.
The first layer is the input model.
Each scenario adds layers of changes (patch layers), and each block in a run adds a result layer.
Four stages of a project read these layers.
The Model stage reads the input model and the scenario layers.
In the Run stage, each block reads the layer that the block before it added.
The Inspect and Analyse stages read a run's final result layer.

Dashboard
:   A dashboard is a set of tabs whose elements chart the results of one or more runs.
A frozen dashboard keeps its layout and numbers as they were when you froze it.

Element
:   An element is one chart, table, note, or filter on a dashboard tab.

## See also

- [How a project works in Manta](how-a-project-works.md) explains each stage of a project.
- [Playbooks and blocks](playbooks.md) lists the playbooks and blocks that Manta includes.
