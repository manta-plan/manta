<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 755: Keep the scenario a run was created from on the run

| ADR        | 755                                                                                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Status     | Accepted, 13 December 2026. Implemented in the pull request [#756](https://github.com/manta-plan/manta/pull/756) that adds it.                                          |
| Decided in | The issue [#755](https://github.com/manta-plan/manta/issues/755). TODO: the author states in their own words who decided this and where.                                |

> [!NOTE]
> The rest of this ADR was drafted with AI assistance.
> The author reviews it, and writes the intent above and completes the "Decided in" row in their own words.

## Context

A run starts from a revision of a store, and a scenario is a reference of that store that points to a revision ([ADR 303](0303-read-and-edit-datarecord-stores-through-one-session-container-per-user-and-project.md)).
The run pages and the Analyse run pickers name a run after its scenario and number it among that scenario's runs.

A run kept no record of its scenario.
The backend worked it out on every read, as the scenario whose reference points to the run's revision now.
Saving a scenario moves its reference to a new revision, so every earlier run of the scenario lost its scenario and its number ([#755](https://github.com/manta-plan/manta/issues/755)).
Working it out from the revision alone is not possible in general: several scenarios can point to one revision, and a scenario that moved or was deleted points to none.

Constraints:

- A run is a row of Postgres with its flow run in Prefect, and the store's `store.json` is written only by the backend.
- The revision a run started from must stay what it executed on.
- Runs that exist already have no scenario stored, and nothing can recover it.

## Decision

The run keeps the name of the scenario reference it was created from, in a nullable `scenario` column of `runs`.
The request that creates the run gives it in `data_record.scenario`, and the backend refuses a name that is not a scenario of the store or does not point to the revision the run starts from.

Other options were considered:

- Keep inferring it from the revision.
  This is the bug.
- Keep the scenario in the parameters of the Prefect flow run, beside the revision.
  A row of `runs` already holds what Manta knows about a run, and the listing reads Prefect only for status and times.
- Keep the number as well.
  The number is a count over the runs of the scenario, so it follows from the stored names, and a stored number would not renumber after a run is deleted.
  It can be stored later if it needs to survive that.
- Keep the store with the name, so a rename can update the runs.
  The web app does not rename a scenario, so this is deferred until it does.

## Design

```text
Frontend: New Run panel, a scenario is picked
   |  POST /v1/runs  { data_record: { store_url, revision_uuid, scenario } }
   v
Backend run service
   |  the store lists the reference: a scenario, not a result, at revision_uuid
   |  else 422
   |  runs.scenario = scenario
   v
GET /v1/runs, GET /v1/runs/{run}
   scenario = runs.scenario, else the scenario that points to the run's revision now
   number   = the run's place among the runs of that scenario, by creation time
POST /v1/projects/{project}/runs/{run}/results
   base = runs.scenario if the store still has it and it is not a result,
          else the scenario that points to the run's revision now
```

- `runs.scenario` is `NULL` for a run created without a scenario and for a run with a snapshot.
- The name, its revision, and its kind are read from one listing of the store, so a reference deleted during the check is not taken for a scenario.
- Publishing the results does not require the scenario to still point to the run's revision, so a run publishes after its scenario was edited.
- The frontend sends the scenario the user picked, and shows the stored one.

## Consequences

- A run keeps its scenario and its number through edits of the scenario.
- The scenario is stored by name. A scenario that is renamed or deleted through the API leaves its runs with a name the store no longer has: the Run pages show the old name, and Analyse lists the run's result with no number. The web app does not rename a scenario.
- A run that exists already, or that is created without `data_record.scenario`, is placed as before, so it can still lose its scenario, and it can change the numbers of the runs after it when it does.
- The number is still derived, so deleting a run renumbers the runs after it.
- The backend, the API schema, and the New Run panel change.
- Revisit when the web app can rename a scenario, or when the number must survive deleting a run.
