<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Playbooks and blocks

A playbook is a ready-made sequence of modelling steps, which Manta runs on a model in the Run stage.
With a playbook you can formulate an analysis of your energy system without writing model code.

## What a playbook is made of

A **block** is one piece of modelling work on an energy model, such as aggregating its time series or optimising future technology capacities.
A **playbook** is a set of blocks in a fixed order, together with default settings for each of them.
Each block takes the model the previous block produced and does its work.
It then passes a new version of the model to the next block, or back to the app.
An **input** is a value that you set for the whole playbook, such as the expansion mode.
An input can switch a block on or off, so one playbook can cover several ways of running a study.

Manta includes the `capacity-expansion-plus-dispatch` playbook.
It aggregates the time series, optimises capacity expansion decisions, and then runs a rolling horizon dispatch optimisation to verify them.

```mermaid
flowchart LR
    start[("Starting model")] -- model --> cluster["Aggregate the<br/>time series"]
    cluster -- model --> mode{"Expansion mode<br/>input"}
    mode -- overnight --> overnight["Optimise capacities<br/>for a single future year"]
    mode -- myopic --> myopic["Optimise capacities<br/>one investment period at a time"]
    mode -- perfect --> perfect["Optimise capacities<br/>for all investment periods together"]
    overnight -- "model and<br/>optimised capacities" --> dispatch["Rolling horizon dispatch:<br/>verify supply meets demand"]
    myopic -- "model and<br/>optimised capacities" --> dispatch
    perfect -- "model and<br/>optimised capacities" --> dispatch
    dispatch -- model --> done[("Final model")]
```

The diagram follows the model through the playbook from left to right.
First, the playbook aggregates the model's time series into as many segments in each investment period as its time segments input gives, so that the chosen capacity expansion block can solve a smaller model.
Each investment period needs at least that many snapshots.
The expansion mode input then picks one of three blocks that optimise technology capacities.
With the overnight mode, the playbook treats the whole study period as one moment in time; i.e., an end-state or greenfield model run.
With the myopic mode, it optimises capacities one investment period at a time.
The investment decisions from one period inform the starting conditions for the next.
With the perfect foresight mode, it plans all investment periods together.
Every optimisation merges the buses by country and the assets by technology group.
By default, the playbook aggregates into 730 segments and uses the overnight mode.

A rolling horizon dispatch follows every expansion mode, at hourly resolution, for the one investment period that its dispatch period input names.
The default dispatch period is 2050.
With the overnight mode, the expansion optimises capacities for the dispatch period.

The `capacity-expansion` playbook always aggregates the time series into 730 segments in each investment period, then runs the same capacity expansion, with the same buses and assets merged, and no dispatch.

## How Manta runs a playbook

You start a run from a playbook, with its inputs and its settings at their defaults.
You adjust them, Manta checks them, and then runs the blocks on your starting model one after another.

```mermaid
flowchart LR
    pick["Pick a playbook<br/>from the library"] --> inputs["Set the inputs<br/>of the playbook"]
    inputs --> blocks["Adjust the settings<br/>of each block"]
    blocks --> check{"Manta checks the<br/>inputs and settings"}
    check -- "lists every problem" --> inputs
    check -- "no problems" --> run["Manta runs each block<br/>in turn"]
    model[("Your starting model")] --> run
    run --> layers[("A result layer in the<br/>data record for each block")]
    run --> look["Follow the run status,<br/>then read its logs"]
```

The diagram reads from left to right.
You pick a playbook, set its inputs, and then adjust the settings of each block.
If Manta finds a problem with the inputs or the settings, it lists every problem at once before running, so you go back and change them.
Once it finds no problems, Manta runs each block of the playbook on your starting model, in order.
Each block adds a result layer to the data record, on top of the layer it started from.
So the intermediate models of a run are always available.
You can follow the run status while it is running and read its logs when it has finished.

[Start and follow a run](../howto/start-and-follow-a-run.md) shows how to follow this flow in the web app.

## Playbooks and blocks currently available in Manta

We maintain the following core blocks and playbooks in the Manta project:

### Blocks

- `myopic_capacity_expansion`: This block optimises the investment capacities (and associated dispatch) of a model over multiple investment periods using _myopic foresight_ capacity expansion.
  That is, each investment period is optimised sequentially, using the decisions made in the previous period as the starting conditions for the next.
  It converts a data record to a PyPSA model to undertake this optimisation.
  Its output is one result layer with the capacity investment and timeseries dispatch decision result attributes of every investment period.
- `overnight_capacity_expansion`: This block optimises the investment capacities (and associated dispatch) of a model over a single investment period using _overnight_ (a.k.a. end-state) capacity expansion.
  That is, a single future investment period is optimised with only information about capacities installed today.
  It cannot run on a model with investment periods, so a playbook step that runs it selects one period, such as 2050, with [`select`](../reference/playbook/syntax.md#select).
  Decisions made in intermediate periods are not considered as only the end state of the system is being optimised.
  It converts a data record to a PyPSA model to undertake this optimisation.
  Its output is single-period capacity investment and timeseries dispatch decision result attributes.
- `perfect_capacity_expansion`: This block optimises the investment capacities (and associated dispatch) of a model over a multiple investment periods using _perfect foresight_ capacity expansion.
  That is, all investment periods are optimised together, with perfect knowledge of the system state and constraints between periods; e.g., a decision in 2050 can influence one in 2030 and vice-versa.
  It converts a data record to a PyPSA model to undertake this optimisation.
  Its output is per-period capacity investment and timeseries dispatch decision result attributes.
- `rolling_horizon_dispatch`: This block optimises the dispatch (and, optionally, unit commitment) decisions of assets with pre-defined capacities.
  In a model with investment periods, it dispatches every period, unless a playbook step selects one period with [`select`](../reference/playbook/syntax.md#select).
  It runs small snapshots in time over a rolling horizon, where each optimisation is undertaken with a limited foresight window (e.g. one week) before locking in the immediate dispatch decisions (e.g. one day) and shifting the window forward by that same amount.
  It converts a data record to a PyPSA model to undertake this optimisation.
  Its output is timeseries dispatch decision result attributes.
- `time_partition`: This block takes a PyPSA-schema datarecord and generates a timeseries property that maps the input timeseries (e.g. hourly) to a user-configured lower resolution (e.g. 3-hourly, or chronological segmentation).
  Its output is a single property column attached to the `snapshot` dimension of the data record, with a user-configured name.

### Playbooks

#### capacity-expansion

=== "Description"

    A playbook that aggregates the time series, then runs only capacity expansion.
    It defines three capacity expansion steps, but only one of them runs, according to the playbook's `expansion_mode` input.
    Each solve merges the buses by `country` and the assets by `technology_group`, so it needs a model with those two properties.
    It is purposefully simple and is primarily used in our tests.

=== "Implementation"

    ```yaml
    --8<-- "playbook-library/src/playbook_library/playbooks/capacity_expansion.yaml"
    ```

#### capacity-expansion-plus-dispatch

=== "Description"

    A multi-step playbook that is presented earlier on the page, when we detail [what a playbook is made of](#what-a-playbook-is-made-of).
    It runs the same steps as the `capacity-expansion` playbook, then the rolling horizon dispatch block.
    This represents a simple integrated planning study, in which future capacities of a simplified large model are optimised (aggregating over time, space, and assets), then a more highly resolved dispatch model is run with capacities fixed to their optimal values.
    This is the basis for a more advanced playbook which is under development, in which any load shedding in the dispatch run is used to inform updated constraints in the capacity expansion step, as part of a convergence loop.

=== "Implementation"

    ```yaml
    --8<-- "playbook-library/src/playbook_library/playbooks/capacity_expansion_plus_dispatch.yaml"
    ```
