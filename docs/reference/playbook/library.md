<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Blocks and playbooks in `playbook-library`

`playbook-library` is the playbook library that Manta includes: a Python package of blocks, each one unit of work in an energy model workflow, and playbooks, which chain blocks together into something you can run.
Each block that optimises converts a data record to a PyPSA model to run its optimisation.

## Blocks

- `myopic_capacity_expansion` optimises the investment capacities (and associated dispatch) of a model over multiple investment periods using _myopic foresight_ capacity expansion.
  That is, it optimises each investment period in turn, using the decisions made in the previous period as the starting conditions for the next.
  It commits one revision with the capacity and dispatch results of every investment period.
- `overnight_capacity_expansion` optimises the investment capacities (and associated dispatch) of a model over a single investment period using _overnight_ (also called end-state) capacity expansion.
  That is, it optimises a single future investment period with only information about capacities installed today.
  It needs a model with a single investment period, so a playbook step that runs it selects one period, such as 2050, with [`select`](syntax.md#select).
  Because it optimises only the end state of the system, it does not consider decisions made in intermediate periods.
  It commits one revision with the capacity and dispatch results of that period.
- `perfect_capacity_expansion` optimises the investment capacities (and associated dispatch) of a model over multiple investment periods using _perfect foresight_ capacity expansion.
  That is, it optimises all investment periods together, with perfect knowledge of the system state and constraints between periods.
  For example, a decision in 2050 can influence one in 2030 and vice versa.
  It commits one revision with the capacity and dispatch results of every investment period.
- `rolling_horizon_dispatch` optimises the dispatch (and, optionally, unit commitment) decisions of assets with pre-defined capacities.
  In a model with investment periods, it dispatches every period, unless a playbook step selects one period with [`select`](syntax.md#select).
  It solves the snapshots over a rolling horizon, one window of time at a time.
  Each optimisation looks ahead over a limited foresight window, two weeks by default, but keeps only the dispatch decisions of its first week, because the next window starts there and replaces the rest.
  The window then shifts forward by that same amount.
  It commits the dispatch results, with the capacities it dispatched against and the prices.
- `time_partition` takes a PyPSA-schema data record and adds a property to its `snapshot` dimension.
  The property maps the input time series (e.g. hourly) to a lower resolution that you configure (e.g. 3-hourly or chronological segmentation).
  It commits one revision that restates the `snapshot` dimension with that property column, under a name that you configure.

## Playbooks

Each heading below is the `name` that the app shows for a playbook.
The REST API and the runs it lists use the playbook's id instead (the stem of its filename, e.g. `capacity-expansion` for `capacity-expansion.yaml`).
A playbook may also have a one-sentence `description`, which the app shows in a tooltip on its name.
For every key of a playbook document, see [the playbook syntax](syntax.md).

The `initial_data` of both playbooks lists eight dimensions, including `period` and `snapshot`, because myopic and perfect foresight expansion need investment periods.
So both playbooks need a model (e.g. `HRV-SVN-full-res`) with investment periods, a `country` property on each bus, and a `technology_group` property on each asset.
Each investment period needs at least as many snapshots as the `time_segments` input, which is 730 by default and takes a value from 1 to 1000.
The `expansion_mode` input is `overnight` by default.
`time_partition` groups the snapshots of each investment period into that many segments and keeps the grouping as a snapshot property, `seg_730` by default, so that the capacity expansion step that runs can solve by it.
That step merges the buses by `country` and the assets by `technology_group`,
as set in the `with` of each capacity expansion step, which also sets `optimize_config.solver_options`.
Neither playbook has default settings of its own, so each setting that neither the `with` of a step nor a run sets takes the default of its block.

### Long-term planning { #capacity-expansion }

=== "Description"

    A playbook that groups the snapshots into segments, then runs only capacity expansion.
    It defines three capacity expansion steps, but only one of them runs, according to the playbook's `expansion_mode` input.
    Its `period` input names the investment period that the overnight mode optimises, 2050 by default.
    We use this playbook mainly in our tests.

=== "Implementation"

    ```yaml
    --8<-- "playbook-library/src/playbook_library/playbooks/capacity-expansion.yaml"
    ```

### Long term + short term planning { #capacity-expansion-plus-dispatch }

=== "Description"

    This is the playbook described in [What a playbook is made of](../../user-guide/playbooks.md#what-a-playbook-is-made-of).
    It runs the same steps as the **Long-term planning** playbook, then the rolling horizon dispatch block on the investment period that its `dispatch_period` input names, 2050 by default.
    The overnight expansion step selects `dispatch_period` as well, so it optimises the period that the dispatch runs.
    Its `solver_name` input sets the solver of every optimisation, with `highs` as the only option.

    The dispatch merges buses and assets in the same way as the capacity expansion, but solves every hour of its period.
    It runs in windows of 336 hours that overlap by 168 hours, the defaults of `rolling_horizon_dispatch`.
    A run can change them in `optimize_config.horizon_hours` and `optimize_config.overlap_hours` of the step `dispatch`.
    The dispatch fixes each capacity that has an optimised value in the revision it receives.
    An asset without an optimised value keeps its model capacity if that capacity is fixed,
    but if that asset is extendable, the dispatch stops with an error that names it.

    The `preparation` of each optimisation step changes the model after aggregation and before the solver runs.
    For the step `dispatch`, `preparation.load_shedding` lets the solver shed load at any bus with demand, at the `marginal_cost` it sets.
    The empty mapping (`{}`) of this playbook leaves that cost at its default of 100,000 per MWh.
    The result holds the shed load as `p_shed`, in MW for each bus and snapshot, and its cost as `marginal_cost_shed`, per MWh for each bus and investment period.
    Set `preparation.add_load_shedding` to `false` to switch off load shedding without clearing its settings.
    `preparation.clip_p_max_pu` would set small time-varying availabilities to 0, as PyPSA-Eur does, but neither playbook sets it.

    Together, these steps represent an integrated planning study.
    The capacity expansion optimises the future capacities of a simplified version of a large model, aggregated over time, space, and assets.
    The dispatch then runs a more highly resolved model, with the capacities fixed to their optimal values.
    We plan to build on this playbook with one in which any load shedding in the dispatch run informs updated constraints in the capacity expansion step, as part of a convergence loop.

=== "Implementation"

    ```yaml
    --8<-- "playbook-library/src/playbook_library/playbooks/capacity-expansion-plus-dispatch.yaml"
    ```

!!! info "See also"

    - [Playbook syntax](syntax.md): every key of a playbook document.
    - [Playbooks and blocks](../../user-guide/playbooks.md): how Manta runs a playbook and what a run adds to the data record.
    - [Write and run a playbook](../../howto/write-and-run-a-playbook.md): the steps to write a playbook of your own.
