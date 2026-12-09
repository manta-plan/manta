<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 637: Publish the results of a finished run as references

| ADR        | 637                                                                                                                                                                                       |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status     | Accepted, 9 December 2026. Implemented in the pull request that adds it, stacked on [#585](https://github.com/manta-plan/manta/pull/585) (the reference routes of [ADR 303](0303-read-and-edit-datarecord-stores-through-one-session-container-per-user-and-project.md)). |
| Decided in | The issue [#637](https://github.com/manta-plan/manta/issues/637). TODO: the author states in their own words who decided this and where.                                                  |

> [!NOTE]
> The rest of this ADR was drafted with AI assistance.
> The author reviews it, and writes the intent above and completes the "Decided in" row in their own words.

## Context

Inspect and Analyse list the results of a project from the references of its store that have the kind `result`.
A reference is a named pointer to a revision in the store's `store.json` ([ADR 303](0303-read-and-edit-datarecord-stores-through-one-session-container-per-user-and-project.md)).
The kind of a reference comes from the revision's `manta.kind` metadata.
The seeded example results carry that metadata, and `base/overnight` and `base/dispatch2050` point to them.

A finished run writes its step outputs as new revisions in the project's own store, with no `manta.*` metadata and no reference.
The blocks commit with `store.commit(..., parent=rev)` and no metadata, and the metadata of a committed revision cannot change.
So the results of a run exist in the store, but Inspect and Analyse never list them ([#637](https://github.com/manta-plan/manta/issues/637)).

Constraints:

- A result must appear in every reader that already lists references, with no change in that reader.
- The metadata of a revision is immutable, so the kind must live somewhere else.
- The MVP adds no tables to Postgres ([#283](https://github.com/manta-plan/manta/issues/283)).
- The blocks, the runner, and the playbook library stay as they are.

## Decision

When a run has finished, the backend publishes the output revision of each result step as a reference in the store's `store.json`.
The reference carries its own `kind`, so Inspect, Analyse, and the session registrations see the result without a change of their own.
The frontend asks the backend to publish once for each completed run it sees.

Other options were considered:

- The frontend derives the results from the runs API.
  Inspect and Analyse read references through the datarecord session, so each reader would need a second source, and the results would not be in the store.
- Blocks stamp `manta.kind` in the revision's metadata.
  This changes every block and the runner, and it cannot repair the revisions that existing runs already wrote.
- The backend publishes lazily, when a reader lists the references.
  A read would then write, and every listing would pay for a Prefect lookup.
- A Prefect automation, or the runner, calls the backend when a run ends.
  This adds a second trigger and a credential for a caller outside the app, and a missed event has no retry.
- A table of results in Postgres.
  [#283](https://github.com/manta-plan/manta/issues/283) decided against new tables for the MVP, and a second source of truth would drift from `store.json`.

## Design

```text
Frontend: a run is COMPLETED
   |  POST /v1/projects/{project}/runs/{run}/results
   v
Backend run service
   |  store.json already has references with run == {run}?  yes -> return them
   |  read the run's step outputs from Prefect
   |  keep the completed steps whose block is in RESULT_BLOCKS
   v
DatarecordReferenceService.add_references: one conditional write of store.json
   |
   v
Frontend: refreshRevisions(), then Inspect and Analyse list the results
```

1. A result is the output revision of a completed step whose block is in the backend constant `RESULT_BLOCKS`.
   The constant holds `overnight_capacity_expansion`, `myopic_capacity_expansion`, `perfect_capacity_expansion`, and `rolling_horizon_dispatch`.
   A step that did not run, or did not complete, produces no result.
2. A reference has the name `<base>/<step id>-<first 8 hex of the run uuid>`, for example `base/expansion_overnight-1a2b3c4d`.
   Its `revision` is the step's output revision, and its `base` is the scenario reference whose revision was the run's input revision.
   Its `label` is the label of that scenario, a colon, the block title, and the run, for example `Base case: Overnight capacity expansion (run 1a2b3c4d)`.
   Its `kind` is `result`, and `StoreReference` gains the optional fields `kind`, `run`, and `step`.
3. `DatarecordStoreService.list_revisions` reports the `kind` of a reference as `reference.kind`, and falls back to the revision's `manta.kind`, so the seeded results keep working.
4. All references of one run go into one conditional write of `store.json`, through the ETag retries of ADR 303 and its rule of 503 after five 412 answers.
   A name that exists stays as it is, so publishing twice changes nothing.
5. `POST /v1/projects/{project_uuid}/runs/{run_uuid}/results` checks that the user owns the project, like the other run routes.
   It answers 200 with the result references of that run, new and existing, and an empty list for the seeded example run.
   It answers 404 for an unknown run and 403 for a run of another project.
   It answers 409 when the run is not completed, or when its input revision is not a scenario reference of the store.
6. If `store.json` already holds references with the run's uuid, the route returns them without reading Prefect.
7. The frontend calls the route once per page load for each run it sees as completed, on first sight and on the change to completed, and then calls `refreshRevisions()` on the store.

The blocks, the runner, the playbook library, the datarecord session, and the Postgres schema do not change.

## Consequences

Inspect and Analyse list the results of a finished run, under labels such as `Base case: Overnight capacity expansion (run 1a2b3c4d)`, after the frontend refreshes.
Because the references live in `store.json`, the results survive the deletion of the run and travel with every copy of the store.
The `kind` lives on the reference, so revisions that earlier runs wrote can be published without touching their metadata.

A run that only the REST API has seen is published when someone calls its `POST`, because the frontend triggers publishing and nothing else does.
Each completed run costs one extra `POST` on every page load, and only the first one reads Prefect and writes the store.
The backend gains a route, a method on the reference service, and three fields on `StoreReference`, and the frontend gains the call and the refresh.

`RESULT_BLOCKS` is a stopgap.
A flag on the block's specification would replace the constant, and needs a change to the blocks.

This ADR is stacked on #585, which must merge first, because it uses that pull request's writer of `store.json`.

Revisit these after the MVP:

- Publishing from a Prefect automation, or on the first read, so that no page load has to trigger it.
- The flag on the block's specification in place of `RESULT_BLOCKS`.
- The cost of one `POST` per completed run on each page load.
