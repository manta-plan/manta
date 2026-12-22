<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 705: Reuse the output of a block step that ran before with the same input, settings, and image

| ADR        | 705                                                                                                                  |
| ---------- | -------------------------------------------------------------------------------------------------------------------- |
| Status     | Accepted, 14 December 2026. Implemented in the pull request that adds it.                                            |
| Decided in | The issue [#124][] and the proposing PR [#705][]                                                                     |

> [!NOTE]
> The rest of this ADR was drafted with AI assistance.
> The author reviews it, and writes the intent above and completes the "Decided in" row in their own words.

## Context

Manta starts every step of a playbook again on each run.
So a user who changes a setting of the last step also waits for every earlier step, although each of them writes the same output as before.
For the MVP, users choose from a few shipped playbooks and example data records, so many runs repeat steps that an earlier run already completed ([#124][]).

Three constraints shaped the design:

- The MVP adds no tables to Postgres ([#283][]).
- The playbook worker dispatches the steps but cannot import a block.
  It knows a block's settings only from the catalogue that the backend passes to each run.
- The runner already publishes the output revision of a step as a Prefect table artifact.
  The backend reads the steps of a run from Prefect too.

## Decision

Before the runner dispatches a block step, it looks for an earlier output of the same block from the same input revision, in the same image, with the same settings once their defaults are filled in.
When it finds one, the step reuses that output without starting a container.
Neither a playbook nor a run request can turn this off.

We considered four other options:

- Prefect's own result caching.
  Prefect caches the results of tasks inside the process that runs them.
  A step runs in a container of its own, so the container would start before Prefect could find a cached result.
- An index of outputs in a Postgres table.
  [#283][] rules out new tables for the MVP.
  Manta also currently tracks the outputs themselves only in Prefect artifacts ([#370][]).
- Settings compared as the step writes them.
  A step that leaves out a setting would then miss the output of a step that writes out its default value.
- A switch in the run request to run every step again.
  Every shipped block currently gives the same output for the same input, settings, and image, so a user gains nothing from the switch.

## Design

```text
Runner, before a block step
   |  settings := the step's settings, with defaults filled in from the catalogue
   |  key := hash(block, block locator, settings, input revision and selection, image digest,
   |         settings schema digest)
   |  latest Prefect artifact "block-cache-<key>"?
   |
   +-- found:   record a completed run-block flow run, state name "Cached",
   |            tag "cached-from:<flow run that computed it>", and return its output
   |
   +-- missing: dispatch run-block; the block container checks the settings schema digest,
                runs the block, and the runner publishes "block-cache-<key>" on completion
   v
Backend: the step is COMPLETED with cached: true and cached_from {run_uuid, step}
   v
Frontend: the Run tab labels the step "Reused" and links to the run that computed it
```

1. Provisioning pins each block image to a digest (`deploy.pinned_exec_images`).
   It passes the digests to the playbook worker in the job variables of the `run-playbook` deployment.
   So the image in the key names the block code exactly, where a tag could move on to a new build.
2. The runner fills in the defaults from the block's settings schema in the catalogue (`flows._settings_with_defaults`).
   It fills nested groups, including a group that a step may leave out (`Model | None`).
   It does not fill a list of groups, or a setting that accepts a value other than one group or nothing, such as `Model | dict`.
3. The key also holds a digest of the block's settings schema, as the catalogue of the run describes it.
   The runner passes that digest to the `run-block` flow, whose container refuses to run the block when the block's own schema gives a different digest (`StaleCatalogueError`).
   This check protects a run that waited in the queue while provisioning installed a newer image: its catalogue may give a default that the new image no longer uses.
   Such a run never reuses an output under that default, and never writes one.
4. A failed step publishes no cache artifact, so the next run starts it again.
5. Deleting a project deletes the artifacts of its runs, together with the data records that hold the outputs.

[Run lifecycle](../../design/platform/run-lifecycle.md#reusing-an-earlier-output) describes the reuse as a user sees it.

## Consequences

A run that repeats an earlier run starts containers only for the steps whose settings changed, and for the steps after them.
Starting a failed run again with the same request reuses every step that completed before the failure.

Manta currently treats every block as deterministic: the same input, settings, and image give the same output.
A block that samples at random, without a seed among its settings, breaks this rule.
Manta would reuse its output where it should run the block again.

A run that waited in the queue while provisioning installed a newer image fails at its first block step.
The user then starts it again.

Where a step leaves out a default inside a list of groups, or inside a setting such as `Model | dict`, the step runs again although an earlier output would match.
The cache misses in these cases; it never returns a wrong output.

The change touches the runner, the backend, the frontend, and provisioning in `runner/deploy.py`.
The blocks and `playbook-library` stay as they are.

Read this ADR again when either of two things happens:

- Data records move to Postgres ([#370][]).
  The index of outputs then moves there too, out of the Prefect artifacts.
- A block that is not deterministic joins a block library.
  Runs then need a way to turn the reuse off.

[#124]: https://github.com/manta-plan/manta/issues/124
[#705]: https://github.com/manta-plan/manta/issues/705
[#283]: https://github.com/manta-plan/manta/issues/283
[#370]: https://github.com/manta-plan/manta/issues/370
