<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 1034: Select every snapshot field on its own, with the attributes over it

| ADR        | 1034 |
| ---------- | ---- |
| Status     | Proposed, 22 December 2026 |
| Decided in | [PR #1034](https://github.com/manta-plan/manta/pull/1034), following [PR #624](https://github.com/manta-plan/manta/pull/624) and [issue #613](https://github.com/manta-plan/manta/issues/613) |

For build and inspect tabs we add selection dimensions as the fields in the struct snapshot without the `timestep`, like `planning_horizon` or `weather_year` and `period`, but also add `scenario` if it is defined.
These selection dimensions exist there as UI elements and for selecting the scope of draft edits.

> [!NOTE]
> The rest of this ADR was drafted with AI assistance.

## Context

The Build and Inspect pages show a network at one point of its snapshots (the time index of a network).
Currently the page reads that point only from a snapshot field named `period`.
`entitiesSql` decides from it whether an entity is active ([`level-sql.ts:188`](https://github.com/manta-plan/manta/blob/main/frontend/src/features/level/level-sql.ts#L188)):

```sql
in_period = (period IS NULL OR build_year <= period < build_year + lifetime) AND coalesce(active, true)
```

PyPSA's rule for networks with several investment periods has the same shape.

The static values of an entity, such as `p_nom`, `active`, `build_year`, and `lifetime`, come from `manta.attribute_summary`.
The datarecord session builds this table in [`static.py`](https://github.com/manta-plan/manta/blob/main/datarecord-session/src/datarecord_session/static.py#L66-L101) with `any_value(value)` over every dimension except the subject.
An attribute stored over `planning_horizon` or `scenario` therefore shows the value of an arbitrary horizon or scenario.
Its readers are `entitiesSql`, `change-sql.ts`, `save-sql.ts`, `tile-sql.ts`, `table-queries.ts`, `chart-sql.ts`, and `map-shading.ts`.

The open-tyndp record shows where this goes wrong.
Its snapshot is `STRUCT(planning_horizon, timestep)`, because it holds the 2030 and 2040 networks in one record.
A static value that differs between the horizons is stored over `planning_horizon`: about 340 entities have a different `p_nom` in each horizon.
`active`, `capital_cost`, `max_hours`, and `e_nom` are among the 19 attributes over `planning_horizon`.
An entity that only one horizon holds is in the other with `active = False`, which is the case for 695 rows in 2030 and 680 in 2040.
`build_year` and `lifetime` are not over `planning_horizon`.
The view `manta.snapshot` gives both horizons the period `''`, because [`packs.py`](https://github.com/manta-plan/manta/blob/main/datarecord-session/src/datarecord_session/packs.py#L158) writes `''` when the snapshot has no `period` field, the same value the frontend uses as `NO_PERIOD`.
On this record, the pages show no period control, mix the static values of both horizons, and add the energy of 2030 and 2040 together.

PR #624 replaces the period with a selection of every snapshot field except `timestep`.
Its time-series reads filter on every field, but `entitiesSql` still reads only `period`, so static values and activity stay mixed.
It deletes `periods.ts`, which drops two features of `main`.
Inspect disables the periods that the run did not solve (#926), and Build keeps the period in the URL (#963).
Its reviewers asked for one control per field, for a weather-year change not to reload the tree, for records with `STRUCT(timestep)` to load, and for the activity wording to name only the period.

`datarecord` already slices a record by dimension name: `record.select(planning_horizon=2030)` builds one horizon of open-tyndp as a single-period network.

## Decision

The selection dimensions are every field of the snapshot struct except `timestep`, and the dimension `scenario` when some attribute is stored per scenario.
The owner map (`datarecord`'s index of which rows each attribute has) answers this with `SELECT bool_or(varies.scenario) FROM owner_map`.
The page holds one selected value for each.
The `scenario` dimension holds the scenarios of one network, such as PyPSA's stochastic scenarios.
It is not a Manta scenario, which is a revision of the record with its own layer of edits.
The page keeps choosing the Manta scenario as it does now.
An attribute stored over a selection dimension is read at the selected value of that dimension.
A snapshot field is matched to the dimension with its name, so the rule follows the schema of the record and needs no list of field names per modelling framework.

An entity is active in a selection when both of these hold:

- `active` at the selected values is not false.
- The build-year rule holds for the selected `period`.

Each condition holds when its attribute is absent.

The build-year rule stays tied to a field named `period`, because only investment periods of one network follow it.
A planning horizon that was solved as its own network marks the entities it lacks with `active`, so its presence comes from `active` alone.

An edit is always made under a selection, so it applies, for each selection dimension, either to the selected value or to every value.
By default it keeps the shape in which the value is stored.
A static value stored per horizon is changed for the selected horizon only; one stored once is changed for every horizon.
A time series is always stored for whole snapshots, so a change of a series applies to the selected values of every snapshot field.
Its scope over `scenario` follows the stored shape, as for a static value.
You can change the scope of each dimension in the draft change dialog.

We considered these alternatives:

- Keeping `period` as the only selection, as on `main`, leaves records like open-tyndp with mixed horizons and no control.
- PR #624 as it stands filters the time series by the whole selection but the static values by `period`, so the two disagree on every record with a second field.
- A list of selection fields per framework would duplicate what the schema already states.
  `datarecord` selects by dimension name too.
- Leaving `scenario` out of the selection would still need a `scenario` column in the summary, so it would save no work.
  A page could then not show one scenario of a stochastic network.
- Comparing the stored values, such as with `count(DISTINCT constant)`, would decide the scope from what the values happen to be instead of how they are stored.
- Applying the build-year rule to `planning_horizon` would hide entities that a horizon holds as active, because each horizon is a network of its own whose build years need not follow the rule.

## Design

The change touches the datarecord session and the frontend of Build and Inspect.
Each section below can land as its own PR, in this order.

### The summary keeps the selection dimensions

`attribute_summary` gets one column for each selection dimension, named after it.
An attribute over that dimension has one row per value.
An attribute not over it has `NULL` in that column, so its value holds for every value of the dimension.
The view groups by these columns instead of applying `any_value` across them.
An attribute that varies by snapshot keeps its `is_series` flag.

### The page holds a selection

A selection module replaces `periods.ts` and keeps what it did.
It reads the snapshot fields from `dimensions.snapshot`, disables in Inspect the combinations that the run did not solve, and keeps the selection in the URL of Build.
It adds `scenario` when `bool_or(varies.scenario)` over the owner map is true, and reads its values from the labels of that dimension.
A record whose snapshot is `STRUCT(timestep)` and that stores nothing per scenario has an empty selection and shows no control.
Each field gets its own control, as the reviewers of PR #624 asked.

### Every reader of static values slices them

`entitiesSql` takes the selection and keeps, for each selection dimension, the summary rows where the column is `NULL` or equals the selected value.
Where this keeps several rows of one entity and attribute, the most specific row wins: the row of the later layer first, then the row with more columns that are not `NULL`.
This is the rule that `datarecord` applies to broadcast values, and that `_compared` in `changes.py` applies to the rows of a scenario.
It computes `in_period` from the sliced `active` and the build-year rule above.
`change-sql.ts`, `save-sql.ts`, `tile-sql.ts`, `table-queries.ts`, `chart-sql.ts`, and `map-shading.ts` read the summary through the same condition.
The tree and table queries that join on `entitiesSql`, such as those in `perf/tree-location-counts`, inherit the slicing.

A query is keyed on the selection dimensions it reads.
Reads of static values use the dimensions that some static attribute is over.
Reads of time series use the whole selection.
A change of a field such as a weather year therefore reloads only the time series.
The wording of activity ("Entities active in 2030") names the same dimensions as the static reads.

### Edits choose their scope

A draft change carries one scope per selection dimension: the selected value, or `NULL` for every value.
This widens the periods that `change-sql.ts` and `save-sql.ts` already keep on a change to every selection dimension.

The default scope of a static value comes from the owner map.
`varies.<dim>` is true for an entity when one of its rows sets a label of that dimension, and its scope is then the selected value.
Otherwise its scope is `NULL`.
`static.py` already reads `varies.snapshot` from the owner map in this way to set `is_series`.
A change of a filter or a list takes the default of each entity on its own.
Where a later layer sets 2030 alone over a base row for every horizon, `varies` is true, so the default keeps the change to 2030.

`varies.snapshot` is one flag for the whole snapshot struct, so it cannot say whether a series differs per horizon.
This does not matter, because a series row sets every field, as the constant series per horizon on open-tyndp show.
`scenario` is not a field of the snapshot, so `varies.scenario` sets the default scope of a series over it, as for a static value.
A series change therefore applies to the selected values of every field, as `seriesPeriods` in `save-sql.ts` already does for periods.

A change made under one scope is written with `NULL` in the dimensions it covers entirely.
The row comes from a later layer, so the most-specific rule lets it win over the rows of the base layer.

The diff registration (the `changes` table) currently merges horizons and scenarios per subject, so its before and after values are arbitrary where they differ.
It gets one column per dimension that a layer row names, with `NULL` for every value.
`getScenarioChange` and `getScenarioChangeValues` in `queries.ts`, the change markers of the tables, and the drawer read it through the same most-specific rule.

### Statistics of `p` per selection

`manta.snapshot` in `packs.py` gets one column per selection dimension instead of a `period` column that is `''` when the snapshot has no such field.

The browser table of `p` statistics on `feat/level-stats-table` groups by period and season, and `readStats` keeps the rows of the selected period.
Every selection dimension that splits `p` becomes another column of that table, of its `GROUP BY`, and of the condition in `readStats`.
The table is filled once per revision with every value, so a change of selection filters its rows again but does not fill it again.

## Consequences

Build and Inspect show each horizon of open-tyndp with its own capacities and active entities.
Their totals no longer add the two horizons together.
A record from another framework gets the same behaviour as soon as its schema stores attributes over a snapshot field.
PR #624 can be rebased onto this design, because its selection type and its time-series filter stay.

`attribute_summary` grows by one row per value for each attribute over a selection dimension.
On open-tyndp, the static rows of all layers grow from about 72,700 to about 120,400, by two thirds.
Every reader of static values has to pass the selection, so a reader that forgets it falls back to rows of every value.
The datarecord session and the frontend change, but the backend and the runner do not.

A snapshot field without a dimension of its own, such as a weather year that exists only in `snapshot`, holds no static value per weather year.
A series cannot be stored once for every weather year either.
Both need `datarecord` to accept a snapshot with one field left `NULL`, and per-field `varies` flags in the owner map.

The build-year rule depends on the name `period`.
Revisit this when a framework stores investment periods under another name.
