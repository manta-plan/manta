<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Orchestration with Prefect

Manta runs every playbook through [Prefect](https://docs.prefect.io), an open-source tool that runs Python functions as tracked, remote jobs.
This page explains the parts of Prefect that Manta relies on, then how Manta uses them.
After it, you can judge where a change to how runs execute belongs: in Manta's code, or in Prefect's configuration.

Prefect already queues work, tracks its state, retries it, keeps its logs and its history.
So Manta submits work to Prefect and reads it back, and builds none of that itself.

## Prefect in brief

This section names each Prefect idea the rest of the docs use.
Prefect's own [concepts pages](https://docs.prefect.io/v3/concepts) define them in full.

### Flows and flow runs

A Python function decorated with `@flow` is a flow.
Calling a flow creates a flow run: a tracked execution with an id, a state, timestamps and its captured log.
A flow run is a row in Prefect's database, not only a function call.
So any process can ask about it later, even after the process that started it has restarted.

A flow run's state is one of `SCHEDULED`, `PENDING`, `RUNNING`, `COMPLETED`, `FAILED`, `CRASHED` or `CANCELLED`, among a few others.
Manta's run status is this state, read straight from Prefect.
The one exception is `TIMED_OUT`, which Manta reports for a flow run that is `FAILED` because it exceeded its timeout.

Prefect also has tasks, smaller tracked units inside a flow.
Manta's flows use no tasks.

### The Prefect server

The Prefect server is a REST API, a scheduler and a web UI, with a database of its own.
It stores flow runs, their states, their logs and where their results are.
It runs no flow code itself.

Every process that submits or runs work talks to this API, and to nothing else.
That is why Manta's backend and the processes that run blocks never talk to each other.

### Deployments

To run a flow by calling it, a process has to import the flow and all of the flow's dependencies.
Manta cannot assume that, because the backend cannot import a block.

A Prefect deployment removes the need.
It is a registered, named description of a flow, with where to run it and the infrastructure to run it on.
Its full name is `<flow name>/<deployment name>`.
Any process that reaches the Prefect API can start a run of a deployment from that name alone, with `run_deployment`.
The caller never imports, or even installs, the code that runs.

`run_deployment` called with `timeout=0` returns as soon as Prefect has created the flow run.
Called without it, `run_deployment` waits until the flow run ends.

### Work pools and workers

A deployment belongs to a work pool, which is a named queue of flow runs.
A worker is a long-running process that polls one work pool and starts each flow run queued to it.
The pool's type decides how the worker starts a flow run:

| Pool type    | How the worker starts a flow run                                    |
| ------------ | ------------------------------------------------------------------- |
| `process`    | As a subprocess, in the worker's own Python environment             |
| `docker`     | In a new container, from the image the flow run asks for            |
| `kubernetes` | As a Kubernetes Job, in a new pod that Kubernetes removes afterwards |

A pool, its worker and a deployment are three separate things.
The pool states the kind of infrastructure and its defaults.
The worker creates that infrastructure for each flow run and removes it afterwards.
The deployment states which flow to run and with what.

Prefect creates no pool and starts no worker on its own.
A flow run queued to a pool that no worker polls stays `PENDING` until a worker appears.

### Child flow runs

A flow that calls `run_deployment` without `timeout=0` waits for the new flow run and becomes its parent.
Prefect links the two, so its UI shows the child flow run under its parent, and the parent reads the child's return value.

Manta uses this to run a playbook whose steps need different environments.
A light parent flow starts each step as a child flow run in turn, and does no modelling work itself.
Prefect then provides the order, the waiting, the failure of the parent when a child fails, and the grouped view.

### Results and logs

A flow run's return value is its result.
A parent and its child run in different processes.
So the child writes its result to storage that both can reach, which Prefect calls result persistence.

Prefect captures the log of each flow run and serves it through its API.
Manta reads logs from there and captures none itself.

### What else Prefect provides

Prefect also provides retry policies, timeouts, concurrency limits per work pool, cancellation, a scheduler for repeated runs, and a UI to inspect all of it.
Manta's code contains none of these, and should not reimplement them.
Manta configures two of them: a concurrency limit on the playbooks pool, and a timeout on each flow.
It does not configure retries yet.

## How Manta uses Prefect

The [`runner`](../reference/runner/api.md) package contains everything Manta runs on Prefect.
[Architecture](architecture.md#a-run-from-click-to-result) follows one run through these parts.

### Two flows and two deployments

Manta is built from two flows, each with one deployment of the same name:

| Flow           | Deployment                  | Work pool                       | What one flow run does                                                       |
| -------------- | --------------------------- | ------------------------------- | ---------------------------------------------------------------------------- |
| `run-playbook` | `run-playbook/run-playbook` | `manta-playbooks`, type `process` | Rebuilds a playbook from its document, checks it, and starts one `run-block` flow run per active step |
| `run-block`    | `run-block/run-block`       | `manta-blocks`, type `docker`     | Imports one block by name, runs it on its input record, and returns the output record |

One `run-playbook` deployment serves every playbook, because the playbook arrives as a parameter.
One `run-block` deployment serves every block, because the block's name arrives as a parameter.
The image of the block's environment arrives as a job variable on each flow run, so one docker pool serves every environment.

A deployment per block and environment would also work, and would show each block as its own deployment in Prefect's UI.
Manta passes the block as a parameter instead, so a new block needs no new deployment.
Each `run-block` flow run is named `<step>[<block>]`, which still shows the block in the UI.

Both deployments are created once, when the stack starts, by `python -m runner.deploy`.
Running it again updates the pools and deployments rather than duplicating them.
[Deployment topology](deployment.md) describes where the workers run.

### Why the playbook flow runs on a process pool

A `run-playbook` flow run waits for every one of its steps, so it lasts as long as the whole playbook.
In a container per run, that container would idle for hours.
A restart or eviction of it would then fail the run while its steps carry on.
A long-lived process worker costs little, because it mostly waits, and it is already running when a run arrives.
Blocks still get a fresh container each, for isolation between steps.

### How many playbooks run at once

The playbooks pool has a concurrency limit, read from the `MANTA_MAX_CONCURRENT_PLAYBOOK_RUNS` variable.
`python -m runner.deploy` sets the limit each time it runs, also on a pool that already exists.
Prefect counts the pool's `PENDING` and `RUNNING` flow runs against the limit.
A run started beyond the limit is still accepted, and stays `SCHEDULED` until another run reaches a final state.
The web app shows such a run as **Queued**.
The blocks pool has no limit of its own, because a block runs only as a step of a playbook run.
Each block container can have [a memory limit and a CPU limit](#how-much-memory-and-cpu-a-block-may-use) instead.

### How many runs one user has at once

A queue that accepts every run lets one user fill it and hold back everyone else.
So the backend limits the active runs of one user, to the number in the `MANTA_MAX_CONCURRENT_RUNS_PER_USER` variable.
A run is active until its flow run reaches a final state, so a run that is still `SCHEDULED` counts.
The backend counts over all of the user's projects, and asks Prefect for the states, because it stores none itself.
While a user is at the limit, `POST /v1/runs` refuses their run with HTTP 429, and the web app shows the reason.
A user at the limit can [stop one of their runs](run-lifecycle.md#stopping-a-run) to start another.

Prefect has no limit per user, because it does not know which user a flow run belongs to.
That is why this limit lives in the backend, unlike the limit on the pool.
The backend takes a lock in its database for that user, from the count until the new run is stored.
While one request holds the lock, the backend refuses any other request from the same user with HTTP 429.
Two requests from one user at the same moment therefore cannot both take the last free place.
A second request that waited for the lock instead would keep its database connection while it waited.
A burst of requests from one user could then take every connection, and hold back everyone else.
The lock is a Postgres advisory lock on the user's id, not a lock on a row.
So nothing else that reads or changes the user waits for it.

### How long a run may take

Each flow has a timeout, read from a variable in the process that executes the flow:

| Flow           | Variable                         | Where it is read                                           |
| -------------- | -------------------------------- | ---------------------------------------------------------- |
| `run-block`    | `MANTA_BLOCK_TIMEOUT_SECONDS`    | The block's container, which gets it from the blocks pool   |
| `run-playbook` | `MANTA_PLAYBOOK_TIMEOUT_SECONDS` | The playbook worker                                        |

The playbook timeout covers every step of a playbook, so it must be the larger of the two.
`python -m runner.deploy` fails when it is not, and the workers then do not start.

When a block exceeds its timeout, Prefect raises an error inside the block.
The `run-block` flow run ends as `FAILED` with the state name `TimedOut`, and its container exits and is removed.
`PrefectBlockRunner` then raises a `TimeoutError` that names the step, so the playbook run ends the same way.

When a playbook exceeds its timeout, Prefect raises the error where the playbook run waits for its current step.
`PrefectBlockRunner` cancels that step before the run ends.
Prefect runs a second process beside the block in its container, and that process acts on the cancellation.
It kills the block from outside, so the container stops whatever the block is doing, and the step ends as `CANCELLED`.

A timeout inside a block depends on the block's code returning to Python, which a solver may not do for a long time.
HiGHS, the only solver the blocks use today, does.
A block that does not is stopped by the playbook timeout instead.

Either way the playbook run reaches a final state, which frees its slot in the playbooks pool.

### How much memory and CPU a block may use

One memory limit and one CPU limit apply to every block container, and no block has limits of its own.
`python -m runner.deploy` reads them from two variables and sets them on the blocks pool:

| Variable                      | Limit                                       | A block at the limit   |
| ----------------------------- | ------------------------------------------- | ---------------------- |
| `MANTA_BLOCK_MEMORY_LIMIT_MB` | Memory, in MiB                              | Linux kills the block  |
| `MANTA_BLOCK_CPU_LIMIT`       | CPUs, which can be a fraction such as `2.5` | The block runs slower  |

The value `0` switches a limit off, and `python -m runner.deploy` fails on a value below `0`.
A changed limit applies to the blocks that start after the next deploy.

The limits protect the other runs and the services on the same machine.
Without a memory limit, a block that needs more memory than the machine has left makes Linux kill a process of its own choice.
That process can be another user's block or the database.
With a limit, Linux kills only the block that went over it.

A block that reaches its memory limit is killed, never slowed down.
The container gets no swap, and a solver cannot work with less memory than its model needs.
The block worker then sets the `run-block` flow run to `CRASHED`, with a message that states the likely cause, and the playbook run fails without starting its later steps.
The run page shows the step as crashed, with that message.
So set the memory limit above the memory that the largest model you allow needs.

A block at its CPU limit is never killed.
Docker gives its threads less CPU time, so the block takes longer, and can reach the block timeout.
A container under a CPU limit still sees every core of the machine.
A library that starts one thread per core then starts more threads than can run at once, and the block gets slower again.
So a block learns the limit in three ways:

- `python -m runner.deploy` sets `OMP_NUM_THREADS` in the block's container to the whole CPUs of the limit, and the numerical libraries read it.
- The backend writes the whole CPUs of the limit into the `with` of each step that has the solver option `threads`, and HiGHS starts that many threads.
  The run form shows the value greyed out, and a run that sends another value gets the value of the limit.
- DuckDB, which reads and writes the data record, reads the limit from its container itself.

### What ends a run whose process is gone

The timeouts above are enforced by the process that executes the flow, so they cannot end a playbook run whose process is gone.
A playbook worker that is killed leaves such runs behind.
Prefect keeps each one in the state it was in, so it counts against its user's limit and the container of its step runs on.

So a playbook run sends two reports at an interval, and `python -m runner.deploy` registers one Prefect automation for each.
An automation acts once its report has been missing for the heartbeat timeout:

| Report                        | Sent as                                             | Automation                        | When the report stops                                             |
| ----------------------------- | --------------------------------------------------- | --------------------------------- | ----------------------------------------------------------------- |
| The process is alive          | Prefect's own heartbeat event                       | `crash-silent-playbook-runs`      | Prefect sets the playbook run to `CRASHED`, which frees its slot. |
| The run is waiting for a step | A `manta.playbook-step.awaited` event for that step | `cancel-unawaited-playbook-steps` | Prefect sets the step to `CANCELLING`, which stops its container. |

`MANTA_PLAYBOOK_HEARTBEAT_SECONDS` sets the interval, and `MANTA_PLAYBOOK_HEARTBEAT_TIMEOUT_SECONDS` the timeout.
`python -m runner.deploy` refuses an interval below 30 seconds, the shortest Prefect accepts, and a timeout below three intervals.
One late report therefore ends nothing.

Prefect watches a playbook run from the moment a worker claims it, so a queued run is never ended.
It watches a step from the moment the step is dispatched, so a step still queued when the reports stop never starts.

A deploy replaces both automations, and Prefect then no longer knows which flow runs they were watching.
So `python -m runner.deploy` also sends a `manta.flow-run.watched` event for every claimed playbook run and every unfinished step.
A run whose process was gone before the deploy is still ended that way.

### What the backend does

The backend does three things with Prefect, and each is small:

- It submits a run.
  `run_deployment` starts `run-playbook` with `timeout=0` and returns the flow run's id.
  The flow run gets the playbook document, the input values, the starting record, and the catalogue.
- It observes a run.
  It reads the flow run's state, the states of its child flow runs for the status of each step, and the flow run's log.
- It keeps the link.
  It inserts one row that ties the Manta run to the Prefect flow run id.

The backend never runs flow code and never starts a worker.
So a playbook run continues while the backend restarts, and the backend reads the right state on the next request.

The catalogue crosses into `run-playbook` as a JSON string rather than a dictionary.
Prefect reads a `$ref` key inside a dictionary parameter as a reference to one of its own objects, and the catalogue's JSON schemas contain many.
The [runner README](https://github.com/manta-plan/manta/blob/main/runner/README.md#the-catalogue-crosses-as-a-json-string-never-a-dict) records the failure this avoids.

### The runs table

A row of the `runs` table has an `id`, a `uuid` and a `created_at` time.
It also has the project, the name of the playbook, and the Prefect flow run id.
It has the inputs and settings the run was created with, as the request gave them.
It has no column for status, progress, result or error.
`GET /v1/runs/{uuid}` and the other run endpoints read those from Prefect on every request.
The one exception is the example run in each new account's Example project, which never ran in the deployment's Prefect.
Its row has no flow run id, and a `snapshot` column holds its state, steps and logs instead.

Three reasons keep that state out of Manta's database.
Prefect already stores it, in one transaction with the work itself.
A copy in Manta would need polling or events to stay current, and would be wrong in between.
A run that fails while the backend restarts still has the right state, in Prefect.

Deleting a project deletes its runs, through a cascade on the foreign key.
The Prefect flow runs they pointed at stay, until Prefect's own retention removes them.

### Prefect's own database

Prefect uses SQLite by default, which suits one machine and one process.
Manta gives it a database of its own on the shared Postgres server instead, with a role of its own.

Prefect cannot keep its tables in a separate schema of a shared database, as [Prefect issue 18015](https://github.com/PrefectHQ/prefect/issues/18015) records.
A separate database and role keep the boundary in Postgres's own permissions instead: Prefect's role cannot read Manta's tables.
An integration test, `test_prefect_database_isolation.py`, checks this.

The Prefect server finds its database through one connection URL, `PREFECT_API_DATABASE_CONNECTION_URL`.
So moving Prefect to a server of its own is a change of that URL, with no change to Manta's code.
That move would pay off if Prefect's queries slowed Manta's API, if Prefect's clean-up competed for the disk, or if the two needed different backups.

### Who can reach Prefect

The Prefect server has no sign-in for end users, and its UI shows every run of every project.
So it is an internal service, and a deployment open to the internet must not expose it.
Users see runs only through Manta's API, which checks that the user owns the run's project.
The local stack publishes the Prefect UI on `localhost:4200`, for development only.

## What this means for a change

A change to what a run does belongs in `playbook` or a block library.
A change to where or how a step runs belongs in a work pool, a worker or an image.
`runner` and the stack set those up.
Retries, timeouts, the limit on concurrent playbook runs and what ends a run whose process is gone are Prefect settings, so a change to them belongs in Prefect's configuration, not in the backend.
The limit on one user's active runs is the exception: it depends on who owns a run, which only the backend knows.
