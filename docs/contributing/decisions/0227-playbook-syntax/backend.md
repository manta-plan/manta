<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Plan: backend

> [!NOTE]
> This plan was written by AI.

## Goal

The backend tells the frontend everything it needs to show a playbook, a draft, and a run with any element of the syntax in [ADR 227](../0227-playbook-syntax-after-github-actions.md).
The frontend then never evaluates an expression, and never guesses which block run belongs to which step.
Every problem reaches the frontend in one shape: a code, a message, and the step, input, or setting at fault.

Out of scope: playbooks stored in the database (manta-plan/manta#187).

## Decision

The backend calls `playbook` for every answer about a playbook: `effective_inputs`, `apply_settings`, `find_playbook_issues`, and `plan`.
It keeps reading a run from Prefect itself, in `services/run_service.py`, with three fixes.
It reads only the `run-block` children of a playbook run, it reads them page by page, and one module has the names of Prefect states.
It gains one new source, the data record that a run starts from, which it reads for the dimensions, the labels, and the type of the labels.
It reads the record in its own process with `datarecord`, which it already depends on, and only for a project that the user may read.
We do not read labels through the datarecord session container, because that container has no endpoint for them and would need a new one.

## State

The table below shows the state of each element in the backend on 6 December 2026.

| Element | State | Where |
| --- | --- | --- |
| The playbook detail with `inputs`, `default_settings`, `doc`, and `blocks` | Merged | #551 |
| `inputs` and `settings` in validation and run requests, stored on the run | Merged | #556 |
| `skipped_steps` and `resolved_settings` from validation | Merged | #561 |
| `x-manta-record` in the settings schema of a block | Merged | #312 |
| The log of one step | Open PR | #572 |
| One error shape, and validation against the data record | Steps 2 to 4 | manta-plan/manta#269 |
| Selections, and the steps, failures, logs, and output of a run | Steps 5 to 10 | manta-plan/manta#529, manta-plan/manta#480, manta-plan/manta#537, manta-plan/manta#370 |
| The cancel of a run, and no answer 501 for an input | Steps 11 and 12 | manta-plan/manta#189, manta-plan/manta#531 |

The table below shows what each request of the playbook syntax returns on `main`.

| Request | The backend returns |
| --- | --- |
| `GET /v1/playbooks/{playbook_name}` | `inputs`, `default_settings`, `doc`, and `blocks` |
| `POST /v1/playbooks/{playbook_name}/validate` | `issues`, and with no issue `skipped_steps` and `resolved_settings` |
| `POST /v1/runs` | The run, after it merges the settings, checks the playbook, and stores the request |
| `GET /v1/runs/{run_uuid}` | The run, with the `inputs` and `settings` of its request |

`doc` is the playbook as written, with each nested playbook written out in place and no expression evaluated.
`blocks` has the summary and the settings schema of each block that a step runs.
`default_settings` has the default settings of a playbook by step id, until #547 removes their files.
The validation and run requests take the same two mappings: `inputs` by input name, and `settings` by step path.
The backend refuses any other key with HTTP 422, and stores `inputs` and `settings` in two JSONB columns of the `runs` table, as the request gave them.

## Steps

All paths are under `backend/`, and source paths are under `backend/src/manta/`.
The check of every step is `uv run pytest` and `uv run ruff check .` in `backend/`.
A step that changes a route, a request, or a result also runs `pixi run docs-openapi` in the repository root and commits `docs/reference/backend/openapi.json`.

1. Follow the open `playbook` PRs as they merge.
   Files: `services/playbook_service.py`, `services/results/playbook_result.py`, `tests/unit/services/test_playbook_service.py`.
   After #533, `GetPlaybookResult.inputs` returns `coordinate` inputs with their `dim`, and `list` and `dict` inputs.
   An issue about one entry of a `dict` has an `input_path` of two parts (manta-plan/manta#531).
   After #547, the playbook detail drops `default_settings`, and `PlaybookService.run_playbook` calls `apply_settings` once, with the settings of the run.
   Check: a test gets the detail of `cluster-expand-dispatch-period` and expects `{"type": "coordinate", "dim": "period"}` in `inputs`.
2. Answer every refused request in one shape.
   Files: the exception handlers of the app, `services/playbook_service.py`, `services/run_service.py`, the request models under `routes/v1/requests/`, and their tests.
   Today a refused run has an object with `message` and `issues`.
   A missing revision and a run limit have plain text.
   A misspelt key has a list from pydantic.
   Every answer with a status from 400 to 499 is to have a `code`, a `message`, and where they exist `issues`.
   Each issue has the `code` of step 5 of the [plan for `playbook`](playbook.md).
   A key that a request does not have becomes an issue with the path of that key.
   The codes include `run.limit_reached`, `record.revision_missing`, and `record.unreadable`.
   Check: a test for each of the four cases above expects a `code` and a `message`, and no text from pydantic.
3. Read a data record for validation.
   Files: `services/datarecord_store_service.py`, and its tests.
   A new method opens the revision with `open_revision` and the workspace of `config/datarecord_config.py`.
   It returns the dimensions that the record populates, the labels of each, and the type of the labels, through `record_contents` of `playbook-library`.
   It also returns the number of labels of each dimension, whether the dimension is ordered, and the parts of a compound label.
   The type comes from the schema in the manifest of the record.
   The method has no route, because the frontend reads the labels for a field through the datarecord session of the project.
   A `select` names a part of a compound dimension, so the method returns the labels of each part, such as `timestep` and `period` for `snapshot`.
   Check: a test against a store with the periods 2030 and 2040 expects whole-number labels of the type `integer`, and an ordered dimension.
4. Check a playbook against the data record.
   Files: `routes/v1/requests/playbook_request.py`, `routes/v1/playbook_route.py`, `services/playbook_service.py`, `services/run_service.py`, and their tests.
   `ValidatePlaybookConfigRequest` gains an optional `project_uuid` and `data_record`, with the fields that `CreateRunRequest` has.
   The route runs the check of `RunService._raise_for_record_issues`, so a user cannot make the backend open a store of another project.
   `PlaybookService.find_config_issues` builds the record contents for the dimensions that the playbook refers to, and passes them to `find_playbook_issues` as `record`.
   It keeps the contents of each dimension by revision id and dimension, because a revision never changes.
   A playbook that refers to a dimension that is not in the cache reads that dimension from the store, so its check receives every dimension it refers to.
   A revision that is missing or a store that cannot be read is an issue of the new kind `record`, and not a failed request.
   `RunService.create_run` always passes the record, so a run is checked once more when it starts.
   This step follows step 6 of the [plan for `playbook`](playbook.md), and closes manta-plan/manta#269.
   Check: a test validates `select: {period: 2031}` against a store without that period and expects one `dims` issue with the path of the step.
   A second test validates a draft with the `project_uuid` of a project that the user may not read, and expects the answer 403 with a `code`.
   A third test validates two playbooks against one revision, the second referring to a dimension the first does not, and expects no `dims` issue for the second.
5. Return the selection of each step.
   Files: `services/results/playbook_result.py`, `services/playbook_service.py`, and their tests.
   `ValidatePlaybookConfigResult` gains `resolved_select`, with the selection of each block step by step path and every expression evaluated.
   It is `null` when validation finds an issue of a kind that stops the plan.
   This step closes manta-plan/manta#529, with the `select` of a run step in step 6.
   Check: a test with the input `period: 2030` expects `{"expansion": {"period": 2030}, "dispatch": {"period": 2030}}`.
6. List the steps of a run by step path.
   Files: `services/run_service.py`, a new `services/prefect_states.py`, `services/results/run_result.py`, `tests/unit/services/test_run_service.py`, `tests/integration/routes/v1/test_run_route.py`.
   `get_run_steps` builds its rows from the `run-block` flow runs under the playbook run and from `walk_planned`, so it returns one row for each block step, nested steps included.
   It filters the child flow runs by the name of the `run-block` flow, so a `check-settings` flow run is not a row.
   It reads them page by page, because Prefect returns at most 200 rows per request.
   It matches a block run to its step by the `step_path` parameter.
   A block run that was started before step 2 of the [plan for the runner](runner.md) has only `step_name`, which it reads in its place.
   A row has `path` in place of `name`, the `select` of its step, and no row has the status `UNKNOWN`.
   `prefect_states.py` maps the names of Prefect states to the statuses of Manta.
   It is the only module that names a Prefect state, such as the `TimedOut` name that `run_service.py` imports today.
   A `path` is text joined with `/`, where manta-plan/manta#480 asks for a list.
   This step closes that issue.
   Check: a test with a nested playbook expects a row with the path `plan/expansion_myopic` and the status of its block run.
   A second test with 250 fake `run-block` children and one `check-settings` child expects the status of the 250th block run, and no row for `check-settings`.
7. Return why a run or a step failed.
   Files: `services/results/run_result.py`, `services/run_service.py`, `services/prefect_states.py`, and their tests.
   `GetRunResult` and each run step gain `failure`, with a `code`, a `message`, and `issues` in the shape of the issues of validation.
   A failure has issues wherever its cause has a place in the settings, and none for a cause such as an infeasible model, a time limit, or a killed container.
   A code names one cause that a user can act on.
   The codes of a step are `settings.invalid` from the check at the start of a run, and `block.error` and the codes that a block raises.
   The others are `block.crashed` with its exit code, and `block.timed_out`.
   The backend reads the message of a block from the artifact of step 4 of the [plan for the runner](runner.md).
   It reads the issues of `settings.invalid` from the artifact of step 3 of that plan, and the issue of a block error that names a setting from the artifact of step 4.
   The codes of a run are `settings.invalid`, when the check at the start refuses a setting, and `run.timed_out`, `run.cancelled`, `run.orphaned`, and `run.no_worker`.
   A run that has waited longer than a minute with no worker for its pool has the status `PENDING` and the code `run.no_worker`.
   A step has the status `CANCELLED` when a cancel stopped it, and `NOT_RUN` when it comes after a failed step.
   No step of a finished run has the status `NOT_STARTED`.
   Check: a test for each code expects the status, the code, and a message without a traceback.
8. Return the log of one step.
   Files: `services/run_service.py` (`get_run_logs`), `routes/v1/run_route.py`, `services/results/run_result.py`, and their tests.
   Merge #572, then read the log of a step by the step path of its block run, as step 6 matches it.
   The log of a run without a step stays the log of the playbook worker.
   The reason of a failed block is often only in the log of its block run, so this step is part of stage 2 of the [plan](README.md).
   This step closes manta-plan/manta#537.
   Check: a test asks for the log of `plan/expansion_myopic` and expects the lines of that block run alone.
9. Return the output of a run.
   Files: `services/results/run_result.py`, `services/run_service.py`, a migration under `migrations/versions/`, and their tests.
   `GetRunResult` gains `output`, the revision that the last step of the run returned.
   Each step keeps the `output` of its own row, which is an intermediate result.
   The backend stores the output and the intermediate results on the run when it finishes, as manta-plan/manta#370 asks.
   Check: a test with a run of three steps expects the output of the third step as `output`, and an `output` on each of the three rows.
10. Write a step path in one format.
    Files: `services/playbook_service.py`, `services/results/playbook_result.py`, `services/results/run_result.py`, and their tests.
    `skipped_steps`, the `step_path` of an issue, and the `path` of a run step are text joined with `/`.
    The keys of `resolved_settings`, `resolved_select`, and `settings` have the same format.
    Check: one test asserts the same text for one nested step in all six places.
11. Cancel a run.
    Files: `routes/v1/run_route.py`, `services/run_service.py`, and their tests.
    A new `POST /v1/runs/{run_uuid}/cancel` sets the playbook run to cancelling through the Prefect client, after the check that the user may change the project.
    Step 5 of the [plan for the runner](runner.md) then cancels the block run in flight.
    Check: a test cancels a run and expects the status `CANCELLED` with the code `run.cancelled`.
12. Remove the answer 501 for an input that the run form cannot enter.
    File: `services/playbook_service.py` (`_check_input`, which #533 adds).
    This step follows step 3 of the [plan for the frontend](frontend.md).
    Check: a playbook with a required `coordinate` input returns its detail with status 200.

## Risks

- Opening a revision in the backend process adds a read of the object store to a validation request.
  Step 4 reads only the dimensions that the playbook refers to, and keeps each by revision id and dimension.
- Steps 2, 6, and 10 change the shape of a response, so each is a breaking change with a `feat!` title.
  The frontend step that follows each one merges in the same release.
- A run from before step 6 has block runs without `step_path`.
  Step 6 reads `step_name` for those.
  A run in the `when` and `globals` format is deleted by a script that the PR of step 6 adds and documents.
- The backend depends on the names of the runner's flows and parameters.
  Step 6 keeps those names as constants in `prefect_states.py`, so a rename in the runner changes one module of the backend.

## Done when

- `uv run pytest` passes in `backend/`.
- `docs/reference/backend/openapi.json` is current.
- For `cluster-expand-dispatch-period`, validation returns `resolved_select`.
  The steps of a run return one row per block step by path.
- No row in the steps of a run has the status `UNKNOWN`.
- Every failed run and failed step has a `failure` with a code.
- Only `services/prefect_states.py` names a Prefect state.
