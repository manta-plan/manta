<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Playbooks and blocks

A playbook is a ready-made sequence of modelling steps, which Manta runs on a model in the Run stage.
With a playbook you can formulate an analysis of your energy system without writing model code.

## What a playbook is made of

A **block** is one unit of work in an energy model workflow, such as aggregating a model's time series or optimising future technology capacities.
A **playbook** is a set of blocks in a fixed order, together with default settings for each of them.
Each block takes the model the previous block produced and does its work.
It then passes a new version of the model to the next block or back to the app.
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
First, the playbook aggregates the model's time series into segments, so that the chosen capacity expansion block can solve a smaller model.
The time segments input sets the number of segments in each investment period.
Each investment period needs at least that many time steps (snapshots).
The expansion mode input then picks one of three blocks that optimise technology capacities.
With the overnight mode, the playbook treats the whole study period as one moment in time: an end-state or greenfield model run.
With the myopic mode, it optimises capacities one investment period at a time.
The investment decisions from one period inform the starting conditions for the next.
With the perfect foresight mode, it plans all investment periods together.
Every optimisation merges the buses by country and the assets by technology group.
By default, the playbook aggregates into 730 segments and uses the overnight mode.

Whichever expansion mode runs, a rolling horizon dispatch at hourly resolution follows it.
The dispatch covers the one investment period that the dispatch period input names, 2050 by default.
With the overnight mode, the expansion optimises capacities for that same period.

The `capacity-expansion` playbook stops after the capacity expansion, with no dispatch.
It has the same expansion mode and time segments inputs and merges the same buses and assets.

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
    run --> layers[("A result layer in the<br/>data record for each block")]
    run --> look["Follow the run status,<br/>then read its logs"]
```

The diagram reads from left to right.
You pick a playbook, set its inputs, and then adjust the settings of each block.
If Manta finds a problem with the inputs or the settings, it lists every problem at once before running.
You then go back and change them.
Once it finds no problems, Manta runs each block of the playbook on your starting model, in order.
Each block adds a result layer to the data record on top of the layer it started from, so the intermediate models of a run are always available.
You can follow the run status while it is running and read its logs when it has finished.

[Start and follow a run](../howto/start-and-follow-a-run.md) shows how to follow this flow in the web app.

## Playbooks and blocks currently available in Manta

We maintain the following core blocks and playbooks in the Manta project:

### Blocks

- `myopic_capacity_expansion`: This block optimises the investment capacities (and associated dispatch) of a model over multiple investment periods using _myopic foresight_ capacity expansion.
  That is, it optimises each investment period in turn, using the decisions made in the previous period as the starting conditions for the next.
  It converts a data record to a PyPSA model to undertake this optimisation.
  Its output is one result layer with the capacity investment and time series dispatch decision result attributes of every investment period.
- `overnight_capacity_expansion`: This block optimises the investment capacities (and associated dispatch) of a model over a single investment period using _overnight_ (a.k.a. end-state) capacity expansion.
  That is, it optimises a single future investment period with only information about capacities installed today.
  It cannot run on a model with investment periods, so a playbook step that runs it selects one period, such as 2050, with [`select`](../reference/playbook/syntax.md#select).
  Because it optimises only the end state of the system, it does not consider decisions made in intermediate periods.
  It converts a data record to a PyPSA model to undertake this optimisation.
  Its output is single-period capacity investment and time series dispatch decision result attributes.
- `perfect_capacity_expansion`: This block optimises the investment capacities (and associated dispatch) of a model over multiple investment periods using _perfect foresight_ capacity expansion.
  That is, it optimises all investment periods together, with perfect knowledge of the system state and constraints between periods.
  For example, a decision in 2050 can influence one in 2030, and vice versa.
  It converts a data record to a PyPSA model to undertake this optimisation.
  Its output is per-period capacity investment and time series dispatch decision result attributes.
- `rolling_horizon_dispatch`: This block optimises the dispatch (and, optionally, unit commitment) decisions of assets with pre-defined capacities.
  In a model with investment periods, it dispatches every period, unless a playbook step selects one period with [`select`](../reference/playbook/syntax.md#select).
  It solves the snapshots over a rolling horizon, one window of time at a time.
  Each optimisation looks ahead over a limited foresight window, two weeks by default, but keeps only the dispatch decisions of its first week, because the next window starts there and replaces the rest.
  The window then shifts forward by that same amount.
  It converts a data record to a PyPSA model to undertake this optimisation.
  Its output is time series dispatch decision result attributes.
- `time_partition`: This block takes a PyPSA-schema data record and generates a time series property from it.
  The property maps the input time series (e.g. hourly) to a lower resolution that you configure (e.g. 3-hourly or chronological segmentation).
  Its output is a single property column attached to the `snapshot` dimension of the data record, with a name that you configure.
- `water_value_calculation`: This block prices the energy held in long-duration stores, such as hydrogen stores, so that a later rolling horizon dispatch can see what that energy is worth beyond its own window.
  It optimises each investment period in one go, with the capacities that an earlier capacity expansion decided, and reads the marginal price at the bus of each store.
  That price is the value of energy kept in the store, known as its _water value_.
  Because it solves a whole period at once, it holds every global constraint of the period, such as a limit on emissions, which a rolling horizon dispatch leaves out.
  On a coarse time aggregation, such as one snapshot a month, it represents an operator who knows only a rough forecast of the year.
  It converts a data record to a PyPSA model to undertake this optimisation.
  Its output is a `marginal_cost` time series for each store it prices, which a rolling horizon dispatch step then reads.

### Playbooks

#### capacity-expansion

=== "Description"

    A playbook that aggregates the time series, then runs only capacity expansion.
    It defines three capacity expansion steps, but only one of them runs, according to the playbook's `expansion_mode` input.
    Each solve merges the buses by `country` and the assets by `technology_group`, so it needs a model with those two properties.
    We use this purposefully simple playbook mainly in our tests.

=== "Implementation"

    ```yaml
    --8<-- "playbook-library/src/playbook_library/playbooks/capacity_expansion.yaml"
    ```

#### capacity-expansion-plus-dispatch

=== "Description"

    A multi-step playbook, presented earlier on this page under [what a playbook is made of](#what-a-playbook-is-made-of).
    It runs the same steps as the `capacity-expansion` playbook, then the rolling horizon dispatch block.
    Together, these steps represent a simple integrated planning study.
    The capacity expansion optimises the future capacities of a simplified version of a large model, aggregated over time, space, and assets.
    The dispatch then runs a more highly resolved model, with the capacities fixed to their optimal values.
    We are developing a more advanced playbook on this basis.
    In that playbook, any load shedding in the dispatch run informs updated constraints in the capacity expansion step, as part of a convergence loop.

=== "Implementation"

    ```yaml
    --8<-- "playbook-library/src/playbook_library/playbooks/capacity_expansion_plus_dispatch.yaml"
    ```

#### capacity-expansion-plus-dispatch-with-water-values

=== "Description"

    A playbook that runs the same steps as `capacity-expansion-plus-dispatch`, with a water value calculation before the dispatch.
    A rolling horizon dispatch looks only two weeks ahead by default, so on its own it cannot tell whether hydrogen in a store is worth more in a later season.
    The water value step solves the dispatch period at monthly resolution and prices the hydrogen in each store, and the dispatch then reads that price as the cost of using it.
    It needs a model with hydrogen (`H2`) stores that are not cyclic, as well as the `country` and `technology_group` properties of the other two playbooks.

=== "Implementation"

    ```yaml
    --8<-- "playbook-library/src/playbook_library/playbooks/capacity_expansion_plus_dispatch_with_water_values.yaml"
    ```
