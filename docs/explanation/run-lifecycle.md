<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Run lifecycle

This page follows a playbook from the moment its blocks are built into an image to the moment a user reads its result.
It covers what happens before any run, while a user prepares a run, when the run starts, inside each step, and when something fails.
[Architecture](architecture.md#a-run-from-click-to-result) shows the calls of one run as a sequence diagram, and this page explains the reasons behind them.
It assumes you have read [Orchestration with Prefect](orchestration.md) and [Blocks, playbooks and the catalogue](blocks-and-playbooks.md).

## Before any run

Three things have to exist before a run can start, and none of them is on a user's request path.

The first is an image for each block environment.
The one-shot `block-image-builder-pypsa` service builds the image for the `pypsa` environment from `docker/block-image.Dockerfile`.
That image contains `playbook-library`, the environment's own dependencies, Prefect and `runner`.
The `MANTA_ENV_IMAGES` variable maps each environment name to its image.

The second is the work pools and the deployments.
The one-shot `playbooks-provision` service runs `python -m runner.deploy`, which creates or updates all of them.
It also pins each image in `MANTA_ENV_IMAGES` to its digest, and gives the pinned images to the `run-playbook` deployment.
A tag such as `block-prefect-runtime:pypsa` moves to each new build, but a digest identifies one build.
So the image of a step identifies the block code that ran in it.
The two workers start once it has finished.

The third is the catalogue.
A block library generates it in the environment that can import its blocks, and `playbook-library` commits it as `catalogue.json`.
The backend reads it from the installed `playbook-library`, and passes it to every run.

Adding a block today therefore means a regenerated catalogue, a rebuilt block image and a backend that runs with the new `playbook-library`.
All three come from the same package in this repository.
[Planned changes](planned-changes.md#block-libraries-outside-this-repository) describes how that is meant to change.

## While a user prepares a run

Nothing runs and no solver starts while a user prepares a run.
The backend serves everything from the catalogue, without importing a block.

`GET /v1/playbooks` lists the playbooks `playbook-library` ships.
`GET /v1/playbooks/{playbook_name}` returns one: its inputs, its default settings, its steps as written in the playbook, and the summary and settings schema of each block.

`POST /v1/playbooks/{playbook_name}/validate` checks a set of input values and settings, and returns every issue it finds.
It answers with HTTP 200 even when it finds issues, because an editor calls it while the user types and issues are the expected answer.
Each issue names its step path and, where one is at fault, its settings path.
So an editor can mark the right step and the right field.
When it finds no issues, it also returns the plan of the run: the steps that the input values leave out, and the settings that each remaining block step receives.
Only the backend evaluates the `if` and the `${{ }}` expressions of a step, so an editor gets both from this answer.

The web app does not use these endpoints yet: it starts the playbook you pick with its default settings, as [Start and follow a run](../howto/start-and-follow-a-run.md) states.

## When a run starts

`POST /v1/runs` does six things, in this order:

1. It finds the project and refuses a user who does not own it.
2. It finds the playbook by name in `playbook-library`.
   The request has the input values under `inputs`, and the settings of each step under `settings`, by step path such as `plan/expansion_myopic`.
3. It merges the playbook's default settings and then the request's settings into each step's `with` with `apply_settings`, and checks the playbook against the input values.
   It refuses the run with HTTP 422 and every issue if any are found.
4. It counts the user's active runs, and refuses the run with HTTP 429 if they already have as many as one user may have at once.
5. It starts a `run-playbook` flow run, without waiting for it.
   The flow run gets the playbook document with the merged settings, the input values, the starting record, and the catalogue.
6. It inserts a `runs` row that links the project and the playbook name to the flow run id, with the inputs and settings as the request gave them.

The request names the starting record itself, as a store URL and a revision uuid.
The backend does not yet look up a project's model for itself.

The playbook travels as its document, not as a name.
So the run uses the playbook as it was at step 5, even if the library changes a second later.
The backend also reads that document back from the flow run to report the run's steps.

After step 6 the backend has no part in the run.
Everything after it happens between Prefect, the two workers and the block containers, and carries on if the backend restarts.

## Where a playbook is checked

Manta checks a run's playbook and settings in three places, each with what it can see:

| Where                      | What it checks against                     | What it can catch                                                                         |
| -------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------------------- |
| The backend                | The catalogue's JSON schemas               | Every structure, reference, input, dimension, settings, and environment problem           |
| The `run-playbook` flow run | The catalogue it was handed                | The same, before any block container starts                                               |
| The `run-block` flow run   | The block's own settings model             | Rules the block states in code                                                            |

The backend checks first so that a run which cannot work is refused before anything is queued.
The input values decide which steps run, and so which checks apply.
A check without the run's exact inputs and settings could pass a run that then fails, so the backend checks the ones the run carries.

`run-playbook` checks again because `execute_playbook` always checks before it runs anything.
So any caller that dispatches a playbook gets the same check, whether or not it is Manta's backend.
The check reads only data and imports nothing, so repeating it costs almost nothing.

The block's own settings model is the last check, and the only one that sees rules a JSON schema cannot hold.
`time_partition` needs exactly one of `n_hours` and `segments`, which only its settings model knows.
Everything a JSON schema can state, such as types, required settings and unknown settings, was already checked by the backend.

## Dispatching the steps

The playbook worker picks up the `run-playbook` flow run.
The flow rebuilds the playbook from its document: it parses the JSON, looks up each step's block in the catalogue, and follows nested playbooks.
It imports no block, reads nothing from the object store and loads no modelling framework.
So the runner image stays small, and rebuilding a playbook takes far less time than any step.

Before any step runs, `execute_playbook` works out which block steps run with the input values, and each step's settings from its `with` and those values.
Then, for each of those steps in order, it:

1. starts a `run-block` flow run with the block's name, the step's path of ids, the settings, the input record, and the image of the block's environment
2. waits for that flow run to end, and takes the record it returns as the input record of the next step

A record is a pointer, so the worker passes records along and never opens the object store.
It gets no object store credentials in its environment, and reads each returned record from the table artifact that the `run-block` flow run publishes.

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
Defaults inside a list of settings groups, or inside a setting that takes one of several groups, are not filled in, so there a left-out default and a written-out one run separately.

Manta currently treats every block as deterministic: the same block code, settings, and input record give the same output.
A record never changes once it is written, and provisioning pins each image to a digest, so these four things identify an output exactly.
A block whose output varies from run to run would therefore be reused when it should run again.
One example is a block that samples at random without a seed among its settings.

A reused step appears among the run's steps as a completed `run-block` flow run with the state name `Cached`, and with the output artifact of the step that wrote the output.
The REST API reports it as a `COMPLETED` step with `cached: true`, and the Run tab labels it **Reused**, with a link to the run that computed the output.
The worker finds earlier outputs through table artifacts in Prefect.
After a step completes, the worker publishes one, keyed `block-cache-` followed by a hash of the block, the settings, the input record, and the image.
It publishes none for a step that fails.
Deleting a project deletes these artifacts with its runs, as it deletes the data records the outputs are stored in.

## Inside a block container

The block worker starts a fresh container from the image the flow run names.
This is the first point at which any process imports the block's class, and the only process that can.

`run-block` imports the libraries named in `MANTA_BLOCK_SOURCES` and looks the block up by name.
It checks the settings against the block's settings model, creates a fresh instance of the block, and calls `run` with the input record.
The block reads its input revision from the store, does its work, and writes its result as a new revision.
`run-block` then publishes the new record as a table artifact on its flow run, through the Prefect API.

The container gets the Prefect API address, the object store address and credentials, and the block libraries to import.
It gets no route to the application database or the identity provider.

## How data moves between steps

Steps run in separate containers, possibly on separate machines, and share no memory and no file system.

```mermaid
flowchart LR
    a["Step A<br/>(block container)"] -- "writes a revision" --> store[("Datarecord store<br/>(object store)")]
    a -- "publishes the record" --> results[("Table artifact<br/>(Prefect API)")]
    results -- "reads the record" --> pw["Playbook worker"]
    pw -- "passes the record" --> b["Step B<br/>(block container)"]
    store -- "reads the revision" --> b
```

Two paths have to work for a step to read the step before it.
The record, a store URL, a revision uuid and an optional selection, goes through a table artifact in Prefect to the playbook worker, which passes it to the next step.
The model data goes through the datarecord store, written by one container and read by the next.
The model data is on the object store, because a shared volume would tie every container to one machine.
The table artifact is in Prefect's database, which every container reaches through the Prefect API.

## Following a run

`GET /v1/runs/{run_uuid}` returns the state of the run's `run-playbook` flow run.

`GET /v1/runs/{run_uuid}/steps` returns the state of each step.
The backend reads the run's child flow runs from Prefect and matches each to a step by the step name it was started with.
A step that the input values switch off is `SKIPPED`, and a step with no flow run yet is `NOT_STARTED`.
A run or a step that exceeded its timeout is `TIMED_OUT`, not `FAILED`, so a caller can tell the two apart.
Because each step keeps the name it has in the playbook, a drawing of the playbook can show the state of each step.

`GET /v1/runs/{run_uuid}/logs` returns the log of the `run-playbook` flow run, with the run's state, so a caller knows whether the log is still growing.
Each block's own log stays on its `run-block` flow run.
With `?step=<name>`, the endpoint returns the log of that step's flow run instead, such as the solver log or a traceback.
A step with no flow run yet has no lines, and a name the playbook has no step of is a `404`.

One request returns at most 200 lines.
With `?offset=<n>`, it leaves out the first `n` lines, so a caller asks for the lines after those it has until a request returns none.

The example run in a new account's Example project has no flow run.
The backend seeded it from a finished run, and returns its state, steps and logs from a copy in its own database, paged in the same way.

## Stopping a run

`POST /v1/runs/{run_uuid}/cancel` stops a run for the user who owns it.
The backend asks Prefect to cancel the `run-playbook` flow run and ends nothing itself, because only the worker can reach the processes of a run.

Prefect sets a flow run that is still `SCHEDULED` to `CANCELLED` at once, because no worker has claimed it.
It sets a claimed or running flow run to `CANCELLING`, and the playbook worker then ends the process of that run.
On its way out, the process cancels the step it was waiting for, as it does [when the playbook timeout passes](orchestration.md#how-long-a-run-may-take).
So the container of that step stops, the step ends as `CANCELLED`, and then the run does.
If the process ends without cancelling its step, the `cancel-unawaited-playbook-steps` automation cancels the step after the heartbeat timeout.

The worker misses a cancellation that arrives while it is starting the process of the run.
That process refuses to run a flow that is being cancelled and exits, so nothing ends the flow run.
The `finish-playbook-run-cancellations` automation therefore sets a `run-playbook` flow run to `CANCELLED` once it has been `CANCELLING` for 60 seconds.

The endpoint returns the run as it is after the request, so its status is `CANCELLING` or `CANCELLED`.
A second request for a run that is already `CANCELLING` changes nothing and returns the same.
The backend refuses to stop a run that has finished with HTTP 409, and the same applies to a run that finishes before Prefect accepts the cancellation.

A `CANCELLING` run still counts toward [its user's limit](orchestration.md#how-many-runs-one-user-has-at-once), because its step uses a container until it is `CANCELLED`.
The revisions that finished steps wrote stay in the datarecord store.

## When something fails

Each failure stops at a known point, and each has someone who notices it:

| Failure                                       | What happens                                                                                     | Who notices                         |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------- |
| The settings have issues                      | The backend refuses the run with HTTP 422 and every issue, and queues nothing                     | The user, at once                   |
| Prefect is unreachable when a run starts      | `POST /v1/runs` fails, and the backend writes no `runs` row                                       | The user, at once                   |
| The `runs` row cannot be written              | The flow run has already started and runs without a row, and the backend logs it as orphaned      | The operator, from the backend log  |
| A pool has no worker                          | The flow run waits as `PENDING` with no end                                                       | Nobody, unless someone watches the queue |
| A block raises an exception                   | Its `run-block` flow run fails, `PrefectBlockRunner` raises an error naming the step and its flow run, and the playbook run fails | The user, from the run's state and log |
| A block exceeds the block timeout             | Its `run-block` flow run ends as timed out and its container is removed, and the playbook run ends as timed out, naming the step | The user, from the run's state and log |
| A playbook exceeds the playbook timeout       | The `run-playbook` flow run ends as timed out, and the step it was waiting for is cancelled, which stops and removes its container | The user, from the run's state      |
| The playbook worker stops during a run        | Prefect ends the `run-playbook` flow run as `CRASHED` and cancels the step it was waiting for, once both have been [silent for the heartbeat timeout](orchestration.md#what-ends-a-run-whose-process-is-gone) | The user, from the run's state      |
| The backend restarts during a run             | Nothing: the run carries on, and the next request reads its state from Prefect                    | Nobody                              |
| A block cannot reach the object store         | The block fails to read or write its record, and its step fails                                  | The user, from the run's state      |

The playbook worker stopping is the failure to design against, because it holds the run for its whole length.
Manta runs it as a long-lived process worker rather than a container per run, which makes that failure rare but not impossible.
[Open questions](open-questions.md#resuming-a-run) asks whether a run should be able to resume from its last finished step.

## What the user sees

The user sees the run at five moments:

- When they start a run, they get HTTP 201 and the run's uuid at once, without waiting for any step.
- While the run is going, they see its state and the state of each step.
- When they stop the run, they see it as cancelling, and then as cancelled.
- When a step fails, its state names it as the failed step.
- When the run ends, they see its final state, and the result is the last revision in the datarecord store.

The web app today shows the run's state, its log, and the log of each step, as [Start and follow a run](../howto/start-and-follow-a-run.md) describes.
[Planned changes](planned-changes.md) lists the parts still to come, such as the run's result served as a record.

From these stages you can judge where a new kind of failure is caught.
A problem the catalogue can describe is caught before the run starts, and one only the block can see is caught in its container.
