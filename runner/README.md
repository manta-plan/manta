<!--
SPDX-FileCopyrightText: Manta contributors

SPDX-License-Identifier: Apache-2.0
-->

# runner

`runner` runs a playbook on Prefect: it contains the two flows that run a playbook and its blocks and starts each block in a container of its own.

It sits between two parts that do not know about each other:

- [`playbook`](../playbook) defines the playbook language and decides which steps run, in what order, and where their outputs go.
  It never imports Prefect or Docker.
  It defines the `BlockRunner` protocol, which `runner` implements as `PrefectBlockRunner`.
- A block image contains one playbook library (e.g. [`playbook-library`](../playbook-library)) and that library's dependencies.
  It is the environment a block author writes and tests against.

`runner` depends on `playbook` but on no playbook library.
We plan to publish `runner`, so that the author of any playbook library can run and test their playbooks with it.
A dependency on one playbook library would make that a cycle.
`tests/test_isolation.py` checks that no module of `runner` imports `playbook_library` or the backend, `manta`.

| Module | Contents |
| --- | --- |
| `flows.py` | The `run-playbook` and `run-block` flows, and `PrefectBlockRunner`. |
| `config.py` | The images, work pools, timeouts, limits, network, object store, and Prefect API, all read from the environment. |
| `deploy.py` | `python -m runner.deploy`, which creates the work pools, registers the deployments, and registers the automations. |

[Orchestration with Prefect](../docs/explanation/platform/orchestration.md) explains the parts of Prefect that `runner` uses and the reasons for this design.
[Run lifecycle](../docs/explanation/platform/run-lifecycle.md) follows one run through them.

## How a run executes

`run-playbook` runs on a **process** work pool (`manta-playbooks`), inside a long-lived worker.
A playbook run waits for every one of its steps, so a container per run would idle for hours and would take the run down with it if it were evicted.

`run-playbook` never imports a playbook library.
It builds the playbook from its document and from the catalogue it was handed, then calls `execute_playbook`, which checks the playbook against its inputs before the first step.
So a run that Manta's backend would refuse also fails in `run-playbook`, before any block container starts.

`PrefectBlockRunner` dispatches each step whose output is not cached to the `run-block` deployment on a **docker** work pool (`manta-blocks`), so the worker starts a new container for it.
The step's environment sets the container's image, which `config.exec_image()` reads from `MANTA_ENV_IMAGES`.
A step with a cached output (see `block_cache_key`) gets a `run-block` flow run that is completed from the start, with the state name `Cached`, and no container.

Each step is a child flow run of the playbook's flow run, so Prefect groups the steps of a run under that run.
A child flow run is named `<step path>[<block>]`, where the step path is the step's ids joined by `/`.
For example, step `expansion_myopic`, nested in step `plan`, runs as `plan/expansion_myopic[myopic_capacity_expansion]`.

`run-block` publishes the output revision of its step as a Prefect table artifact (`OUTPUT_ARTIFACT_KEY`), which `PrefectBlockRunner` reads through the Prefect API.
A shared volume would also carry it, but would tie every container to one machine.
Manta's backend reads the same artifact to report each step's output.
Only these revision pointers pass through Prefect; model data never does.
This is a shortcut: once data records are tracked in Manta's own database, the orchestrator and the backend could read step outputs from there instead.

### Limits and timeouts

`python -m runner.deploy` reads the variables below on every deploy and fails on a value it refuses.
It sets the limits on the work pools, also on a pool that already exists.

- `MANTA_MAX_CONCURRENT_PLAYBOOK_RUNS` is the concurrency limit of the playbooks pool.
  A run submitted beyond the limit is accepted and waits in Prefect as `SCHEDULED` until a slot is free.
  The blocks pool has no limit of its own.
  See [How many playbooks run at once](../docs/explanation/platform/orchestration.md#how-many-playbooks-run-at-once).
- `MANTA_BLOCK_TIMEOUT_SECONDS` and `MANTA_PLAYBOOK_TIMEOUT_SECONDS` are the timeouts of the two flows.
  Each is read in the process that executes its flow: the block's container, which gets the value from the blocks pool, and the playbook worker.
  The playbook timeout covers every step, so `runner.deploy` refuses one that is not larger than the block timeout.
  See [How long a run may take](../docs/explanation/platform/orchestration.md#how-long-a-run-may-take).
- `MANTA_BLOCK_MEMORY_LIMIT_MB`, in MiB, and `MANTA_BLOCK_CPU_LIMIT`, in CPUs, apply to every block container.
  The value `0` switches a limit off.
  `runner.deploy` refuses a value below `0`.
  See [How much memory and CPU a block may use](../docs/explanation/platform/orchestration.md#how-much-memory-and-cpu-a-block-may-use).
- `MANTA_PLAYBOOK_HEARTBEAT_SECONDS` and `MANTA_PLAYBOOK_HEARTBEAT_TIMEOUT_SECONDS` set when Prefect ends a playbook run whose process is gone and cancels the step it was waiting for.
  `runner.deploy` registers the automations that do both.
  See [What ends a run whose process is gone](../docs/explanation/platform/orchestration.md#what-ends-a-run-whose-process-is-gone).

A block past its timeout ends as `FAILED` with the state name `TimedOut`.
`PrefectBlockRunner` turns that state into a `BlockTimedOutError`, which is a `TimeoutError`, so the playbook run ends as `TimedOut` as well.

A playbook past its timeout ends as `TimedOut`.
`PrefectBlockRunner` then cancels the step it was waiting for.
To be able to cancel, `PrefectBlockRunner` dispatches a step without waiting (`timeout=0`) and does the waiting itself.
A wait inside `run_deployment` would give it no flow run to cancel when the wait is cut short.

### The catalogue crosses as a JSON string, never a dict

Because `run-playbook` cannot import a block, it cannot resolve one by name the way `playbook.blocks.resolve_block` does in a process that can.
The caller that dispatches a run hands it a `Catalogue` that describes every block the playbook could use.
`catalogue_parameter()` encodes the catalogue and `parse_catalogue_parameter()` decodes it.

The parameter must be a JSON **string**, never a dict.
Prefect walks a dict flow parameter and resolves any `{"$ref": ...}` inside it as a reference to one of its own block documents.
A catalogue of JSON schemas contains many `$ref` keys, so a catalogue passed as a dict crashes the flow run with `Block document ID '#/$defs/...' is not a valid UUID`.

### The playbook library in a block container

`run-block` executes in a new container that has a playbook library installed but has imported nothing yet.
`config.job_environment()` sets `MANTA_BLOCK_SOURCES` in every block container, which names the modules of that library.
`run_block` calls `load_block_sources()`, which reads the variable and imports those modules, before every `get_block()`.
Without that call every run fails with `BlockNotRegisteredError`, because nothing else runs the library's `register_lazy` calls.

## Why block containers hold Prefect, and why the bare image still exists

A Prefect worker never marks a flow run `COMPLETED`.
It starts the container, waits, and reports `CRASHED` only on a non-zero exit (`prefect/workers/base.py`).
The Prefect engine inside the container reports the final state and the result.
A container with no Prefect would run its block, exit with `0`, and leave the flow run `PENDING`.

So `docker/block-image.Dockerfile` builds the image of a block in two stages:

| Stage | Contents | Who uses it |
| --- | --- | --- |
| `bare` | `playbook`, one playbook library, and the dependencies of one of its environments. No Prefect and no `runner`. | A block author, who writes, tests, and runs blocks against it. |
| `block-prefect-runtime` | The `bare` stage plus `runner`, which brings Prefect with it. | The docker work pool, which starts every block container from it. |

Compose builds only `block-prefect-runtime`.
The `bare` stage exists so that a playbook library's test suite can run in the environment its blocks run in on Manta, without Prefect.
You can build it with `docker build --target bare`.
A block author never builds or names `block-prefect-runtime`.
Of the code that `runner` adds, only `run_block` runs in a block's environment.
It imports a block only when asked for one by name.

Currently, `docker/block-image.Dockerfile` copies one playbook library, `playbook-library`, into the image at build time.
The image of every block environment is therefore maintained in this repository.
A new modelling framework needs a PR here and a rebuild of the images.
We plan for each playbook library to build and publish its own `bare` image and for this Dockerfile to build only `block-prefect-runtime` from the published image.
[Playbook libraries outside this repository](../docs/roadmap/what-manta-will-become.md#playbook-libraries-outside-this-repository) describes the plan.
The plan requires `playbook` to be published first, because the `bare` stage currently copies the source of `playbook` in beside the library's.

One option beyond that plan, which is not decided, is to replace the static `MANTA_ENV_IMAGES` mapping with resolution per step at run time.
A playbook would name the blocks it needs.
The container would fetch them from the library that publishes them, so the library could change per run with no rebuild.
`runner` currently reads none of `MantaBlock.MANIFEST`, `EnvironmentSpec.manifest`, and `EnvironmentSpec.image`, which such a design could use.
That option needs a design of its own, with a way to fetch blocks and a cached or prebuilt environment, because installing a solver stack when a container starts takes minutes.
`config.exec_image()` is the one place where an environment's name becomes an image, so either change replaces that function and adds a step, with no change to its callers.

<!-- --8<-- [start:docs-dev] -->
## Configuration

`config.py` reads every value from the environment or from a `.env` file (`MANTA_*`, `S3_*`, `PREFECT_API_URL`, ...) and none from code.
See the module for the full list and the defaults.
`python -m runner.deploy` reads most of these values and writes them into the job template of the blocks pool.
Every block container then gets them from the template.

## Testing

Run these from the `runner` folder:

```bash
uv sync
uv run pytest
```

The tests in `tests/` call the flows through their undecorated functions and call `PrefectBlockRunner` with `run_deployment` stubbed, so they need no Prefect server and no Docker daemon.
`tests/test_isolation.py` checks that `runner` imports neither the backend nor `playbook_library`, a rule that one convenient import would break.
<!-- --8<-- [end:docs-dev] -->
