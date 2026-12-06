<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Open decisions for the playbook syntax

> [!NOTE]
> This page was written by AI.
> Each recommendation is a proposal for the author and the reviewers to accept, change, or reject.

This page lists the three decisions that [ADR 227](../0227-playbook-syntax-after-github-actions.md) leaves open, each with its options and a recommendation.
A decision leaves this page when an issue or a PR settles it, and the ADR then states the result.
The plan of each part of the repository names the step that waits for a decision on this page.

## Where a selected dimension is put back on a write

A step with `select` gives its block a record without the selected dimension.
When the block commits, the results have to go back at the selected member, with the dimension in place.
The dimensions to plan for are `period`, the time step, a scenario, and a dimension that a user defines for a collection of networks, such as `weather_year`.
Some of these are a part of a compound label, such as `period` inside the labels of `snapshot`.

- Option 1: `Selection.lift` of `datarecord` puts the dimension back, and learns to rebuild a part of a compound label.
- Option 2: the block adds the dimension again on the PyPSA network before it writes.
  PyPSA indexes only period and scenario, and every block would then have to know the selection.

Recommendation: option 1.
The cut then stays in one place, and a block never learns that it ran under a selection.
It depends on a change to `datarecord`, for which no issue is raised yet.
Raise it with the `issue-raise` skill, with `period` inside `snapshot` as the example.
A block that writes a whole network, as the dispatch block does when it adds load shedding, shows the gap today.
Under a `select` on `period` it writes past the cut, and under a `select` on a scenario `datarecord` refuses the write.
That reading is from the code, and the case was not run.

## How a block learns the member it was cut to

Some blocks need the member itself.
The overnight expansion needs the year, to remove the cohorts that are not built in it.

- Option 1: the `Selection` of `datarecord` exposes the labels that it selected, and a block reads them from the record it receives.
- Option 2: the block has an input for the member, which the playbook sets beside `select`.
  A playbook then states the member twice, and the two can differ.

Recommendation: option 1.
Until this and the decision above land, `playbook-library` reads the member past the cut, through the `NarrowedRevision` of `playbook`.
The functions are `narrowed_period`, `unnarrowed`, and `_with_period` in `playbook-library/src/playbook_library/pypsa_time_aggregation.py` and `pypsa_helpers.py`.
That route is temporary, and the PR that settles this decision removes it.

## The dimensions and parts of a store in validation

Validation has to know which dimensions a store has, and which parts each compound label has, before it can accept `select: {weather_year: 2010}`.
Today the `dims` check starts from `initial_data`, which lists names that the playbook author typed.

- Option 1: the backend reads the dimensions, the parts of compound labels, and their types from the manifest of the data record, in the same read that gives the types of labels.
- Option 2: a playbook lists the parts in `initial_data`.

Recommendation: option 1, as for the types of labels.
Step 6 of the [plan for `playbook`](playbook.md) and step 3 of the [plan for the backend](backend.md) then return the parts of each compound label too.
Decide in [#269](https://github.com/manta-plan/manta/issues/269).

## Settled on 6 December 2026

The author settled these, and the ADR and the plans state them.

- The type of a label comes from the schema in the manifest of the data record, and never from the playbook.
- The frontend reads the labels for a field through the datarecord session.
  The field depends on the dimension: a slider for a long, ordered one, a filter for a long one of names, and one selector per part of a compound label.
- A step path in the API is text joined with `/` in every place.
- The output of a run is the revision of its last step, and the revisions of earlier steps are intermediate results, nested under it in the Inspect page.
- A step has an optional display `name` beside its `id`.
- A playbook names a part of a compound dimension, such as `timestep` or `period`, and never `snapshot` itself.
  The PyPSA tool of `datarecord` is to build `snapshot` as compound in every record, with the time step as its only part when a network has no investment periods.
  Until that change, a `select` on `timestep` works only on a record with investment periods, which the first release uses.
  Manta does not read `timestep` as `snapshot` itself, because logic for one dimension is hard to maintain.
