<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR NNNN: Build a scenario's changes from its own layers

| ADR        | NNNN                                                    |
| ---------- | ------------------------------------------------------- |
| Status     | Proposed                                                |
| Decided in | PR [#NNNN](https://github.com/manta-plan/manta/pull/NNNN) |

<!-- The author writes their intent and motivation here, by hand. -->

> [!NOTE]
> The rest of this ADR was drafted with AI assistance.
> The author reviews it, writes the intent above, and completes the "Decided in" row in their own words.

## Context

The web app shows what each scenario changed against the scenario it was made from.
For this, the frontend registers one diff per scenario in the datarecord session, between the scenario's revision (`after`) and its fork point with its parent (`before`).
The session answers with the table `<prefix>.changes`, which has one row per attribute and subject whose value differs, as the [`datarecord-session` README](https://github.com/manta-plan/manta/blob/main/datarecord-session/README.md) describes.
A subject is the entity, bus, carrier, or other label that a row of an attribute is about.
The Scenarios panel sums up these tables for every scenario, and the record is not ready until it has, so loading a project waits for the diffs of all its scenarios.

Until this decision, the session built a diff by comparing both revisions whole.
It registered `before` and `after` again as schemas of their own, which folds every layer of each revision into its views.
For each attribute that the layers between them wrote, it then joined the whole views of both revisions and kept the rows whose value differs.
Registering the two revisions again cost most, 1.6 to 2.4 s of each diff measured on its own.
The joins matter where an attribute varies by snapshot: it is joined over every snapshot of every entity, although a scenario changes a handful of them, which cost t335 1.6 s for one attribute.
The session builds registrations one at a time, so these costs add up over the scenarios of a project.

On the open-tyndp store, with six scenarios, the six diffs took 8.66 s in a session with one DuckDB thread and 2.4 GiB of memory, as deployed.
The largest, t335, took 2.77 s.
What the scenarios write is small by comparison.
Their layers hold 86 to 304 rows of attributes each, and their `changes` tables have 63 to 161 rows.
t335 writes 20 attributes, but 9 of them hold only rows for 9 new DC links and 8 hold only NULL values for those links, so only 3 touch entities of the base.

## Decision

A scenario's changes are what its own layers wrote, so the session builds `changes` from those layers and looks up only the old values they replace.
It reads `before` only at the labels the layers name and registers neither revision again.
A diff whose `before` is not an ancestor of `after` is refused, because it has no layers of its own to read.
So is a diff whose layers hold crossing rows, which [Crossing rows](#crossing-rows) describes.

Other options were considered:

- Keeping the full comparison, but reusing views of revisions that are registered already, saves the registrations but keeps the joins of whole views, which still scan every snapshot of a series a scenario touches.
- Reading the layers alone, with no `before`, loses the old value, so a change can no longer say from what to what, by what ratio, or by how much.
  A value that a layer restates unchanged would also show as a change.
- Naming the keys to look up as literal `IN` lists, in place of semi-joins, is often slower.
  It helped only because of the scan of `STRUCT` keys that [Open questions](#open-questions) describes.
- Storing the summary per attribute when a revision is committed adds a cost to every commit and a stored table that `datarecord` would have to define.
  Revisions stored before it would still need the summary computed.
- Keeping the full comparison as a fallback for other pairs is a second implementation of the contract of `changes`, for pairs the frontend never asks for.

## Design

A diff starts when the frontend registers it with `PUT /registrations/{name}`, naming `after` and `before`.
The session walks the ancestry of `after` until it meets `before`, and refuses the diff with a 422 and the code `diff_refused` if it never does.
The revisions it passed on the way are the layers that make up the scenario, and their manifests list the attributes they wrote.
Only these attributes can have changed, so they are the only ones the build compares.

The session opens each of these revisions on its own as a layer, with `Store.layer` of `datarecord`.
It reads the rows and axes of each layer through the layer's one source (`Record.sources`), without folding them, and pads them to the columns of the full record with `with_columns`.
Only `before` is read through the fold of `datarecord`, and the app has already paid for that fold when it registered the view of the base.

Before it reads any values, the session runs one survey statement for the whole diff, over the keys of the layers' rows and the owner map of `before`.
For each attribute, the survey finds the patterns of dimensions that the layers' rows name, the subjects that `before` already knows, and the dimensions that `before`'s rows leave NULL, meaning they hold for every label there.
The rest of the build uses these answers to skip work.
A row whose subject `before` does not know is new, so it needs no old value, and a NULL that a layer writes for a new subject is no change at all.
An attribute whose rows are all new subjects therefore needs no read of `before`, and an attribute with no rows left needs no statement.

Every saved edit of a scenario adds a layer, so a scenario usually spans several layers, and a later edit can overwrite an earlier one.
The session folds the layers newest first: a row of a newer layer takes over the rows of older layers that its key in the owner map covers, that is, the rows equal to it on every dimension the key names.
`datarecord` folds a record the other way, from the oldest layer, and has no fold for part of a chain, so the session folds the layers itself.

A layer can also remove labels, by restating a dimension without them.
For each dimension a layer restates, the removed labels are those that `before` or an earlier restatement held and the last restatement lacks.
The rows of `before` that name a removed label become changes with `after` NULL.

The folded rows then meet `before`, in one SQL statement per attribute.
Each row is joined with `before`'s value at its exact labels.
Where `before` has no row there, it takes the value that `before` stores for every label of one of the row's dimensions, the most specific first, which is how `datarecord` resolves a value.
A row whose value is not distinct from the old one restates it and is dropped.

One case has no single old value.
A layer can store one value for every label of a dimension where `before` held values that vary along it, such as one marginal cost in place of a time series.
The owner map of `before` flags the dimensions its values vary along.
Such a row gives one change, with the new value as `after` and `before` NULL, and the session does not read the values it replaces.
The new column `before_varies` of `changes` holds the owner map's flags, a `STRUCT` with one `BOOLEAN` per dimension of the schema, and every flag is false on the other rows.
The frontend turns the flags into the list of dimensions and words such a change as "replaces a time series with 0.7" or "replaces values per scenario with 0.7".

Finally, the rows are grouped per subject, as before this decision.
An attribute over `connection` is reported per entity and the bus of its port.
A value that varies by snapshot gives the number of rows that differ and their median ratio of after to before.

The statements are templates of `datarecord` (`Workspace.templates`), with the reads of `before` from `Record._read` nested in them.
A session therefore reuses the shape of a query across diffs and binds each statement once.
The build is in `_create_diff` in `session.py` and `changes_select` in `changes.py`.

### Crossing rows

Two rows cross when each names a dimension that the other leaves NULL.
Say an older layer sets the cost of wind to 6 for the scenario `central`, in every planning horizon, and a newer layer sets it to 5 for every scenario in 2030 and 5 in 2040.
Neither key covers the other, so the fold keeps both.
`datarecord` resolves the point where they meet, `central` in 2030, to the newer value, 5, so against a base of 5 nothing changed.
The build compares rows as they are stored, not at those points, and would report `central` as changed from 5 to 6.
The session therefore refuses such a diff with `diff_refused`.

A fix would resolve each subject with crossing rows point by point, over the labels of `after`: the newest layer first, then the most specific row within it.
It would then compare with `before` at those points.
A fold from the newest layer needs no overlap rows for this, but no open-tyndp scenario has crossing rows, so the fix waits for one that does.

## Consequences

The times below are medians of three runs on open-tyndp, alternating between both designs, with one DuckDB thread, 2.4 GiB of memory, and a load average of 3.6 to 4.4.
As the app does, each run first registered the view of the base, which took 0.90 s with both designs.

| Diff | Before this decision | With this decision |
| --- | --- | --- |
| t335 | 2.77 s | 0.17 s |
| t1106 | 0.76 s | 0.09 s |
| t339 | 0.72 s | 0.07 s |
| s1001 | 1.43 s | 0.13 s |
| s1013 | 1.45 s | 0.13 s |
| s1035 | 1.48 s | 0.12 s |
| All six | 8.66 s | 0.70 s |

Of the 187 ms that t335 took under the profiler, the survey takes 60 ms, the templates 36 ms, creating the table 28 ms, the removed labels 14 ms, the layers' rows 14 ms, and the read of `before` 13 ms.
The build gives the same rows as the full comparison on all six diffs, except where the full comparison was wrong: a series replaced by one value now gives one row with its `before_varies`.

The session can no longer compare two revisions that do not descend from each other, and it refuses crossing rows.
The contract of `changes` gains `before_varies`, so the frontend's queries of `changes` and its wording of a change change with it.

### Open questions

- `changes` groups per subject only, so where a value differs per planning horizon or scenario, `before` and `after` come from any of them.
  The fix is designed in [#1034](https://github.com/manta-plan/manta/pull/1034): `changes` gets a column per dimension that a layer row names, such as `planning_horizon` and `scenario`, with NULL for every label, and the web app reads it through the most-specific rule against the page's selection.
- A removed entity shows only for the attributes that the layers wrote.
- The build uses parts of `datarecord` that are not public: `Record._read` and the fields of `Templated`, `Record._fold.owner_map`, `datarecord.templates.text` and `Plan`, and `flag_type` and `with_columns` from `datarecord.schema.schema`; whether `LayerSource`, read through `Record.sources`, is a public interface is not settled either.
  `datarecord` has to make these public, and to say whether `LayerSource`, as `Record.sources` gives it, is a public interface.
- A read of `before` over an existing connection scans the whole series, because DuckDB 2.0.1 pushes no join filter into a Parquet scan when the key is a field of a `STRUCT`.
  It scans 754,279 rows, where the same key as a column of its own scans 34,954.
  No open-tyndp scenario hits this.
  [duckdb/duckdb#28506](https://github.com/duckdb/duckdb/pull/28506), merged on 11 November 2026, fixes it on DuckDB's main branch, so upgrading DuckDB to the first release that contains it resolves the scan.
  A nightly build has yet to confirm this.

Two changes are left to separate work: making the record ready without waiting for the summary of the changes, and reading `changes` fewer times per scenario.
