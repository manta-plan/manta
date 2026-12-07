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
The names of the flows and of the `step_path` and `step_name` parameters are therefore part of the contract between the runner and the backend.

## State

The table below shows the state of each element in the runner on 6 December 2026.

| Element | State | Where |
| --- | --- | --- |
| `run-playbook` with the playbook document and the input values | Merged | #381, #556 |
| Global time limits, the heartbeat, and the cancel of one awaited block run | Merged | #430 |
| The selection inside the `RevisionRef` of a `run-block` flow run | Open PR | #523 |
| The cut in the `run-block` flow, the step path, the check of settings at the start of a run, the reason of a failed block, and the cancel of a run | Steps 1 to 5 | No PR has them |

## Steps

All paths are under `runner/`.
The check of every step is `uv run pytest` in `runner/`.
The tests in `tests/test_flows.py` replace `run_deployment` and the Prefect client with fakes, so they cannot show how Prefect links or cancels runs.
A step that depends on that behaviour adds a test with `prefect_test_harness`, and runs one playbook through the stack, as `docs/howto/run-a-playbook-through-the-rest-api.md` describes.
A step that changes how a run behaves updates `docs/explanation/orchestration.md` and `docs/explanation/run-lifecycle.md` in the same PR.

1. Follow the cut, in #523.
   Files: `src/runner/flows.py`, `tests/test_flows.py`.
   The `run-block` flow now calls the `run` of the block on the opened revision.
   It is to call `run_block` of `playbook.blocks.run` with the selection of the `RevisionRef`, so that the block receives the cut revision and its results are written back.
   Check: a test sends a `RevisionRef` with a selection and expects `run_block` to receive it.
2. Send the step path to each block run, and raise the errors of `playbook`.
   Files: `src/runner/flows.py`, `tests/test_flows.py`.
   `PrefectBlockRunner.run_block` takes the `StepAddress` of step 7 of the [plan for `playbook`](playbook.md), in place of `step_path`.
   The `run-block` flow gets the parameter `step_path`, as text joined with `/`.
   It keeps `step_name` until step 6 of the [plan for the backend](backend.md) no longer reads it.
   `run_block` passes the step path to `run_deployment` as `flow_run_name`.
   The flow loses its name template, which would print a list as Python text.
   `PrefectBlockRunner` raises `BlockFailedError`, `BlockCrashedError`, `BlockTimedOutError`, or `BlockCancelledError` of `playbook`, from the final state of the block run.
   This step closes the runner part of manta-plan/manta#480.
   Check: a test with a nested step expects the parameter `step_path` to be `plan/expansion_myopic`, and the same text as the flow run name.
3. Check the settings of every block when a run starts.
   Files: `src/runner/flows.py` (a new `check-settings` flow), `src/runner/deploy.py`, `tests/test_flows.py`, `tests/test_deploy.py`.
   The backend checks settings from the JSON schema.
   A rule that a block states only in code is therefore first enforced inside the block's container, which can be hours into a run.
   Before the first block, `run_playbook` starts one `check-settings` flow run per environment of the plan.
   The flow builds the settings model of every planned block of that environment, and returns the problems as issues with the path of the step and the setting.
   With an issue, the run fails with the code `settings.invalid` before any block starts.
   The playbook run publishes the issues as an artifact, which step 7 of the [plan for the backend](backend.md) reads.
   `deploy.py` deploys `check-settings` to the blocks pool, and extends the heartbeat automations from `run-block` to every flow of that pool.
   Check: a test with a setting that only the block's model refuses expects no `run-block` flow run and one issue in the artifact.
4. Publish the reason of a failed block.
   Files: `src/runner/flows.py`, `tests/test_flows.py`.
   When a block raises, the `run-block` flow publishes an artifact with the class of the exception and its message, without the traceback.
   A block library raises an error with a message for the user, such as "the model is infeasible".
   Any other exception gets the code `block.error`.
   Where the error has a `setting_path`, as step 7 of the [plan for `playbook`](playbook.md) adds, the artifact also has one issue with the step path and the setting path, in the shape of the issues of step 3.
   Check: a test with a block that raises expects the artifact, and no traceback in it.
   A second test with a block that raises with a `setting_path` expects one issue in the artifact.
5. Cancel the block run in flight when a user cancels a run.
   Files: `src/runner/flows.py`, `tests/test_flows.py`.
   The backend cancels the playbook run through Prefect, as step 11 of the [plan for the backend](backend.md) describes.
   When the playbook run is cancelled, `_wait_for_block_run` cancels the block run that it waits for, as it does today when the time limit of a run ends.
   The run then ends with the code `run.cancelled`, and the steps after the cancelled one are not run.
   Check: a test with `prefect_test_harness` cancels a run with one running block, and expects both flow runs cancelled.

## Risks

- `check-settings` adds one container start per environment to every run.
  It runs once per run, not once per block.
  It replaces a failure hours later.
- The backend reads a run through Prefect in several places today.
  A new child flow run such as `check-settings` breaks its list of steps.
  Step 6 of the [plan for the backend](backend.md) reads only the `run-block` children, and merges in the same release as step 3 of this plan.
- A run started before step 2 has block runs without `step_path`.
  The backend reads `step_name` for those, so step 2 keeps that parameter.

## Done when

- `uv run pytest` passes in `runner/`.
- `cluster-expand-dispatch-period` runs through the stack with `period: 2030`.
  Each block run has its step path as its name.
- A run with a setting that only the block's model refuses fails before any block starts, with one issue.
- A failed block run has an artifact with its reason.
  A cancelled run has no block run in flight.
