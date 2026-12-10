<!--
SPDX-FileCopyrightText: Manta contributors

SPDX-License-Identifier: Apache-2.0
-->

# runner

A playbook execution runtime built on Prefect: the flows that run a playbook, and the transport that runs each of its blocks in isolation.

It sits between two things that must not know about each other:

- **[`playbook`](../playbook)** defines the playbook *language* and runs it: it decides which steps run, in what order, and where outputs go.
  It never imports Prefect or Docker, and it defines a `BlockRunner` protocol, which this package implements.
- **The blocks image** holds only a playbook library (e.g. [`playbook-library`](../playbook-library)) and its own dependencies.
  It is what a block author writes, tests and runs against.

This package depends on `playbook`, never on any particular playbook library.
It is meant to be published later so that any playbook library's own author can reuse it to run and test their own playbooks; depending on one specific library would make that a cycle.
`tests/test_isolation.py` checks this rather than only promising it.

| Module | What it is |
| --- | --- |
| `flows.py` | the `run-playbook` and `run-block` flows, and `PrefectBlockRunner` |
| `config.py` | the images, pools, network and object store, all from the environment |
| `deploy.py` | creates the work pools and registers the deployments (`python -m runner.deploy`) |

## How a run executes

`run-playbook` runs on a **process** work pool (`manta-playbooks`).
A playbook run holds one worker slot for its whole duration while its steps run, so a container per run would idle for hours and take the run down with it if it were evicted.
It is also why a playbook run survives a restart of whatever dispatched it.

That pool has a concurrency limit, `MANTA_MAX_CONCURRENT_PLAYBOOK_RUNS`, which `deploy.py` applies on every deploy, also to a pool that already exists.
A run submitted beyond it is accepted and waits in Prefect as `SCHEDULED` until a slot frees up.
The blocks pool has no limit of its own.

Both flows have a timeout, read from the environment of the process that executes the flow: `MANTA_PLAYBOOK_TIMEOUT_SECONDS` in the playbook worker, and `MANTA_BLOCK_TIMEOUT_SECONDS` in a block's container, where `deploy.py` puts it through the blocks pool.
The playbook timeout covers every step, so `deploy.py` refuses one that is not the larger of the two.

- A block past its timeout ends as `FAILED` with the state name `TimedOut`, and its container exits and is removed.
  `PrefectBlockRunner` turns that into a `BlockTimedOutError`, a `TimeoutError`, so the playbook run ends as `TimedOut` as well.
- A playbook past its timeout ends as `TimedOut`, and `PrefectBlockRunner` cancels the step it was waiting for.
  The cancellation is carried out by the process Prefect runs beside the block in its container, which kills the block from outside whatever it is doing.

That is why `PrefectBlockRunner` dispatches a step without waiting (`timeout=0`) and does the waiting itself: a wait inside `run_deployment` would give it no flow run to cancel when the wait is cut short.

One memory limit, `MANTA_BLOCK_MEMORY_LIMIT_MB` in MiB, and one CPU limit, `MANTA_BLOCK_CPU_LIMIT` in CPUs, apply to every block container.
`deploy.py` sets both on the blocks pool on every deploy, and `0` is no limit.

- A block that needs more memory than its limit is killed, and the worker ends its flow run as `CRASHED`.
  The container gets no swap, so the limit is the same on a host with swap and on one without.
- A block at its CPU limit runs slower and is never killed.
  Under a CPU limit, `deploy.py` also sets `OMP_NUM_THREADS` in the container to the whole CPUs of the limit, because a container under a CPU limit still sees every core of the host.

Before its first step, `run-playbook` calls `execute_playbook`, which checks the playbook against its inputs, using the catalogue `run-playbook` was handed.
So a run that Manta's backend would refuse also fails in `run-playbook`, before any block container starts.

Each step whose output is not cached is dispatched at the `run-block` deployment on a **docker** work pool (`manta-blocks`), so the worker starts a fresh container for it.
A step with a cached output (see `block_cache_key`) gets a `run-block` flow run that is completed from the start, and no container.
Each step comes back as a child flow run of the playbook's flow run, so Prefect groups a run's steps under that run.
A child flow run is named `<step path>[<block>]`, where the step path is the step's ids joined by `/`.
So step `expansion_myopic`, nested in step `plan`, runs as `plan/expansion_myopic[myopic_capacity_expansion]`.

A step's output revision travels back as a Prefect table artifact (`OUTPUT_ARTIFACT_KEY`), published by `run-block` and read through the Prefect API, rather than through a shared volume, which would be the one thing tying every container to a single machine.
Manta's backend reads the same artifact to report each step's output.
Only the small revision pointers go that way; model data never passes through Prefect or the orchestrator at all.
This is an MVP shortcut: once data records are tracked in Manta's own database, both the orchestrator and the backend should consider reading step outputs from there instead.

### The catalogue crosses as a JSON string, never a dict

`run-playbook` never imports a playbook library, so it cannot resolve a block by name on its own the way `playbook.blocks.resolve_block` normally would.
Whatever dispatches a run has to hand it a `Catalogue` describing every block the playbook could use; `catalogue_parameter()` / `parse_catalogue_parameter()` are how that crosses.

It must be a JSON **string**, never a plain dict parameter: Prefect walks a dict flow parameter and resolves any `{"$ref": ...}` inside it as its own block-document reference.
A catalogue of JSON schemas is full of `$ref`s, so passing one as a dict crashes the flow run with `Block document ID '#/$defs/...' is not a valid UUID`.
This cost a full debug cycle once — don't revert it.

### Job containers must import their playbook library before looking anything up

`run-block` executes inside a fresh container that has a playbook library installed but has imported nothing yet.
`PrefectBlockRunner` passes the block's `module:Class` from the backend's catalogue as the `locator` parameter, and `run_block` imports that module and nothing else.
So a block container needs no list of block libraries, and a playbook library installed in one block image cannot break the blocks of another.
The backend alone reads `MANTA_BLOCK_SOURCES`, at startup, to know which libraries' catalogues and playbooks to offer.

## Why block containers hold Prefect, and why the bare image still exists

A Prefect worker never marks a flow run `COMPLETED`.
It starts the infrastructure and waits, and reports `CRASHED` only on a non-zero exit (`prefect/workers/base.py`); the terminal state and the result are reported by the Prefect engine *inside* the container.
A container with no Prefect would run its block correctly, exit 0, and leave the flow run `PENDING` for ever.

So the image a block runs in is built in two stages, in one file (`docker/block-image.Dockerfile`):

```
bare                     (stage 1)   the artifact a block author writes, tests
        │ FROM                        and runs against. No Prefect. No
        ▼                             orchestration code.
block-prefect-runtime    (stage 2)   + prefect, runner. Named for
                                      what it specifically is: the
                                      Prefect-flavored runtime a block executes
                                      under, not "the" runtime a block needs in
                                      general. Built and registered by whatever
                                      deploys this runtime; block authors never
                                      build it, name it, or depend on it.
```

Only `block-prefect-runtime` is compose-managed; `bare` exists so the split above is real and testable — running a playbook library's own test suite inside it stays an exact environment-parity check — not so anyone builds and runs it on its own.
The ~15 lines that reach `block-prefect-runtime` (`run_block`) import a block only when asked for one by name.

TODO(post-MVP): this file bakes one specific playbook library into the image at build time today, and that's a real limitation, not just a stopgap detail: every block environment has to be baked into an image maintained in *this* repo, so a third-party author adding a new modelling framework (Calliope, say) cannot do it without a PR here and a rebuild of these images.
Two things should change together, post-MVP, once `playbook` is published and a playbook library can be its own, separately versioned thing:

- `docker/block-image.Dockerfile`'s `bare` stage belongs in the library's own repo — it should build and publish its own bare image, and this file should only build `block-prefect-runtime`, `FROM` whatever the library publishes.
- Per-step, run-time resolution could replace the static `MANTA_ENV_IMAGES` mapping entirely: a playbook names the blocks it needs, and the container fetches exactly those from whichever library publishes them (see `Block.MANIFEST` / `EnvironmentSpec.manifest` / `.image`, unused today), so the targeted library could change per run with no image rebuild.
  Not a decision, just one option — it would need real design work of its own, a fetch mechanism, and a cached or prebuilt environment layer underneath it, since installing a solver stack from scratch at container start takes minutes, not seconds.

Neither is done now because `playbook` isn't published yet — a library's own build still needs `playbook`'s source copied in alongside it, so the two can't really be built or resolved independently until that changes.
`config.exec_image()` staying the single place a declared environment becomes something concrete is what will keep either change to one function plus a new step, not a refactor of every call site.

<!-- --8<-- [start:docs-dev] -->
## Configuration

Everything in `config.py` is read from the environment (`MANTA_*`, `S3_*`, `PREFECT_API_URL`, ...), never from code — see the module for the full list and its defaults.
Only the provisioner (`python -m runner.deploy`) reads most of it; once a work pool's job template carries a value, every block run inherits it without anything here being consulted again.

## Testing

Run these from the `runner` folder:

```bash
uv sync
uv run pytest
```

Tests live in `tests/`, exercising the flows through their undecorated functions and `PrefectBlockRunner` with `run_deployment` stubbed — no live Prefect server or Docker daemon needed.
`tests/test_isolation.py` is the boundary this package cannot afford to lose by accident: that it never imports this monorepo's own backend or a playbook library.
<!-- --8<-- [end:docs-dev] -->
