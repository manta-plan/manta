<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Playbooks and blocks

A playbook is a set of blocks chained together into something you can run on a model in the Run stage.
With a playbook you can formulate an analysis of your energy system without writing model code.

## What a playbook is made of

A **block** is one unit of work in an energy model workflow, such as aggregating a model's time series or optimising future technology capacities.
Each **playbook** sets the order of its blocks and the settings it gives each of them.
Each block takes the model the previous block produced and does its work.
It then passes a new version of the model to the next block or back to the app.
An **input** is a value that you set for the whole playbook, such as the expansion mode.
An input can switch a block on or off, so one playbook can cover several ways of running a study.

Manta includes the **Long term + short term planning** playbook (`capacity-expansion-plus-dispatch` in code).
It aggregates the time series, optimises capacity expansion decisions, and then runs a rolling horizon dispatch optimisation to verify them.

```mermaid
flowchart LR
    start[("Starting model")] -- model --> cluster["Aggregate the<br/>time series"]
    cluster -- model --> mode{"Expansion mode<br/>input"}
    mode -- overnight --> overnight["Optimise capacities<br/>for a single investment period"]
    mode -- myopic --> myopic["Optimise capacities<br/>one investment period at a time"]
    mode -- perfect --> perfect["Optimise capacities<br/>for all investment periods together"]
    overnight -- "model and<br/>optimised capacities" --> dispatch["Rolling horizon dispatch:<br/>verify supply meets demand"]
    myopic -- "model and<br/>optimised capacities" --> dispatch
    perfect -- "model and<br/>optimised capacities" --> dispatch
    dispatch -- model --> done[("Final model")]
```

The diagram follows the model through the playbook from left to right.
First, the playbook groups the model's [snapshots](concepts.md#snapshot) into segments, so that the chosen capacity expansion block can solve a smaller model.
The time segments input sets the number of segments in each [investment period](concepts.md#investment-period),
so each investment period needs at least that many snapshots.
The expansion mode input then picks one of three blocks that optimise technology capacities.
The overnight mode optimises a single investment period (the one that the dispatch period input names) as one moment in time:
an end-state run that starts from the capacities that exist today.
The myopic mode optimises capacities one investment period at a time, so that the investment decisions from one period inform the starting conditions for the next.
The perfect foresight mode plans all investment periods together.

Whichever expansion mode runs, a rolling horizon dispatch at hourly resolution follows it.
The dispatch covers the one investment period that the dispatch period input names, 2050 by default.

## How Manta runs a playbook

You start a run from a playbook, with its inputs and its settings at their defaults.
Once you have adjusted them, Manta checks them and runs the blocks on your starting model one after another.

```mermaid
flowchart LR
    pick["Pick a playbook<br/>from the library"] --> inputs["Set the inputs<br/>of the playbook"]
    inputs --> blocks["Adjust the settings<br/>of each block"]
    blocks --> check{"Manta checks the<br/>inputs and settings"}
    check -- "lists every problem" --> inputs
    check -- "no problems" --> run["Manta runs each block<br/>in turn"]
    model[("Your starting model")] --> run
    run --> revisions[("At least one data record<br/>revision for each block")]
    run --> look["Follow the run status,<br/>then read its logs"]
```

If Manta finds a problem with the inputs or the settings, it lists every problem at once, so you can change them all before anything runs.
Each block commits at least one [data record revision](concepts.md#data-record) on top of the revision it started from.

[Start and follow a run](../howto/start-and-follow-a-run.md) shows how to follow this flow in the web app.

### The revisions a run adds to the data record

A block that solves the model writes every result of its solve into the layer of its revision (the rows that the revision stores itself), including values that equal the ones below.

The figure below follows a run of the **Long term + short term planning** playbook, in the myopic expansion mode, through three simplified tables of the data record:
the `snapshot` dimension with its properties, the capacity `p_nom_opt` of each asset, and the dispatch `p` of one gas asset at each snapshot.
An asset that can be built in more than one investment period is one entity per build year (e.g. `gas-2030`), of which the figure shows three, with four snapshots in two investment periods.
Each band shows the layer of one revision in that revision's colour,
where a filled cell holds a new value and an outlined cell repeats the value of a revision below.

<div class="manta-figure">
--8<-- "docs/user-guide/playbook-layers.svg"
</div>

The time series aggregation (`time_partition` in the figure) restates every snapshot with one new property column, `seg_730`, which names the first snapshot of the segment that each snapshot falls in.
A segment never spans two investment periods, so both 2030 snapshots read `2030 · 00:00` and both 2050 snapshots read `2050 · 00:00`.
The aggregation changes no other table.
The myopic capacity expansion (`myopic_capacity_expansion`) then writes the capacity and dispatch results of every investment period.
Because it solves the model by segment, the dispatch of `gas-2030` is the same at both snapshots of a segment: 12 in 2030 and 8 in 2050.

The rolling horizon dispatch (`rolling_horizon_dispatch`) solves only the period that the dispatch period input selects, 2050 by default, at hourly resolution, so its layer holds new dispatch for the 2050 snapshots.
It also repeats the 2030 dispatch from the revision below, as well as the capacities of the assets active in 2050, which it dispatched against.
Its layer also holds the load that the solver shed (`p_shed`) and the cost of shedding it (`marginal_cost_shed`), which the figure leaves out.

When Manta reads a revision, it combines the layers of every revision from the input model up to that one, where the newer layer wins if two layers hold the same row.
So reading the last revision of the run gives the snapshots and `seg_730` from the time series aggregation,
and the capacities and the dispatch from the rolling horizon dispatch, whose 2030 values equal those of the capacity expansion.
The revisions below stay as they were.

## Aggregated results

An optimisation can group buses, assets, or snapshots and solve the model at that coarser resolution.
Manta uses heuristics to distribute the grouped results back to the original resolution, so some of the values you see are estimates.
In Inspect and Analyse, hover over **Aggregated** or focus it with the keyboard to see how the run grouped the model.
Where a tab or an element of a dashboard picks its own result, Analyse shows the label as an amber icon that works the same way but without the word **Aggregated**.
Manta shows this label only for results that record how the run grouped the model.

## Playbooks that Manta includes

Manta includes two playbooks:

- **Long-term planning** optimises capacities.
- **Long term + short term planning** optimises capacities, then runs an hourly dispatch with them.

Both need a model with investment periods, a `country` property on each bus, and a `technology_group` property on each asset.
[Blocks and playbooks in `playbook-library`](../reference/playbook/library.md) describes each playbook, its inputs, and the blocks it runs.
