---
tags:
  - Manta developers
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Run lifecycle

This page follows a playbook from the moment its blocks are built into an image to the moment a user reads its result.
It starts with the calls of one run, then covers what happens before any run, while a user prepares a run, when the run starts, inside each step, and when something fails.
It is for Manta developers and assumes you have read [The parts of Manta](../parts.md).
Prefect runs each playbook and each of its steps as one run of a flow (a flow run), as [Orchestration with Prefect](orchestration.md) explains.
Manta checks a playbook against the description of every block (the catalogue).
Each step receives and returns a pointer to one revision of a data record (a record): a store URL, a revision uuid, and an optional selection.

## A run from click to result

One playbook run passes through the backend, Prefect, both workers, and one container per step.
The diagram below shows the calls of one run in order.

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant API as Backend
    participant DB as Postgres
    participant P as Prefect server
    participant PW as Playbook worker
    participant BW as Block worker
    participant C as Block container
    participant S3 as Object store

    B->>API: POST /v1/runs (project, playbook, inputs, settings, starting record)
    API->>API: Check the inputs and settings against the catalogue
    API->>S3: Check that the starting revision exists in the project's storage
    API->>P: Start a run-playbook flow run (document, input values, record, catalogue)
    API->>DB: Insert a run row with the flow run id
    API-->>B: 201 Created, with the run's uuid
    PW->>P: Pick up the run-playbook flow run
    PW->>PW: Check the playbook again and work out the active steps
    loop Each active step, in order
        PW->>P: Start a run-block flow run (block, step path, settings, record, image)
        BW->>P: Pick up the run-block flow run
        BW->>C: Start a fresh container from the environment's image
        C->>S3: Read the input revision, write a new revision
        C->>P: Publish the output record as a table artifact
        C->>P: Report the flow run as completed
        PW->>P: Read the output record from the table artifact
    end
    PW->>P: Report the run-playbook flow run as completed
    B->>API: GET /v1/runs/{uuid}/steps
    API->>DB: Read the run row
    API->>P: Read the flow run and its child flow runs
    API-->>B: Status of each step
```

The backend takes part in calls 1 to 6 and again from call 17, when the web app asks for the state of each step.
Between those calls, the run passes only between Prefect, the two workers, and the block containers, so it carries on while the backend restarts.
Each step reads the model from the revision that the step before it wrote and gets the record of that revision from the playbook worker.

[When a run starts](#when-a-run-starts) gives the reasons for calls 1 to 6.
[Where a playbook is checked](#where-a-playbook-is-checked) compares the check of call 2 with the check of call 8.
[Dispatching the steps](#dispatching-the-steps), [Inside a block container](#inside-a-block-container), and [How data moves between steps](#how-data-moves-between-steps) follow calls 9 to 15.
[Following a run](#following-a-run) covers calls 17 to 20.

## Before any run

A run needs three things that are in place before any user can prepare or start a run: an image for each block environment, the work pools and deployments, and the catalogue.

Each block environment has its own image, which contains `playbook-library`, the environment's own dependencies, Prefect, and `runner`.
For the `pypsa` environment, the one-shot `block-image-builder-pypsa` service builds this image from `docker/block-image.Dockerfile`.
`MANTA_ENV_IMAGES` lists the image of each environment by name.

The work pools and deployments come from a second one-shot service, `playbooks-provision`, which runs `python -m runner.deploy` to create or update all of them.
It also pins each image in `MANTA_ENV_IMAGES` to its digest and gives the pinned images to the `run-playbook` deployment.
A tag such as `block-prefect-runtime:pypsa` moves to each new build, but a digest identifies one build.
So the image of a step identifies the block code that ran in it.
The two workers start once `playbooks-provision` has finished.

Each playbook library builds its catalogue in its own environment, because only there can its blocks be imported.
`playbook-library` commits the result as `catalogue.json`.
The backend reads that file from the installed package and passes it to every run.

The block image, the catalogue, and the backend all use the `playbook-library` package in this repository.
To add a block, you currently regenerate the catalogue, rebuild the block image, run `playbooks-provision` again so that it pins the new image, and run the backend with the new `playbook-library`.
[What Manta will become](../../roadmap/what-manta-will-become.md#playbook-libraries-outside-this-repository) describes how that is meant to change.

## While a user prepares a run

While a user prepares a run, the backend starts no flow run and no solver.
It serves the playbooks and their settings from the catalogue, without importing a block, and reads the project's data record only to check a run against it.

`GET /v1/playbooks` lists the playbooks `playbook-library` ships.
`GET /v1/playbooks/{playbook_id}` returns one: its inputs, its steps as written in the playbook, and the summary and settings schema of each block.

`POST /v1/playbooks/{playbook_id}/validate` checks a set of input values and settings against a data record and returns every issue it finds.
The request names the project and the revision that the run would start from.
From that revision the backend reads the names of the properties, and the labels of the dimensions that the playbook refers to, such as the periods.
A revision never changes, so the backend keeps what it read for the next check.
It answers with HTTP 200 even when it finds issues, because an editor calls it while the user types, when issues are the expected answer.
Each issue states its step path and, where one is at fault, its settings path, so an editor can mark the right step and the right field.
It also returns the plan of the run: the steps and the inputs that the input values leave out, and the settings and the selection of each remaining step.
For each remaining step, the plan also lists the properties that its settings can refer to, which include those that earlier steps create.
An issue with a setting or with a label of the data record leaves the plan complete, but an issue with an input value leaves only the list of unused inputs.
An editor cannot work these out for itself, because only the backend evaluates the `if` and the `${{ }}` expressions of a step.

The web app keeps a run that a user has set up but not started (a draft run) in the browser's local storage, because the backend stores no drafts.
It builds the form of a draft run from the first two endpoints.
A field that takes a label, such as a period, offers the labels of the data record, and a setting that names a property offers the names from the last check.
The **New Run** panel checks the input values in the same way before the draft run exists, against the scenario that the user picked.
The web app calls `validate` with the input values and the settings when the user opens a draft run, and again 300 ms after the last of a series of edits.
It has no copy of the rules of a block, so the last answer decides everything the page shows: the issues, the steps, and the inputs.
While an issue with an input value leaves no plan, the page shows no steps and no settings.
Each issue appears on its field, at the top of the settings of its step when no single field is at fault, or in a list below the inputs.
The user can start the draft run only while the last answer is about the current values and has no issues.
The web app then sends `POST /v1/runs`, which makes the same checks again (see [When a run starts](#when-a-run-starts)).
[Start and follow a run](../../howto/start-and-follow-a-run.md) describes these steps in the web app.

## When a run starts

`POST /v1/runs` does eight things, in this order:

1. It finds the project and refuses a user who does not own it.
2. It finds the playbook in `playbook-library` by its id, the stem of its filename.
   The request contains the input values under `playbook.inputs` and the settings of each step under `playbook.settings`, keyed by step path such as `plan/expansion_myopic`.
3. It opens the revision that the run starts from.
   It refuses the run with HTTP 403 if the store is not a folder of the project's own storage.
   It refuses the run with HTTP 404 if the store has no such revision.
4. It merges the solver threads that [the block CPU limit](orchestration.md#how-much-memory-and-cpu-a-block-may-use) sets into each step's `with`, then the request's settings, using `apply_settings`.
   It then checks the playbook against the input values and the contents of the revision.
   If it finds any issues, it refuses the run with HTTP 422 and returns every one of them.
5. When the request names a `scenario` under `data_record`, it checks that the store has a scenario of that name, which is not a result and points to the revision the run starts from, and refuses the run with HTTP 422 if not.
6. It counts the user's active runs and refuses the run with HTTP 429 if they already have [as many as one user may have at once](orchestration.md#how-many-runs-one-user-has-at-once).
7. It starts a `run-playbook` flow run, without waiting for it.
   The flow run gets the playbook document with the merged settings, the input values, the starting record, and the catalogue.
8. It inserts a `runs` row that has the project, the playbook name, and the flow run id, with the inputs, the settings, and the scenario as the request gave them.

The request currently states the starting record, as a store URL and a revision uuid under `data_record`, because the backend does not look up a project's model for itself.
The run writes its revisions into that store, which is why the store has to be one of the project's own.

!!! note "Runs that start from a project's model"

    We plan to record in Manta's own database the layers of a data record that each run reads and writes, as [The layers of a run](../../roadmap/what-manta-will-become.md#the-layers-of-a-run) describes.

The flow run receives the playbook as its document, not as a name.
The run uses the playbook as it was at step 7, even if the library changes a second later.
The backend also reads that document back from the flow run when it reports the run's steps.

## Where a playbook is checked

Manta checks a run's playbook, input values, and settings in three places, each with what it can see:

| Where                      | What it checks against                     | What it can catch                                                                         |
| -------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------- |
| The backend                | The catalogue's JSON schemas, and the names and labels in the starting revision | Every structure, reference, input, dimension, settings, and environment problem           |
| The `run-playbook` flow run | The catalogue it was handed                | The same, except for names and labels that the data does not have, before any block container starts |
| The `run-block` flow run   | The block's own configuration              | The same settings again, then what the block checks in the data                           |

The backend checks first, so that it refuses a run that cannot work before anything is queued.
It checks the input values and settings that the run carries, because the input values decide which steps run and so which checks apply.
A check made without them could pass a run that then fails.

`run-playbook` checks again because `execute_playbook` always checks before it runs anything.
Any caller that dispatches a playbook gets the same check, whether or not it is Manta's backend.
The second check is cheap, because it uses only data and imports nothing.

The block's own configuration is the last check.
The backend has already checked the same types, required settings, unknown settings, and rules between settings, because they are all in the block's JSON schema.
Once the block runs, it can also check its settings against the data.
For example, `rolling_horizon_dispatch` refuses a `horizon_hours` that is not a whole number of snapshots.

## Dispatching the steps

The playbook worker picks up the `run-playbook` flow run.
The flow rebuilds the playbook from its document: it parses the JSON, looks up each step's block in the catalogue, and follows nested playbooks.
It imports no block, reads nothing from the object store, and loads no modelling framework, which keeps the `runner` image small.

Before any step runs, `execute_playbook` works out two things from the input values: which block steps run and the settings of each step from its `with` and those values.
Then, for each of those steps in order, it:

1. starts a `run-block` flow run with the block's name, the step's path of ids, the settings, the input record, and the image of the block's environment
2. waits for that flow run to end and takes the record it returns as the input record of the next step

A nested playbook runs inside the same `run-playbook` flow run.
Its blocks become child flow runs of the top-level run, each named after its path of step ids and its block.

### Reusing an earlier output

Manta does not run a step again when an earlier run already wrote its output.
Before the worker starts a `run-block` flow run, it looks for an output of the same block class, written with the same settings from the same input record, in the same image.
If it finds one, it takes that output as the input record of the next step and starts no container.
So when you run a playbook again with one setting changed, only the step with that setting and the steps after it run again.
A step's path of ids plays no part in the match, so a different playbook that runs a block with the same settings on the same input reuses the output too.

Manta currently treats every block as deterministic: the same block code, settings, and input record give the same output.
Because a record never changes once it is written and provisioning pins each image to a digest, the block, the settings, the input record, and the image identify an output.
A block whose output varies from run to run would therefore be reused when it should run again.
One example is a block that samples at random without a seed among its settings.

The settings are compared after the block's defaults are filled in, as the block receives them.
A step that leaves a setting out therefore matches a step that writes out its default value, also inside nested groups of settings.
Defaults inside a list of settings groups, or inside a setting that takes anything besides one group or no value, are not filled in, so there a left-out default and a written-out one run separately.

The defaults come from the catalogue the run was started with, so an output is reused only for a run whose catalogue describes the block's settings in the same way.
This matters for a run that waits in the queue while provisioning installs a newer image: its catalogue may then give a default that the new image does not use.
Such a run matches no earlier output.
Its block refuses to start once it finds that its own settings differ from the catalogue's.
Start the run again to run it in the new image.

The worker finds earlier outputs through table artifacts in Prefect.
After a step completes, the worker publishes one, keyed `block-cache-` followed by a hash of the block, the settings, the input record, the image, and the catalogue's description of the block's settings.
It publishes none for a step that fails.
Deleting a project deletes these artifacts with its runs, as it deletes the data records the outputs are stored in.

A reused step appears among the run's steps as a completed `run-block` flow run with the state name `Cached`.
It has an output artifact of its own, which holds the reused record.
The REST API reports it as a `COMPLETED` step with `cached: true`.
The Run tab labels it **Reused**, with a link to the run that computed the output.

## Inside a block container

The block worker starts a fresh container from the image that the flow run was started with.
The process in that container is the first to import the block's class.
It is also the only process that can.

`run-block` imports the block's class from the module that the catalogue lists for it, and no other block module.
It checks the settings against the block's configuration, creates a fresh instance of the block, and calls `run` with the input record.
The block reads its input revision from the store, does its work, and writes its result as a new revision.
`run-block` then publishes the new record as a table artifact on its flow run, through the Prefect API.

The container gets the Prefect API address and login and the object store address and credentials.
It learns which block to import from the parameters of each `run-block` flow run.
It gets no route to the application database or the identity provider.

## How data moves between steps

Steps run in separate containers, possibly on separate machines, and share no memory and no file system.

```mermaid
flowchart LR
    a["Step A<br/>(block container)"] -- "Writes a revision" --> store[("Datarecord store<br/>(object store)")]
    a -- "Publishes the record" --> results[("Table artifact<br/>(Prefect API)")]
    results -- "Reads the record" --> pw["Playbook worker"]
    pw -- "Passes the record" --> b["Step B<br/>(block container)"]
    store -- "Reads the revision" --> b
```

Two paths have to work for a step to read the step before it.
The record goes through a table artifact in Prefect to the playbook worker, which passes it to the next step.
The model data goes through the `datarecord` store: one container writes it and the next reads it.

The model data is on the object store, because a shared volume would tie every container to one machine.
The table artifact is in Prefect's database, which every container reaches through the Prefect API.
Because a record is a pointer, the playbook worker passes records along without opening the object store.
It has no object store credentials in its environment.

## Following a run

!!! warning "Work in progress: diagram"

    A diagram is planned here: The states of a run.
    It answers which states a run and a step can be in and what moves them, for Manta developers.

The backend reads a run's state, steps, and log from Prefect on every request, because [the `runs` table](orchestration.md#the-runs-table) has no column for them.
The [REST API](../../reference/backend/rest-api.md) reference lists the arguments and the response of each endpoint below.

`GET /v1/runs/{run_uuid}` returns the state of the run's `run-playbook` flow run, with the times it started and ended.
The response also names the scenario that the run started from, the run's `number` among the runs of that scenario, and the revision of its results once they are published.
The scenario is the one that the run was created with, which Manta keeps on the run's `runs` row.
Manta reads the other two from the project's stores, not from Prefect.
For a run created without a scenario, such as an older run, it also reads the scenario from the stores: the one whose reference points to the run's revision now, so the run has none once that scenario has been saved to a new revision.
The number is the run's position among the runs of that scenario that the project has now, in the order they were created.
`GET /v1/runs?project_uuid=<uuid>&scenario=<name>` lists the runs of one scenario, oldest first by `number`.

`GET /v1/runs/{run_uuid}/steps` returns the state of each top-level step of the playbook.
The backend reads the run's child flow runs from Prefect and matches each to a step by the step name it was started with.
Because each step keeps the name it has in the playbook, a drawing of the playbook can show the state of each step.
A step has the state of its flow run, with these additions:

- A step that the input values switch off is `SKIPPED`.
- A step with no flow run yet is `NOT_STARTED`.
- A run or a step that exceeded its timeout is `TIMED_OUT`, not `FAILED`, so a caller can tell the two apart.
- A step that runs a nested playbook is currently `UNKNOWN`, because it has no flow run of its own.

`GET /v1/runs/{run_uuid}/logs` returns the log of the `run-playbook` flow run, together with the run's state.
From the state, a caller can tell whether the log is still growing.
A block's own log is on its `run-block` flow run.
With `?step=<name>`, the endpoint returns the log of that step's flow run instead, such as the solver log or a traceback.
Each line starts with the time Prefect recorded for it, in UTC.
A step with no flow run yet has no lines.
For a name that matches no top-level step of the playbook, the endpoint returns `404`.
One request returns at most 200 lines, so a caller pages through a log with `?offset=<n>` until a request returns none.

The example run in a new account's example project has no flow run.
The backend seeded it from a finished run and keeps a copy in its own database.
It returns the run's state, steps, and logs from that copy, paged in the same way.

## Stopping a run

`POST /v1/runs/{run_uuid}/cancel` stops a run for the user who owns it.
The backend asks Prefect to cancel the `run-playbook` flow run, because only the worker can reach the processes of a run.

A flow run that is still `SCHEDULED` has no worker yet, so Prefect sets it to `CANCELLED` at once.
Prefect sets a claimed or running flow run to `CANCELLING` instead.
The playbook worker then ends the process of that run.
On its way out, the process cancels the step it was waiting for, as it does [when the playbook timeout passes](orchestration.md#how-long-a-run-may-take).
The container of that step then stops.
The step ends as `CANCELLED`, then the run does.
If the process ends without cancelling its step, the `cancel-unawaited-playbook-steps` automation cancels the step after [the heartbeat timeout](orchestration.md#what-ends-a-run-whose-process-is-gone).

The worker misses a cancellation that arrives while it is starting the process of the run.
That process refuses to run a flow that is being cancelled and exits.
Nothing else then ends the flow run.
For that case, the `finish-playbook-run-cancellations` automation sets a `run-playbook` flow run to `CANCELLED` once it has been `CANCELLING` for 60 seconds.

The endpoint returns the run as it is after the request, with the status `CANCELLING` or `CANCELLED`.
A second request for a run that is already `CANCELLING` changes nothing and returns the same.
For a run that has already finished, the backend refuses the request with HTTP 409.
It does the same for a run that finishes before Prefect accepts the cancellation.

A `CANCELLING` run still counts toward [its user's limit](orchestration.md#how-many-runs-one-user-has-at-once), because its step uses a container until it is `CANCELLED`.
The revisions that finished steps wrote stay in the `datarecord` store.

## When something fails

The table below shows where each failure stops and who notices it.

| Failure                                       | What happens                                                                                     | Who notices                         |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------- |
| The input values or settings have issues      | The backend refuses the run with HTTP 422 and every issue. It queues nothing.                    | The user, at once                   |
| Prefect is unreachable when a run starts      | `POST /v1/runs` fails, so the backend writes no `runs` row.                                      | The user, at once                   |
| The `runs` row cannot be written              | The flow run has already started and runs without a row. The backend logs it as orphaned.     | The administrator, from the backend log  |
| A pool has no worker                          | The flow run waits as `SCHEDULED` with no end, which Prefect names `Late` once its start time has passed. | Nobody, unless someone watches the queue |
| A block raises an exception                   | Its `run-block` flow run fails. `PrefectBlockRunner` raises an error naming the step and its flow run, so the playbook run fails. | The user, from the run's state and log |
| A block exceeds [the block timeout](orchestration.md#how-long-a-run-may-take) | Its `run-block` flow run ends as timed out and its container is removed. The playbook run then ends as timed out, naming the step. | The user, from the run's state and log |
| A block needs more memory than the block memory limit | Linux kills the block, so its `run-block` flow run ends as `CRASHED` with [the likely cause](orchestration.md#how-much-memory-and-cpu-a-block-may-use). The playbook run fails without starting its later steps. | The user, from the run's state and log |
| A playbook exceeds the playbook timeout       | The `run-playbook` flow run ends as timed out. The step it was waiting for is cancelled, which stops and removes its container. | The user, from the run's state      |
| The playbook worker stops during a run        | Prefect ends the `run-playbook` flow run as `CRASHED` and cancels the step it was waiting for, once both have been [silent for the heartbeat timeout](orchestration.md#what-ends-a-run-whose-process-is-gone). | The user, from the run's state      |
| The backend restarts during a run             | The run carries on. The next request reads its state from Prefect.                           | Nobody                              |
| A block cannot reach the object store         | The block fails to read or write its record, so its step fails.                                 | The user, from the run's state      |

A stopped playbook worker is the failure to design against, because the worker holds a run for its whole length.
Manta runs it as [a long-lived process worker](orchestration.md#why-the-playbook-flow-runs-on-a-process-pool) and not as a container per run, which makes that failure rare but not impossible.
A run that ends this way cannot resume from its last finished step.
The user starts a new run with the same settings on the same record, in which each step that finished before [reuses its earlier output](#reusing-an-earlier-output).

## What the user sees

The user sees the run at five moments:

- When they start a run, the web app gets HTTP 201 and the run's uuid at once, without waiting for any step.
- While the run is going, they see its state and the state of each step.
- When they stop the run, they see it as cancelling and then as cancelled.
- When a step fails, the step's own state and message say so.
- When the run ends, they see its final state.

The result of a run is in the `datarecord` store, as the revision that each step wrote.
Once a run is `COMPLETED`, the web app calls `POST /v1/projects/{project_uuid}/runs/{run_uuid}/results`.
The backend then adds the output of each completed capacity expansion or rolling horizon dispatch step to the store as a named result of the run's scenario.

The web app currently shows the run's state, the state of each step, the run's log, and the log of each step.
[Start and follow a run](../../howto/start-and-follow-a-run.md) describes the Run tab.

!!! note "A run's results in Manta's database"

    We plan to record the layers that a run wrote in Manta's own database, so that Manta lists a run's results without asking Prefect, as [The layers of a run](../../roadmap/what-manta-will-become.md#the-layers-of-a-run) describes.

From this lifecycle, you can judge where a new kind of failure is caught.
A problem that the catalogue can describe is caught before the run starts.
A problem that only the block can see is caught in its container.
