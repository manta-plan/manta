<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Run lifecycle

This page follows a playbook from the moment its blocks are built into an image to the moment a user reads its result.
It covers what happens before any run, while a user prepares a run, when the run starts, inside each step, and when something fails.
[Architecture](architecture.md#a-run-from-click-to-result) shows the calls of one run as a sequence diagram; this page explains the reasons behind them.
It assumes you have read [Orchestration with Prefect](orchestration.md) and [Blocks, playbooks and the catalogue](blocks-and-playbooks.md).

## Before any run

A run needs three things that are in place before any user can prepare or start a run: an image for each block environment, the work pools and deployments, and the catalogue.

Each block environment has its own image, which contains `playbook-library`, the environment's own dependencies, Prefect, and `runner`.
For the `pypsa` environment, the one-shot `block-image-builder-pypsa` service builds this image from `docker/block-image.Dockerfile`.
`MANTA_ENV_IMAGES` lists the image of each environment by name.

The work pools and deployments come from a second one-shot service, `playbooks-provision`, which runs `python -m runner.deploy` to create or update all of them.
It also pins each image in `MANTA_ENV_IMAGES` to its digest, and gives the pinned images to the `run-playbook` deployment.
A tag such as `block-prefect-runtime:pypsa` moves to each new build, but a digest identifies one build.
So the image of a step identifies the block code that ran in it.
The two workers start once it has finished.

Each block library builds its catalogue in its own environment, because only there can its blocks be imported.
`playbook-library` commits the result as `catalogue.json`.
The backend reads that file from the installed package and passes it to every run.

All three come from the same package in this repository.
To add a block, you currently update all three: regenerate the catalogue, rebuild the block image, and run the backend with the new `playbook-library`.

!!! note "Block libraries outside this repository"

    We plan to move block libraries out of this repository, so that each library builds its own image and sends its catalogue to the backend, as [Planned changes](planned-changes.md#block-libraries-outside-this-repository) describes.

## While a user prepares a run

While a user prepares a run, nothing runs and no solver starts.
The backend serves everything from the catalogue, without importing a block.

`GET /v1/playbooks` lists the playbooks `playbook-library` ships.
`GET /v1/playbooks/{playbook_name}` returns one: its inputs, its default settings, its steps as written in the playbook, and the summary and settings schema of each block.

`POST /v1/playbooks/{playbook_name}/validate` checks a set of input values and settings and returns every issue it finds.
It answers with HTTP 200 even when it finds issues, because an editor calls it while the user types, when issues are the expected answer.
Each issue states its step path and, where one is at fault, its settings path.
With these paths, an editor can mark the right step and the right field.
When it finds no issues, it also returns the plan of the run: the steps that the input values leave out and the settings that each remaining block step receives.
An editor cannot work these out for itself, because only the backend evaluates the `if` and the `${{ }}` expressions of a step.

The web app currently starts the playbook you pick with its default settings, as [Start and follow a run](../howto/start-and-follow-a-run.md) states.
It calls none of these endpoints.

## When a run starts

`POST /v1/runs` does six things, in this order:

1. It finds the project and refuses a user who does not own it.
2. It finds the playbook by name in `playbook-library`.
   The request contains the input values under `inputs` and the settings of each step under `settings`, keyed by step path such as `plan/expansion_myopic`.
3. It merges the playbook's default settings, then the request's settings, into each step's `with` using `apply_settings`.
   It then checks the playbook against the input values.
   If it finds any issues, it refuses the run with HTTP 422 and returns every one of them.
   When the request names a `scenario` under `data_record`, it also checks that the store has a scenario of that name, which is not a result and points to the revision the run starts from, and refuses the run with HTTP 422 if not.
4. It counts the user's active runs and refuses the run with HTTP 429 if they already have as many as one user may have at once.
5. It starts a `run-playbook` flow run, without waiting for it.
   The flow run gets the playbook document with the merged settings, the input values, the starting record, and the catalogue.
6. It inserts a `runs` row that has the project, the playbook name, and the flow run id, with the inputs, the settings, and the scenario as the request gave them.

The request currently states the starting record, as a store URL and a revision uuid, because the backend does not look up a project's model for itself.

!!! note "Runs that start from a project's model"

    We plan to track data records in Manta's own database, so that a run starts from the project's model, as [Planned changes](planned-changes.md#runs-that-start-from-and-return-records) describes.

The flow run receives the playbook as its document, not as a name.
The run uses the playbook as it was at step 5, even if the library changes a second later.
The backend also reads that document back from the flow run when it reports the run's steps.

After step 6, the backend has no part in the run.
Everything that follows happens between Prefect, the two workers, and the block containers.
The run carries on even if the backend restarts.

## Where a playbook is checked

Manta checks a run's playbook and settings in three places, each with what it can see:

| Where                      | What it checks against                     | What it can catch                                                                         |
| -------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------- |
| The backend                | The catalogue's JSON schemas               | Every structure, reference, input, dimension, settings, and environment problem           |
| The `run-playbook` flow run | The catalogue it was handed                | The same, before any block container starts                                               |
| The `run-block` flow run   | The block's own configuration              | Rules the block states in code                                                            |

The backend checks first, so that it refuses a run that cannot work before anything is queued.
It checks the exact input values and settings the run carries.
The input values decide which steps run, and so which checks apply.
A check made without them could pass a run that then fails.

`run-playbook` checks again because `execute_playbook` always checks before it runs anything.
Any caller that dispatches a playbook gets the same check, whether or not it is Manta's backend.
Repeating the check costs almost nothing, because it uses only data and imports nothing.

The block's own configuration is the last check.
It is also the only one that can test rules a JSON schema cannot state.
For example, only the configuration of `time_partition` contains the rule that it needs exactly one of `n_hours` and `segments`.
The backend has already checked everything a JSON schema can state, such as types, required settings, and unknown settings.

## Dispatching the steps

The playbook worker picks up the `run-playbook` flow run.
The flow rebuilds the playbook from its document: it parses the JSON, looks up each step's block in the catalogue, and follows nested playbooks.
It imports no block, reads nothing from the object store, and loads no modelling framework, which keeps the `runner` image small.
Rebuilding a playbook also takes far less time than any step.

Before any step runs, `execute_playbook` works out two things from the input values: which block steps run and the settings of each step from its `with` and those values.
Then, for each of those steps in order, it:

1. starts a `run-block` flow run with the block's name, the step's path of ids, the settings, the input record, and the image of the block's environment
2. waits for that flow run to end and takes the record it returns as the input record of the next step

A record is a pointer, so the worker passes records along without ever opening the object store.
It has no object store credentials in its environment.
It reads each returned record from the table artifact that the `run-block` flow run publishes.

A nested playbook runs inside the same `run-playbook` flow run.
Its blocks become child flow runs of the top-level run, each named after its path of step ids and its block.

### Reusing an earlier output

Manta does not run a step again when an earlier run already wrote its output.
Before the worker starts a `run-block` flow run, it looks for an output of the same block, written with the same settings from the same input record, in the same image.
If it finds one, it takes that output as the input record of the next step and starts no container.
So when you run a playbook again with one setting changed, only the step with that setting and the steps after it run again.
A step's path of ids plays no part in the match, so a different playbook that runs a block with the same settings on the same input reuses the output too.
The settings are compared after the block's defaults are filled in, as the block receives them.
A step that leaves a setting out therefore matches a step that writes out its default value, also inside nested groups of settings.
Defaults inside a list of settings groups, or inside a setting that takes anything besides one group or no value, are not filled in, so there a left-out default and a written-out one run separately.

Manta currently treats every block as deterministic: the same block code, settings, and input record give the same output.
A record never changes once it is written, and provisioning pins each image to a digest, so these four things identify an output exactly.
The defaults that fill in the settings come from the catalogue the run was started with, so an output is reused only for a run whose catalogue describes the block's settings in the same way.
This matters for a run that waits in the queue while provisioning installs a newer image: its catalogue may then give a default that the new image does not use.
Such a run matches no earlier output, and its block refuses to start once it finds that its own settings differ from the catalogue's.
Start the run again to run it in the new image.
A block whose output varies from run to run would therefore be reused when it should run again.
One example is a block that samples at random without a seed among its settings.

A reused step appears among the run's steps as a completed `run-block` flow run with the state name `Cached`, and with the output artifact of the step that wrote the output.
The REST API reports it as a `COMPLETED` step with `cached: true`, and the Run tab labels it **Reused**, with a link to the run that computed the output.
The worker finds earlier outputs through table artifacts in Prefect.
After a step completes, the worker publishes one, keyed `block-cache-` followed by a hash of the block, the settings, the input record, the image, and the catalogue's description of the block's settings.
It publishes none for a step that fails.
Deleting a project deletes these artifacts with its runs, as it deletes the data records the outputs are stored in.

## Inside a block container

The block worker starts a fresh container from the image that the flow run was started with.
The process in that container is the first to import the block's class.
It is also the only process that can.

`run-block` imports the libraries listed in `MANTA_BLOCK_SOURCES` and looks the block up by name.
It checks the settings against the block's configuration, creates a fresh instance of the block, and calls `run` with the input record.
The block reads its input revision from the store, does its work, and writes its result as a new revision.
`run-block` then publishes the new record as a table artifact on its flow run, through the Prefect API.

The container gets the Prefect API address and login, the object store address and credentials, and the block libraries to import.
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
The record, which is a store URL, a revision uuid, and an optional selection, goes through a table artifact in Prefect to the playbook worker.
The worker passes it to the next step.
The model data goes through the `datarecord` store: one container writes it and the next reads it.
The model data is on the object store, because a shared volume would tie every container to one machine.
The table artifact is in Prefect's database, which every container reaches through the Prefect API.

## Following a run

`GET /v1/runs/{run_uuid}` returns the state of the run's `run-playbook` flow run, with the times it started and ended.

The response also names the scenario that the run started from, the run's `number` among the runs of that scenario, and the revision of its results once they are published.
The scenario is the one that the run was created with, which Manta keeps on the run's `runs` row.
Manta reads the other two from the project's stores, not from Prefect.
For a run created without a scenario, such as an older run, it also reads the scenario from the stores: the one whose reference points to the run's revision now, so the run has none once that scenario has been saved to a new revision.
The number is the run's position among the runs of that scenario that the project has now, in the order they were created.
`GET /v1/runs?scenario=<name>` lists the runs of one scenario, oldest first by `number`.

`GET /v1/runs/{run_uuid}/steps` returns the state of each step.
The backend reads the run's child flow runs from Prefect and matches each to a step by the step name it was started with.
A step that the input values switch off is `SKIPPED`, and a step with no flow run yet is `NOT_STARTED`.
A run or a step that exceeded its timeout is `TIMED_OUT`, not `FAILED`, so a caller can tell the two apart.
Because each step keeps the name it has in the playbook, a drawing of the playbook can show the state of each step.

`GET /v1/runs/{run_uuid}/logs` returns the log of the `run-playbook` flow run, together with the run's state.
From the state, a caller can tell whether the log is still growing.
A block's own log is on its `run-block` flow run.
With `?step=<name>`, the endpoint returns the log of that step's flow run instead, such as the solver log or a traceback.
Each line starts with the time Prefect recorded for it, in UTC.
A step with no flow run yet has no lines.
For a name that matches no step in the playbook, the endpoint returns `404`.

One request returns at most 200 lines.
With `?offset=<n>`, it leaves out the first `n` lines.
A caller pages through a log by asking for the lines after those it has, until a request returns none.

The example run in a new account's Example project has no flow run.
The backend seeded it from a finished run and keeps a copy in its own database.
It returns the run's state, steps, and logs from that copy, paged in the same way.

## Stopping a run

`POST /v1/runs/{run_uuid}/cancel` stops a run for the user who owns it.
The backend asks Prefect to cancel the `run-playbook` flow run, because only the worker can reach the processes of a run.

A flow run that is still `SCHEDULED` has no worker yet, so Prefect sets it to `CANCELLED` at once.
Prefect sets a claimed or running flow run to `CANCELLING` instead.
The playbook worker then ends the process of that run.
On its way out, the process cancels the step it was waiting for, as it does [when the playbook timeout passes](orchestration.md#how-long-a-run-may-take).
The container of that step then stops, the step ends as `CANCELLED`, and then the run does.
If the process ends without cancelling its step, the `cancel-unawaited-playbook-steps` automation cancels the step after the heartbeat timeout.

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
| The settings have issues                      | The backend refuses the run with HTTP 422 and every issue, and queues nothing.                    | The user, at once                   |
| Prefect is unreachable when a run starts      | `POST /v1/runs` fails, and the backend writes no `runs` row.                                      | The user, at once                   |
| The `runs` row cannot be written              | The flow run has already started and runs without a row, and the backend logs it as orphaned.     | The operator, from the backend log  |
| A pool has no worker                          | The flow run waits as `PENDING` with no end.                                                      | Nobody, unless someone watches the queue |
| A block raises an exception                   | Its `run-block` flow run fails, `PrefectBlockRunner` raises an error naming the step and its flow run, and the playbook run fails. | The user, from the run's state and log |
| A block exceeds the block timeout             | Its `run-block` flow run ends as timed out and its container is removed, and the playbook run ends as timed out, naming the step. | The user, from the run's state and log |
| A block needs more memory than the block memory limit | Linux kills the block, its `run-block` flow run ends as `CRASHED` with [the likely cause](orchestration.md#how-much-memory-and-cpu-a-block-may-use), and the playbook run fails without starting its later steps. | The user, from the run's state and log |
| A playbook exceeds the playbook timeout       | The `run-playbook` flow run ends as timed out, and the step it was waiting for is cancelled, which stops and removes its container. | The user, from the run's state      |
| The playbook worker stops during a run        | Prefect ends the `run-playbook` flow run as `CRASHED` and cancels the step it was waiting for, once both have been [silent for the heartbeat timeout](orchestration.md#what-ends-a-run-whose-process-is-gone). | The user, from the run's state      |
| The backend restarts during a run             | The run carries on, and the next request reads its state from Prefect.                           | Nobody                              |
| A block cannot reach the object store         | The block fails to read or write its record, and its step fails.                                 | The user, from the run's state      |

Because the playbook worker holds a run for its whole length, a stopped playbook worker is the failure to design against.
Manta runs it as a long-lived process worker rather than a container per run, which makes that failure rare but not impossible.
Whether a run should be able to resume from its last finished step is an [open question](open-questions.md#resuming-a-run).

## What the user sees

The user sees the run at five moments:

- When they start a run, they get HTTP 201 and the run's uuid at once, without waiting for any step.
- While the run is going, they see its state and the state of each step.
- When they stop the run, they see it as cancelling and then as cancelled.
- When a step fails, its state names it as the failed step.
- When the run ends, they see its final state, and the result is the last revision in the `datarecord` store.

The web app currently shows the run's state, its log, and the log of each step, as [Start and follow a run](../howto/start-and-follow-a-run.md) describes.

!!! note "A run's result as a record"

    We plan to have a run list the records it produced, each served from an endpoint under `/v1/data-records/`, as [Planned changes](planned-changes.md#runs-that-start-from-and-return-records) describes.

From this lifecycle, you can judge where a new kind of failure is caught.
A problem that the catalogue can describe is caught before the run starts.
A problem that only the block can see is caught in its container.
