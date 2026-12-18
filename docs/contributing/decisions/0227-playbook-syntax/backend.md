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
It reads the playbooks and the catalogue of each block library that `MANTA_BLOCK_SOURCES` names once, at startup, through `known_playbooks` and `known_catalogue` of `playbook`, and imports no block library.
For the MVP, it keeps reading a run from Prefect itself, in `services/run_service.py`, with two fixes.
It reads only the `run-block` children of a playbook run, and one module has the names of Prefect states.
It reads them without paging, because no playbook of the MVP has 200 block runs, the most that Prefect returns for one request.
After the MVP, the backend is to read the steps, failures, and logs of a run from Manta's database, which is a point to read [ADR 227](../0227-playbook-syntax-after-github-actions.md) again.
It gains one new source, the data record that a run starts from, which it reads for the dimensions, the labels, and the type of the labels.
It reads the record in its own process with `datarecord`, which it already depends on, and only for a project that the user may read.
We do not read labels through the datarecord session container, because that container has no endpoint for them and would need a new one.
Only the frontend calls validation, so the check against the record can later move to that container to make it faster, without a change to the request or the answer.

## State

The table below shows the state of each element in the backend on 13 December 2026, at `7f1ae442` on `main`.

| Element | State | Where |
| --- | --- | --- |
| The playbook detail with `inputs`, `default_settings`, `doc`, and `blocks` | Merged | #551 |
| `inputs` and `settings` in validation and run requests, stored on the run | Merged | #556 |
| `skipped_steps` and `resolved_settings` from validation | Merged | #561 |
| `x-manta-record` (to become `x-record` with #686) in the settings schema of a block | Merged | #312 |
| The log of one step, for top-level steps only | Merged | #572 |
| The cancel of a run, as Stop | Merged | #642 |
| The results of a finished run as `result` references in `store.json` | Merged | #649 |
| The solver threads of the instance in the `with` of each step under a CPU limit, merged after the settings of a run, in `_with_installation_settings` | Merged; a run's `threads` is replaced without an issue, and a playbook that sets them through an expression makes the detail answer 500 | #666 |
| `start_time` and `end_time` on a run and on each step, and a time on each log line | Merged | #702 |
| `RunStatus` as an enum; `scenario`, `number`, and `result_revision_uuid` on a run; `?scenario=` on `GET /v1/runs` | Merged; `result_revision_uuid` is the last published reference, which step 9 corrects | #710 |
| The steps of a run by path, nested steps and `SKIPPED` rows included, and the log of a nested step | Open PR, with `path` as a list | #716 |
| `cached` and `cached_from` on a step whose block run reused an earlier output | Open PR | #705 |
| A name of its own on a run, and the scenario of a run stored on `runs` | Open PRs | #753, #756 |
| No `default_settings` in the playbook detail, and none merged into a run | Open PR | #685 |
| Blocks and playbooks from each block library that `MANTA_BLOCK_SOURCES` names, read at startup | Open PR | #694 |
| One error shape, and validation against the data record | Steps 2 to 4 | manta-plan/manta#269 |
| Selections, and the steps, failures, logs, and output of a run | Steps 5 to 10 | manta-plan/manta#529, manta-plan/manta#480, manta-plan/manta#537, manta-plan/manta#370 |
| No answer 501 for an input, the inputs that each expression reads, and the `dim` and `items` of each input | Steps 12 to 14 | manta-plan/manta#531 |
| `integer` inputs, and `minimum` and `maximum` of a `number` or `integer` input in the playbook detail | Built | Branch `playbook/feat/time-segments-cap`, no PR yet |
| The skipped inputs of a draft | Step 15 | No PR has it |
| The resolved settings of each step, stored on the run | Step 16 | No PR has it; #677 validates a loaded run against today's playbook in the frontend |

The table below shows what each request of the playbook syntax returns on `main`.

| Request | The backend returns |
| --- | --- |
| `GET /v1/playbooks/{playbook_name}` | `inputs`, `default_settings`, `doc`, and `blocks` |
| `POST /v1/playbooks/{playbook_name}/validate` | `issues`, and with no issue `skipped_steps` and `resolved_settings` |
| `POST /v1/runs` | The run, after it merges the settings of the run and then those of the instance, checks the playbook, and stores the request |
| `GET /v1/runs/{run_uuid}` | The run, with the `inputs` and `settings` of its request, `start_time`, `end_time`, `scenario`, `number`, and `result_revision_uuid` |

`doc` is the playbook as written, with each nested playbook written out in place and no expression evaluated.
Under a CPU limit, since #666, `doc` also has the solver threads of the instance in the `with` of each step that has that setting.
`blocks` has the summary and the settings schema of each block that a step runs.
`default_settings` is empty for every playbook since #547 removed their files, and #685 removes the key.
The validation and run requests take the same two mappings: `inputs` by input name, and `settings` by step path.
The backend refuses any other key with HTTP 422, and stores `inputs` and `settings` in two JSONB columns of the `runs` table, as the request gave them.

## Steps

All paths are under `backend/`, and source paths are under `backend/src/manta/`.
The check of every step is `uv run pytest` and `uv run ruff check .` in `backend/`.
A step that changes a route, a request, or a result also runs `pixi run docs-openapi` in the repository root and commits `docs/reference/backend/openapi.json`.

1. Follow the open `playbook` PRs as they merge.
   Files: `services/playbook_service.py`, `services/results/playbook_result.py`, `tests/unit/services/test_playbook_service.py`.
   After #533, `GetPlaybookResult.inputs` returns `coordinate` inputs with their `dim`, and `list` and `dict` inputs.
   Since #533, an issue about one entry of a `dict` or a `list` has an `input_path` of two parts, and of three for a list inside a `dict`.
   The frontend's `splitInputIssues` still drops a longer path, which step 2 of the [plan for the frontend](frontend.md) covers.
   #685 drops `default_settings` from the playbook detail, and `PlaybookService.run_playbook` calls `apply_settings` once, with the settings of the run.
   #685 now conflicts with #666 in `services/playbook_service.py`, where `get_playbook` and `run_playbook` call `_with_installation_settings`.
   Check: a test gets the detail of `capacity-expansion` and expects `{"type": "coordinate", "dim": "period"}` in `inputs`.
2. Answer every refused request in one shape, from one set of error classes.
   Files: a new `errors.py`, the exception handlers of the app, `services/playbook_service.py`, `services/run_service.py`, the request models under `routes/v1/requests/`, and their tests.
   Today a refused run has an object with `message` and `issues`.
   A missing revision and a run limit have plain text.
   A misspelt key has a list from pydantic.
   Every answer with a status from 400 to 499 is to have a `code`, a `message`, and where they exist `issues`.
   Each issue has the `code` of step 5 of the [plan for `playbook`](playbook.md).
   A key that a request does not have becomes an issue with the path of that key.
   The codes include `run.limit_reached`, `record.revision_missing`, and `record.unreadable`.
   `errors.py` has a base class `MantaError` with a `code`, a `message`, and optional `issues`, and one subclass for each HTTP status that the backend answers with, such as `NotFoundError` for 404, `ConflictError` for 409, `InvalidRequestError` for 422, and `NotSupportedError` for 501.
   One exception handler, registered on the app, turns any `MantaError` into the answer above, and sends no traceback.
   Services raise these errors in place of `HTTPException`, as `_step_not_found` in `services/run_service.py` does today, so a route maps no error itself.
   Any other exception is a 500 with the code `internal.error` and a fixed message, and its traceback goes to the log only.
   Since #666, `get_playbook` raises an unhandled `PlaybookHasIssuesError` for a playbook that sets the solver threads through an expression, so the detail answers 500.
   The conflict is in the playbooks that the instance serves, not in the request, so no 4xx status fits it.
   The backend is to check every playbook of `known_playbooks` against the values that the instance fixes once, at startup, and refuse to start with the playbook, the step, and the code `settings.instance_conflict`.
   Step 9 of the [plan for `playbook`](playbook.md) later moves that check into `playbook`, and the backend keeps refusing to start.
   Check: a test for each of the four cases above expects a `code` and a `message`, and no text from pydantic.
   A second test raises each subclass of `MantaError` in a service, and expects its status and its `code`, and no traceback.
3. Read a data record for validation.
   Files: `services/datarecord_store_service.py`, and its tests.
   A new method opens the revision with `open_revision` and the workspace of `config/datarecord_config.py`.
   It returns the dimensions that the record populates, the labels of each, and the type of the labels, through `record_contents` of `playbook`.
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
   Check: a test validates `capacity-expansion-plus-dispatch` with `dispatch_period: 2030`, and expects `{"expansion_overnight": {"period": 2030}, "dispatch": {"period": 2030}}`.
6. List the steps of a run by step path.
   Files: `services/run_service.py`, a new `services/prefect_states.py`, `services/results/run_result.py`, `config/example_run.json`, a new migration under `migrations/versions/`, `tests/unit/services/test_run_service.py`, `tests/integration/routes/v1/test_run_route.py`.
   #716 builds most of this step: rows by path for nested steps, `SKIPPED` rows, the example run, and its migration.
   It writes `path` as a list and reads a `step_path` list parameter of the runner, where this step uses text and `step_name`, so #716 is to change both.
   It does not filter the child flow runs by the name of the `run-block` flow, add `prefect_states.py`, or return the `select` of a row.
   Its migration `a3f9d2c6b104` chains from `e5a1c8d3f7b2`, and is to chain from `a3f81c7d2e46` of #679, the head on `main`.
   `get_run_steps` builds its rows from the `run-block` flow runs under the playbook run and from `walk_planned`, so it returns one row for each block step, nested steps included.
   A step whose `if` is false, or that sits in a nested playbook whose `if` is false, has a row with the status `SKIPPED`, as a top-level step has on `main`; step 5 of the [plan for the frontend](frontend.md) greys out the steps of those rows.
   It filters the child flow runs by the name of the `run-block` flow, so a `check-settings` flow run is not a row.
   It matches a block run to its step by its `step_name` parameter, which the runner already sets to the step path joined with `/`.
   Today `_step_block_run` and the rows of `run_service.py` look a block run up by the `id` of a top-level step, which is why a nested step shows as `UNKNOWN`.
   A row has `path` in place of `name`, the `select` of its step, and no row has the status `UNKNOWN`.
   `prefect_states.py` maps the names of Prefect states to the statuses of Manta.
   It is the only module that names a Prefect state, such as the `TimedOut` name that `run_service.py` imports today, and the `Cached` name of #705.
   #705 gives a step whose block run reused an earlier output the status `COMPLETED`, with `cached: true` and `cached_from`; a reused step is a flag, not a status.
   A `path` is text joined with `/`, where manta-plan/manta#480 asks for a list.
   This step closes that issue.
   The example run that every new project starts with is served from `Run.snapshot`, not from Prefect, and stores each step as a row with `name`.
   The step rewrites `config/example_run.json` with `path` in place of `name`, and adds an Alembic migration that renames the key in the `steps` of every `runs.snapshot`.
   Every step of the example run is a top-level step, so its `path` is its old `name`, and the run does not need to be recorded again.
   Check: a test with a nested playbook expects a row with the path `plan/expansion_myopic` and the status of its block run.
   A second test with one `run-block` child and one `check-settings` child expects no row for `check-settings`, and a `SKIPPED` row for a skipped nested step.
   A third test seeds the example project and expects the rows of its run with `path`, and a test of the migration expects `path` in a snapshot stored with `name`.
7. Return why a run or a step failed.
   Files: `services/results/run_result.py`, `services/run_service.py`, `services/prefect_states.py`, and their tests.
   `GetRunResult` and each run step gain `failure`, with a `code`, a `message`, and `issues` in the shape of the issues of validation.
   A failure has issues wherever its cause has a place in the settings, and none for a cause such as an infeasible model, a time limit, or a killed container.
   A code names one cause that a user can act on.
   The codes of a step are `settings.invalid` from the check at the start of a run, and `block.error` and the codes that a block raises.
   The others are `block.crashed` with its exit code, and `block.timed_out`.
   `block.crashed` also covers a container that the memory limit of #666, `MANTA_BLOCK_MEMORY_LIMIT_MB`, kills.
   The backend reads the message of a block from the artifact of step 4 of the [plan for the runner](runner.md).
   It reads the issues of `settings.invalid` from the artifact of step 3 of that plan, and the issue of a block error that names a setting from the artifact of step 4.
   The codes of a run are `settings.invalid`, when the check at the start refuses a setting, and `run.timed_out`, `run.orphaned`, and `run.no_worker`.
   A run that a user stopped has the status `CANCELLED`, the state message "Stopped by the user.", and no `failure`, as #642 built it.
   A run that has waited longer than a minute with no worker for its pool has the status `PENDING` and the code `run.no_worker`.
   A step has the status `CANCELLED` when a cancel stopped it, and `NOT_RUN` when it comes after a failed step.
   No step of a finished run has the status `NOT_STARTED`.
   Since #710, `RunStatus` in `services/results/run_result.py` is an enum, and `prefect_states.py` maps the Prefect states into it.
   A run that ran past its time limit keeps the status `TIMED_OUT`, and its `failure` has the code `run.timed_out`.
   Check: a test for each code expects the status, the code, and a message without a traceback.
8. Return the log of one step.
   Files: `services/run_service.py` (`get_run_logs`), `routes/v1/run_route.py`, `services/results/run_result.py`, and their tests.
   #572 reads the log of a top-level step by its id, as `GET /v1/runs/{run_uuid}/logs?step=<id>`, from the block run whose `step_name` matches.
   #716 reads the log of a nested step by its path, as this step asks, through the `step_path` parameter that step 6 replaces with `step_name`.
   What remains is to take a step path, and to read the log of the block run that step 6 matches to it, so that a nested step has a log.
   The log of a run without a step stays the log of the playbook worker.
   The reason of a failed block is often only in the log of its block run, so this step is part of stage 2 of the [plan](README.md).
   This step closes manta-plan/manta#537.
   Check: a test asks for the log of `plan/expansion_myopic` and expects the lines of that block run alone.
9. Mark the output of a run among its published results.
   Files: `services/run_service.py` (`publish_results`), `services/datarecord_store_file_service.py` (`StoreReference`), `services/results/datarecord_store_result.py` (`StoreReferenceResult`), and their tests.
   #649 publishes a `result` reference in `store.json` for each completed step whose block is in `RESULT_BLOCKS`, as [ADR 637](../0637-publish-the-results-of-a-finished-run-as-references.md) decides.
   After step 11 of the [plan for `playbook`](playbook.md), `publish_results` reads the `result` flag of each block from the catalogue, and `RESULT_BLOCKS` goes.
   Each reference has `kind`, `run`, and `step`, and all have the same weight.
   `StoreReference` gains an optional `role`, which is `output` for the last planned step of the run, only when it completed, and `intermediate` for an earlier one.
   Since #710, `_place_runs` sets `result_revision_uuid` to the revision of the last `result` reference of the run (`published[-1]`).
   `publish_results` publishes completed steps only, so for a run whose last step failed that is an intermediate result, and the Analyse tab of #738 shows it as the result of the run.
   This step makes `_place_runs` read the reference with the role `output`, and gives no `result_revision_uuid` to a run whose last planned step did not complete.
   That fix lands early, ahead of the rest of stage 2.
   #756 changes how `_place_runs` finds the scenario of a run, so this step rebases on it if #756 merges first.
   A run published before this step keeps references without a `role`, and the Inspect tab lists them without an output.
   The published references are where the results of a run live, so this step adds no migration and no table.
   It closes manta-plan/manta#370.
   Check: a test publishes a completed run of three steps and expects one reference with the role `output` for the third step, and the role `intermediate` on the others.
   A second test places a run whose third step failed, and expects no `result_revision_uuid`.
   `services/example_data_service.py` copies the `store.json` of the example project from the example data folder, so a `result` reference of the example run has no `role` until that copy is updated, and the Inspect tab lists it without an output, as for any run published before this step.
10. Write a step path in one format.
    Files: `services/playbook_service.py`, `services/results/playbook_result.py`, `services/results/run_result.py`, and their tests.
    `skipped_steps`, the `step_path` of an issue, and the `path` of a run step are text joined with `/`.
    The keys of `resolved_settings`, `resolved_select`, and `settings` have the same format.
    Check: one test asserts the same text for one nested step in all six places.
11. Cancel a run. Done in #642.
    `POST /v1/runs/{run_uuid}/cancel` sets the playbook run to `CANCELLING` through the Prefect client, and Prefect or the worker then sets it to `CANCELLED`.
    The state message is "Stopped by the user.", and the run has no `failure`.
    The route answers 409 for a run that has finished.
12. Remove the answer 501 for an input that the run form cannot enter.
    File: `services/playbook_service.py` (`_check_input` and `_lacks_default`, which #533 added).
    Today the backend answers 501 on the detail, validation, and run requests for a playbook with a `coordinate` or `list` input without a default, or a `dict` entry that needs a value, inherited inputs included.
    This step follows step 3 of the [plan for the frontend](frontend.md).
    Check: a playbook with a `coordinate` input without a default returns its detail with status 200.
13. Return the inputs that each expression in a `with` value reads.
    Files: `services/results/playbook_result.py`, `services/playbook_service.py`, and their tests.
    `ValidatePlaybookConfigResult` and `GetPlaybookResult` gain `expression_inputs`, from `expression_inputs` of step 10 of the [plan for `playbook`](playbook.md).
    It is by step path and then by setting path, and it does not depend on the inputs of a draft.
    The frontend then reads it, and parses no expression.
    Check: a test gets the detail of `capacity-expansion-plus-dispatch` and expects `["solver_name"]` at `optimize_config.solver_name` of `expansion_overnight`.
14. Return the type and the dimension of each input that names labels, and the shape of each record reference.
    Files: `services/results/playbook_result.py`, `services/playbook_service.py`, and their tests.
    `GetPlaybookResult.inputs` returns each input with its type, its `dim`, and its `items`, which include the `range` input of step 12 of the [plan for `playbook`](playbook.md).
    No input has a `shape`; the frontend reads the shape from the type.
    The catalogue schema of a setting keeps the `x-record` marker with its `shape`, as step 12 of the [plan for `playbook`](playbook.md) writes it.
    Validation returns the issue of a range on a dimension that is not ordered, or whose labels are not numbers or dates, at its input or setting.
    This step follows step 12 of the [plan for `playbook`](playbook.md).
    Check: a test gets the detail of a playbook with `{type: range, items: {type: coordinate, dim: period}}` and expects that input in `inputs`.
    A second test validates a range on a dimension of names and expects one `inputs` issue at that input.
15. Return the skipped inputs of a draft.
    Files: `services/results/playbook_result.py`, `services/playbook_service.py`, and their tests.
    `ValidatePlaybookConfigResult` gains `skipped_inputs`, from `plan` of step 13 of the [plan for `playbook`](playbook.md).
    The backend returns it with every answer, issues or not, so that an issue on one field does not show a hidden field again.
    The playbook detail does not return the `if` of an input, because the frontend evaluates no expression.
    A run request stores the value of a skipped input as sent, and `playbook` drops it.
    Regenerate `docs/reference/backend/openapi.json` with `pixi run docs-openapi`.
    This step follows step 13 of the [plan for `playbook`](playbook.md).
    Check: a test validates `capacity-expansion` with `expansion_mode: myopic` and `period: 2030`, and expects no issue and `["period"]` in `skipped_inputs`.
16. Store the resolved settings of each step on a run.
    Files: `entities/run.py`, a new migration under `migrations/versions/`, `services/playbook_service.py` (`run_playbook`), `services/run_service.py`, `services/results/run_result.py`, and their tests.
    Since #677, the frontend validates a loaded run against today's playbook to show its settings, which can differ from what its blocks received.
    The backend already calls `apply_settings` and validation before it starts a run.
    When it creates the run, it stores the resolved settings of each step, by step path, in a new JSONB column of the `runs` table.
   The migration chains from the head on `main`, which is `a3f81c7d2e46` since #679.
   The resolved settings include the values that the instance fixes, so a run records the solver threads it ran under.
   Since #666, the validation of #677 shows today's thread limit for a past run instead.
    `GetRunResult` returns them as `resolved_settings`.
    This covers a step that never started, and needs no read from Prefect.
    The step adds a field and removes none, so it is not a breaking change.
    Check: a test creates a run of `capacity-expansion` with `period: 2030`, and expects `resolved_settings` on the run with the settings of `expansion_overnight`.
    A second test changes the playbook after the run, and expects the `resolved_settings` of the run unchanged.

## Risks

- Opening a revision in the backend process adds a read of the object store to a validation request.
  Step 4 reads only the dimensions that the playbook refers to, and keeps each by revision id and dimension.
- Steps 6 and 16 add a migration, and so do #753 and #756.
  Each chains from the head on `main` when it merges; two migrations from one parent give Alembic two heads.
- Steps 2, 6, and 10 change the shape of a response, so each is a breaking change with a `feat!` title.
  The frontend step that follows each one merges in the same release.
- A run in the `when` and `globals` format is deleted by a script that the PR of step 6 adds and documents.
- The results of a run may later be found from the output revision ids that the metadata of its Prefect runs holds, and not from `result` references.
  Step 9 keeps the `role` on the references, so that change would replace only the reader of the references.
- The backend depends on the names of the runner's flows and parameters.
  Step 6 keeps those names as constants in `prefect_states.py`, so a rename in the runner changes one module of the backend.

## Done when

- `uv run pytest` passes in `backend/`.
- `docs/reference/backend/openapi.json` is current.
- For `capacity-expansion-plus-dispatch`, validation returns `resolved_select`.
  The steps of a run return one row per block step by path.
- No row in the steps of a run has the status `UNKNOWN`.
- Every failed run and failed step has a `failure` with a code.
- Only `services/prefect_states.py` names a Prefect state.
