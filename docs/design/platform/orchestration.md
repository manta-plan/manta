---
tags:
  - Manta developers
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Orchestration with Prefect

Manta runs every playbook through an open-source tool for tracked, remote Python jobs ([Prefect](https://docs.prefect.io)).
This page explains the parts of Prefect that Manta relies on, then Manta's use of them.
It is for Manta developers who know what a block and a playbook are.
It requires no knowledge of Prefect.
After it, you can judge where a change to how runs execute belongs: in Manta's code, or in Prefect's configuration.

Prefect already queues work, tracks its state, retries it, and keeps its logs and its history.
Manta submits work to Prefect and reads it back, rather than building any of that itself.

## Prefect in brief

Each Prefect idea below appears elsewhere in Manta's docs.
Prefect's own [concepts pages](https://docs.prefect.io/v3/concepts) define them in full.

### Flows and flow runs

A [flow](https://docs.prefect.io/v3/concepts/flows) is a Python function decorated with `@flow`.
Calling it creates a flow run: a tracked execution with an id, a state, timestamps, and its captured log.
Prefect stores each flow run in its database, so any process can ask about it later, even after the process that started it has restarted.

A flow run's [state](https://docs.prefect.io/v3/concepts/states) is one of `SCHEDULED`, `PENDING`, `RUNNING`, `COMPLETED`, `FAILED`, `CRASHED`, or `CANCELLED`, among a few others.
Manta's run status is this state, read straight from Prefect.
The one exception is `TIMED_OUT`, which Manta reports for a flow run that is `FAILED` because it exceeded its timeout.

Prefect also has smaller tracked units inside a flow (tasks), which Manta's flows do not use.

### The Prefect server

The Prefect server is a REST API, a scheduler, and a web UI, with a database of its own.
It stores flow runs, their states, their logs, and where their results are, but it runs no flow code itself.
Manta's backend and the processes that run blocks reach each other only through this API.

### Deployments

A [deployment](https://docs.prefect.io/v3/concepts/deployments) is a registered, named description of a flow, with the work pool that runs it.
Its full name is `<flow name>/<deployment name>`.
Any process that reaches the Prefect API can start a run of a deployment from that name alone, with `run_deployment`.
The caller does not need the environment that the flow runs in.
Manta depends on this, because the backend cannot import a block.

Called with `timeout=0`, `run_deployment` returns as soon as Prefect has created the flow run.
Called without it, `run_deployment` waits until the flow run ends.

### Work pools and workers

Each deployment belongs to a named queue of flow runs (a [work pool](https://docs.prefect.io/v3/concepts/work-pools)).
A [worker](https://docs.prefect.io/v3/concepts/workers) is a long-running process that polls one work pool and starts each flow run queued to it.
The pool's type sets how the worker starts a flow run:

| Pool type    | How the worker starts a flow run                         |
| ------------ | -------------------------------------------------------- |
| `process`    | As a subprocess, in the worker's own Python environment  |
| `docker`     | In a new container, from the image the flow run asks for |
| `kubernetes` | As a Kubernetes Job, in a new pod                        |

The pool states the kind of infrastructure and its defaults, such as the environment variables of every container.
A flow run can replace a default with a value of its own (a job variable).

Prefect creates no pool and starts no worker on its own.
A flow run queued to a pool that no worker polls stays `SCHEDULED` until a worker appears.

### Child flow runs

A flow that calls `run_deployment` becomes the parent of the flow run it starts.
Prefect's UI shows the child flow run under its parent.

Manta runs each step of a playbook as a child flow run, so that the steps of one playbook can run in different environments.
The parent flow does no modelling work itself.
It starts each step with `timeout=0`, then waits for that step to end before it starts the next.
Because the parent does the waiting itself, it can cancel a step when its playbook run stops.
[Dispatching the steps](run-lifecycle.md#dispatching-the-steps) describes this loop.

### Results and logs

A flow can publish a small table that Prefect stores and serves through its API (a [table artifact](https://docs.prefect.io/v3/concepts/artifacts)).
Because a parent and its child run in different processes, `run-block` publishes its output record as a table artifact, which the parent reads through the API.

Prefect captures the log of each flow run and serves it through its API.
Manta reads logs from there and captures none itself.

### What else Prefect provides

Prefect also provides retry policies, timeouts, concurrency limits per work pool, cancellation, a scheduler for repeated runs, rules that act on a flow run's events ([automations](https://docs.prefect.io/v3/concepts/automations)), and a UI to inspect all of it.
Manta's code contains none of these and should not reimplement them.
Manta configures three of them: a concurrency limit on the playbooks pool, a timeout on each flow, and three automations.
It currently configures no retries.

## How Manta uses Prefect

The [`runner`](../../reference/runner/api.md) package contains everything Manta runs on Prefect.
[Run lifecycle](run-lifecycle.md#a-run-from-click-to-result) follows one run through these parts.

### Two flows and two deployments

Manta has two flows, each with one deployment of the same name:

| Flow           | Deployment                  | Work pool                       | What one flow run does                                                       |
| -------------- | --------------------------- | ------------------------------- | ---------------------------------------------------------------------------- |
| `run-playbook` | `run-playbook/run-playbook` | `manta-playbooks`, type `process` | Rebuilds a playbook from its document, checks it, and starts one `run-block` flow run per active step |
| `run-block`    | `run-block/run-block`       | `manta-blocks`, type `docker`     | Imports the one block class that the catalogue lists for the step, runs it on its input record, and returns the output record |

One `run-playbook` deployment serves every playbook, because the playbook arrives as a parameter.
One `run-block` deployment serves every block, because the block's name arrives as a parameter.
One docker pool serves every environment, because the image of the block's environment arrives as a job variable on each flow run.

A deployment per block and environment would also work.
It would show each block as its own deployment in Prefect's UI.
Manta passes the block as a parameter instead, so that a new block needs no new deployment.
The UI still shows the block, because each `run-block` flow run is named `<step>[<block>]`.

The one-shot `playbooks-provision` service runs `python -m runner.deploy` when the stack starts, which creates both pools and both deployments.
Running it again updates the pools and deployments rather than duplicating them.
The two workers start once it has finished.
[Deployment](../deployment/deployment.md) describes where the workers run.

### Why the playbook flow runs on a process pool

A `run-playbook` flow run lasts as long as the whole playbook, because it waits for every one of its steps.
In a container of its own, it would leave that container idle for hours.
A restart or eviction of the container would then fail the run while its steps carry on.

A long-lived process worker costs little, because it mostly waits.
It is also already running when a run arrives.
Blocks still get a fresh container each, for isolation between steps.

### How many playbooks run at once

The playbooks pool has a concurrency limit, read from the `MANTA_MAX_CONCURRENT_PLAYBOOK_RUNS` variable.
`python -m runner.deploy` sets the limit each time it runs, also on a pool that already exists.
Prefect counts the pool's `PENDING` and `RUNNING` flow runs against the limit.

A run started beyond the limit is still accepted.
It stays `SCHEDULED` until another run reaches a final state.
The web app shows it as **Queued** meanwhile.
The blocks pool has no limit of its own, because a block runs only as a step of a playbook run.
Instead, Manta can set [a memory limit and a CPU limit](#how-much-memory-and-cpu-a-block-may-use) on each block container.

### How many runs one user has at once

A queue that accepts every run lets one user fill it and hold back everyone else.
Prefect has no limit per user, because it does not know which user a flow run belongs to.
The backend limits the active runs of each user instead, to the number in the `MANTA_MAX_CONCURRENT_RUNS_PER_USER` variable.

A run counts as active, even while it is still `SCHEDULED`, until its flow run reaches a final state.
The backend stores no states itself.
It asks Prefect for them, counting over all of the user's projects.
While a user is at the limit, `POST /v1/runs` refuses their run with HTTP 429.
The web app then shows the reason.
To start another run, a user at the limit can [stop one of their runs](run-lifecycle.md#stopping-a-run).

Two requests from one user at the same moment must not both take the last free place.
To prevent that, the backend takes a lock in its database for that user, from the count until the new run is stored.
While one request holds the lock, the backend refuses any other request from the same user with HTTP 429.
It refuses instead of waiting, because a request that waited for the lock would keep its database connection while it waited.
A burst of requests from one user could then take every connection and hold back everyone else.

The lock is a Postgres advisory lock on the user's id, not a lock on a row.
Because it locks no row, nothing else that reads or changes the user waits for it.

### How long a run may take

Each flow has a timeout, read from a variable in the process that executes the flow:

| Flow           | Variable                         | Where it is read                                           |
| -------------- | -------------------------------- | ---------------------------------------------------------- |
| `run-block`    | `MANTA_BLOCK_TIMEOUT_SECONDS`    | The block's container, which gets it from the blocks pool   |
| `run-playbook` | `MANTA_PLAYBOOK_TIMEOUT_SECONDS` | The playbook worker                                        |

The playbook timeout covers every step of a playbook, so set it larger than the block timeout.
If you don't, `python -m runner.deploy` fails and the workers do not start.

When a block exceeds its timeout, Prefect raises an error inside the block.
The `run-block` flow run ends as `FAILED`, with the state name `TimedOut`.
Its container exits and is removed.
`PrefectBlockRunner` then raises a `TimeoutError` that names the step, which ends the playbook run the same way.

When a playbook exceeds its timeout, Prefect raises the error where the playbook run waits for its current step.
`PrefectBlockRunner` cancels that step before the run ends.
A second process, which Prefect runs beside the block in its container, acts on the cancellation.
That process kills the block from outside, so the container stops whatever the block is doing.
The step ends as `CANCELLED`.

The block timeout takes effect only when the block's code returns to Python.
A solver may not do that for a long time.
HiGHS, currently the only solver the blocks use, does return.
The playbook timeout stops a block that does not.

Either way the playbook run reaches a final state, which frees its slot in the playbooks pool.

### How much memory and CPU a block may use

Manta applies one memory limit and one CPU limit to every block container.
No block has limits of its own.
`python -m runner.deploy` reads them from two variables and sets them on the blocks pool:

| Variable                      | Limit                                       | A block at the limit   |
| ----------------------------- | ------------------------------------------- | ---------------------- |
| `MANTA_BLOCK_MEMORY_LIMIT_MB` | Memory, in MiB                              | Linux kills the block  |
| `MANTA_BLOCK_CPU_LIMIT`       | CPUs, which can be a fraction such as `2.5` | The block runs slower  |

The value `0` switches a limit off.
`python -m runner.deploy` fails on a value below `0`.
A changed limit applies to the blocks that start after the next deploy.

The limits protect the other runs and the services on the same machine.
Without a memory limit, a block that needs more memory than the machine has left makes Linux kill a process of its own choice.
That process can be another user's block or the database.
With a limit, Linux kills only the block that went over it.

A block that reaches its memory limit is killed, never slowed down, because the container gets no swap.
The block worker then sets the `run-block` flow run to `CRASHED`, with a message that states the likely cause.
The playbook run then fails without starting its later steps.
The run page shows the step as crashed, with that message.
So set the memory limit above the memory that the largest model you allow needs.

A block at its CPU limit is never killed.
Docker gives its threads less CPU time instead, so the block takes longer and can reach the block timeout.
A container under a CPU limit still sees every core of the machine.
A library that starts one thread per core then starts more threads than can run at once, which slows the block down further.
To prevent this, Manta tells the block its limit in three ways:

- `python -m runner.deploy` sets `OMP_NUM_THREADS` in the block's container to the number of whole CPUs in the limit, which the numerical libraries read.
- The backend writes the number of whole CPUs into the `with` of each step that has the solver option `threads`, so HiGHS starts that many threads.
  The run form shows this value greyed out.
  If a run sends another value, the backend replaces it with the value from the limit.
- DuckDB, which reads and writes the data record, reads the limit from the container itself.

### What ends a run whose process is gone

Because the process that executes a flow enforces its timeout, a timeout cannot end a playbook run whose process is gone, such as a run left behind by a playbook worker that was killed.
Prefect keeps such a run in the state it was in.
The run still counts against its user's limit.
The container of its step runs on.

To end such runs, a playbook run sends two reports at an interval.
For each report, `python -m runner.deploy` registers one Prefect automation, which acts once the report has been missing for the heartbeat timeout:

| Report                        | Sent as                                             | Automation                        | When the report stops                                             |
| ----------------------------- | --------------------------------------------------- | --------------------------------- | ----------------------------------------------------------------- |
| The process is alive          | Prefect's own heartbeat event                       | `crash-silent-playbook-runs`      | Prefect sets the playbook run to `CRASHED`, which frees its slot. |
| The run is waiting for a step | A `manta.playbook-step.awaited` event for that step | `cancel-unawaited-playbook-steps` | Prefect sets the step to `CANCELLING`, which stops its container. |

`MANTA_PLAYBOOK_HEARTBEAT_SECONDS` sets the interval.
`MANTA_PLAYBOOK_HEARTBEAT_TIMEOUT_SECONDS` sets the timeout.
`python -m runner.deploy` refuses an interval below 30 seconds, the shortest Prefect accepts, and a timeout below three intervals.
With a timeout of at least three intervals, one late report ends nothing.
A playbook run reports the step it waits for only when it asks Prefect whether that step has finished, every `MANTA_BLOCK_POLL_SECONDS`.
`python -m runner.deploy` also refuses a poll interval that is zero or longer than the heartbeat interval, so the reports keep to that interval.

Prefect starts watching a playbook run when a worker claims it.
A run that is still queued is never ended.
Prefect starts watching a step when the step is dispatched, so a step still queued when the reports stop never starts.

Each deploy replaces these two automations and `finish-playbook-run-cancellations`, which [Stopping a run](run-lifecycle.md#stopping-a-run) describes.
Prefect then no longer knows which flow runs they were watching.
To restore that, `python -m runner.deploy` also sends a `manta.flow-run.watched` event for every claimed playbook run and every unfinished step.
With these events, the automations still end a run whose process was gone before the deploy.

### What the backend does

The backend does four things with Prefect:

- It submits a run.
  `run_deployment` starts `run-playbook` with `timeout=0` and returns the flow run's id, as [When a run starts](run-lifecycle.md#when-a-run-starts) describes.
- It records which Prefect flow run belongs to which Manta run, in one row of [the `runs` table](#the-runs-table).
- It observes a run.
  It reads the flow run's state, the states of its child flow runs for the status of each step, and the flow run's log, as [Following a run](run-lifecycle.md#following-a-run) describes.
- It stops and deletes flow runs.
  It asks Prefect to cancel the flow run of a run that a user stops.
  It deletes the flow runs of a project that a user deletes.

Because the backend never runs flow code and never starts a worker, a playbook run continues while the backend restarts.
On the next request, the backend reads the right state.

The catalogue is one of the parameters of `run-playbook`, and the backend passes it as a JSON string rather than a dictionary.
Prefect reads a `$ref` key inside a dictionary parameter as a reference to one of its own objects.
The catalogue's JSON schemas contain many such keys.
The [`runner` README](https://github.com/manta-plan/manta/blob/main/runner/README.md#the-catalogue-crosses-as-a-json-string-never-a-dict) describes the failure this avoids.

### The runs table

A row of the `runs` table has an `id`, a `uuid`, a `created_at` time, and an `updated_at` time.
It also has the project, the name of the playbook, and the Prefect flow run id.
The inputs, the settings, and the scenario the run was created with are stored as the request gave them.
The table has no column for status, progress, result, or error.
`GET /v1/runs/{uuid}` and the other run endpoints read those from Prefect on every request.

The one exception is the example run in each new account's example project, which never ran in the deployment's Prefect.
Its row has no flow run id.
Instead, a `snapshot` column contains its state, steps, and logs.

Manta keeps run state out of its own database for three reasons.
Prefect already stores it, in one transaction with the work itself.
A copy in Manta would need polling or events to stay current and would be wrong in between.
A run that fails while the backend restarts still has the right state, in Prefect.

The backend refuses with HTTP 409 to delete a project while any of its runs is still active, because such a run would write to the object store after the project is gone.
Otherwise, it deletes the Prefect flow run of each of the project's runs, together with the `run-block` flow runs of its steps and the artifacts they published, then the project's files in the object store.
Deleting the project's row then deletes its runs, through a cascade on the foreign key.

### Prefect's own database

Prefect uses SQLite by default, which suits one machine and one process.
Manta gives it a database of its own on the shared Postgres server instead, with a role of its own.

With a separate database and role, Postgres's own permissions enforce the boundary: Prefect's role cannot read Manta's tables.
An integration test, `test_prefect_database_isolation.py`, checks this.

The Prefect server finds its database through one connection URL, `PREFECT_API_DATABASE_CONNECTION_URL`.
To move Prefect to a server of its own, you change that URL and no code of Manta's.
That move would pay off if Prefect's queries slowed Manta's API, if Prefect's clean-up competed for the disk, or if the two needed different backups.

### Who can reach Prefect

The Prefect server refuses every API request that lacks one shared login, `PREFECT_API_AUTH_STRING`.
The backend, the provisioner, both workers, and every block container hold it, but it is not a sign-in for end users.
Because its UI shows every run of every project, a deployment open to the internet must keep the Prefect server internal.
Users see runs only through Manta's API, which checks that the user owns the run's project.
The local stack publishes the Prefect UI on `localhost:4200`, for development only.

## What this means for a change

To change what a run does, you edit `playbook` or a playbook library.
To change where or how a step runs, you edit a work pool, a worker, or an image.
`runner` and the stack set those up.

Retries, timeouts, the limit on concurrent playbook runs, and what ends a run whose process is gone are Prefect features.
`runner` configures them, on its flows and through `python -m runner.deploy`, from the variables of the stack.
You change them there, not in the backend.
The limit on one user's active runs is the exception: it depends on who owns a run, which only the backend knows.
