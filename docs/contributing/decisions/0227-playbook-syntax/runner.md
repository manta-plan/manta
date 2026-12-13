<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Plan: runner

> [!NOTE]
> This plan was written by AI.

## Goal

The runner runs every element of the syntax in [ADR 227](../0227-playbook-syntax-after-github-actions.md) on Prefect.
A block then receives the revision cut to its selection.
Each block run has the path of its step.
A run checks the settings of every planned block before the first block starts.
A failed block run states its reason.
A user can cancel a run with its block run in flight.

Out of scope: blocks on Kubernetes (manta-plan/manta#77, manta-plan/manta#190), and how the backend reads a run, which the [plan for the backend](backend.md) covers.

## Decision

The runner implements the `BlockRunner` protocol of `playbook` as `PrefectBlockRunner`.
`run-playbook` runs `execute_playbook` in the playbook worker; `run-block` runs one block in a container of the block's environment.
A new `check-settings` flow builds the settings models of the planned blocks of one environment, in a container of that environment.
The backend reads the state of a run from Prefect itself.
The names of the flows and of the `step_name` parameter, which holds the step path joined with `/`, are therefore part of the contract between the runner and the backend.
A `run-block` flow run imports its block from the `locator` parameter, the `module:Class` that the catalogue of the backend gives, so a block container needs no list of block libraries.

## State

The table below shows the state of each element in the runner on 13 December 2026, at `7f1ae442` on `main`.

| Element | State | Where |
| --- | --- | --- |
| `run-playbook` with the playbook document and the input values | Merged | #381, #556 |
| Global time limits and the heartbeat | Merged | #430 |
| The cancel of a run, with the block run in flight and the `finish-playbook-run-cancellations` automation in `deploy.py` | Merged | #430, #642 |
| The selection inside the `RevisionRef` of a `run-block` flow run, and the cut in the `run-block` flow | Merged | #523 |
| A memory limit with no swap and a CPU limit on each block container, from `job_limits` in `config.py`, and `OMP_NUM_THREADS` under a CPU limit | Merged | #666 |
| `PREFECT_API_AUTH_STRING` in the environment of a block container, from `job_environment` | Merged | #751 |
| The block of a `run-block` flow run imported from its `locator`, and no `MANTA_BLOCK_SOURCES` in a block container | Open PR, which now conflicts with #666 and #751 in `src/runner/config.py` | #694 |
| A `step_path` parameter on `run-block`, a list beside `step_name` | Open PR, against step 2 | #716 |
| The output of a block run reused for the same block, settings with their defaults, input revision with its selection, and image; the Prefect state `Cached`, a `cached-from:` tag, `block-cache-*` artifacts, and images pinned to their digests in `deploy.py` | Open PR | #705 |
| The errors of `playbook` for a block run, the check of settings at the start of a run, and the reason of a failed block | Steps 2 to 4 | No PR has them |

## Steps

All paths are under `runner/`.
The check of every step is `uv run pytest` in `runner/`.
The tests in `tests/test_flows.py` replace `run_deployment` and the Prefect client with fakes, so they cannot show how Prefect links or cancels runs.
A step that depends on that behaviour adds a test with `prefect_test_harness`, and runs one playbook through the stack, as `docs/howto/run-a-playbook-through-the-rest-api.md` describes.
Since #751, that run needs the Prefect login in `PREFECT_API_AUTH_STRING`.
A step that changes how a run behaves updates `docs/explanation/orchestration.md` and `docs/explanation/run-lifecycle.md` in the same PR.

1. Follow the cut. Done in #523.
   Files: `src/runner/flows.py`, `tests/test_flows.py`.
   The `run-block` flow calls `run_block_on` of `playbook.blocks.run`, which opens the `RevisionRef` and calls `run_block` with its selection, so that the block receives the cut revision and its results are written back.
   Check: a test sends a `RevisionRef` with a selection on `period`, and expects a block that sees no `period` dimension.
2. Raise the errors of `playbook` for each block run.
   Files: `src/runner/flows.py`, `tests/test_flows.py`.
   `PrefectBlockRunner.run_block` takes the `StepAddress` of step 7 of the [plan for `playbook`](playbook.md), in place of `step_path`.
   The `run-block` flow keeps its `step_name` parameter, which `flows.py` already sets to the step path joined with `/`.
   Step 6 of the [plan for the backend](backend.md) matches a block run to its step by that parameter, so the flow gains no second parameter with the same value.
   #716 adds such a parameter, `step_path`, as a list; it is to drop it and keep the text in `step_name`, as ADR 227 writes a step path as text everywhere.
   `run_block` passes the step path to `run_deployment` as `flow_run_name`.
   The flow loses its name template, which would print a list as Python text.
   `PrefectBlockRunner` raises `BlockFailedError`, `BlockCrashedError`, `BlockTimedOutError`, or `BlockCancelledError` of `playbook`, from the final state of the block run.
   This step closes the runner part of manta-plan/manta#480.
   Check: a test with a nested step expects the parameter `step_name` to be `plan/expansion_myopic`, and the same text as the flow run name.
3. Check the settings of every block when a run starts.
   Files: `src/runner/flows.py` (a new `check-settings` flow), `src/runner/deploy.py`, `tests/test_flows.py`, `tests/test_deploy.py`.
   The backend checks settings from the JSON schema.
   A rule that a block states only in code is therefore first enforced inside the block's container, which can be hours into a run.
   Before the first block, `run_playbook` starts one `check-settings` flow run per environment of the plan.
   The flow imports every planned block of that environment from the `locator` of its catalogue entry, as `run-block` does after #694.
   It builds the settings model of each, and returns the problems as issues with the path of the step and the setting.
   With an issue, the run fails with the code `settings.invalid` before any block starts.
   The playbook run waits for a `check-settings` flow run as for a block run, so it sends the awaited event under the name of that flow, and cancels the flow run when the wait is cut short.
   The playbook run publishes the issues as an artifact, which step 7 of the [plan for the backend](backend.md) reads.
   `deploy.py` deploys `check-settings` to the blocks pool, so it runs under the memory and CPU limits of #666, and extends the heartbeat automations from `run-block` to every flow of that pool.
   Check: a test with a setting that only the block's model refuses expects no `run-block` flow run and one issue in the artifact.
   A second test ends the playbook run while `check-settings` runs, and expects that flow run cancelled.
4. Publish the reason of a failed block.
   Files: `src/runner/flows.py`, `tests/test_flows.py`.
   A block library raises `BlockRunError` with a message for the user, such as "the model is infeasible", and the `run-block` flow publishes that message in an artifact, without the traceback.
   Any other exception gets the code `block.error` and the message "The block `<name>` stopped with an unexpected error. Its log has the details."
   Its class and message go to the log of the block run only.
   Where the error has a `setting_path`, as step 7 of the [plan for `playbook`](playbook.md) adds, the artifact also has one issue with the step path and the setting path, in the shape of the issues of step 3.
   Check: a test with a block that raises expects the artifact, and no traceback in it.
   A second test with a block that raises with a `setting_path` expects one issue in the artifact.

## Risks

- `check-settings` adds one container start per environment to every run.
  It runs once per run, not once per block.
  It replaces a failure hours later.
- The backend reads a run through Prefect in several places today.
  A new child flow run such as `check-settings` breaks its list of steps.
  Step 6 of the [plan for the backend](backend.md) reads only the `run-block` children, and merges in the same release as step 3 of this plan.
- The backend finds the step of a block run by `step_name` alone.
  A change to how `flows.py` builds that parameter from the step path breaks step 6 of the [plan for the backend](backend.md), so its test checks the parameter of a nested step.
- The cache of #705 fills the defaults of the settings of a block from its JSON schema, beside `apply_settings` of `playbook`, which resolves the settings of a run.
  Where the two differ, a step reuses an output computed with other settings.
  Its index lives in Prefect artifacts, which the move of run data to Manta's database has to carry too.

## Done when

- `uv run pytest` passes in `runner/`.
- `capacity-expansion` runs through the stack with `period: 2030`.
  Each block run has its step path as its name.
- A run with a setting that only the block's model refuses fails before any block starts, with one issue.
- A failed block run has an artifact with its reason.
  A cancelled run has no block run in flight.
