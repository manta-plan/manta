<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Concepts

This page defines the key terms and concepts used within Manta.

## Project

A project is one energy system study.
You attach a model to it, and its data record holds that model with the scenarios, runs, and results of the study.

## Model

A model is a description of an energy system, such as its network, technologies, costs, and time series.

## Scenario

A scenario is the base model plus an ordered set of changes, such as a higher carbon price or a new interconnector.

## Playbook

A playbook is a ready-made sequence of configurable analysis steps.
For more detail on playbooks, see [Playbooks and blocks](playbooks.md).

## Block

A block is one step of a playbook, such as aggregating a model's time series or optimising future technology capacities.

## Run

A run is one analysis of a model, from input to results: a playbook applied to a model, with a chosen configuration.
Manta keeps a version of everything a run uses: the input model, the playbook, the software each block runs, and the settings.
So a run is deterministic, which means the same run always gives the same results.
Anyone can repeat it, and trace each result back to exactly what produced it.

## Data record

A data record is the store that holds a project's model, scenarios, and results as layers.
The input model is the first layer, each scenario adds a layer of changes, and each block in a run adds a result layer.
Each block in a run reads the layers it needs, which can include the input model, scenario layers, and the result layers of earlier blocks.

## Dashboard

A dashboard is a set of tabs of elements that chart the results of one or more runs.
A frozen dashboard keeps its layout and numbers as they were when you froze it.

## Element

An element is one chart, table, note, or filter on a dashboard tab.

## See also

- [How a project works in Manta](how-a-project-works.md) explains each stage of a project.
- [Playbooks and blocks](playbooks.md) lists the playbooks and blocks that Manta includes.
