<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Plan: the playbook syntax of ADR 227

> [!NOTE]
> This plan was written by AI.

## Goal

Build what [ADR 227](../0227-playbook-syntax-after-github-actions.md) decides, in every part of Manta.
A user then starts `capacity-expansion` with a period from the project's data record, sees every problem on its field while they edit, and sees why a failed step failed.
Each element of the ADR links to the PR that builds it, or to the issue that tracks it.

Out of scope: block internals such as rolling horizon windows (manta-plan/manta#362), and the Kubernetes executor (manta-plan/manta#77, manta-plan/manta#190).

[`sources.md`](sources.md) contains the survey this plan rests on, collected on 2026-12-04 against `origin/main` at `3901bfdb`, and refreshed on 2026-12-06, on 2026-12-09 against `origin/main` at `54d61402`, on 2026-12-10 against `origin/main` at `d5d623de` for #516, #523, #533, #547, #585, #586, #660, #665, #677, and the stack of #685, #686, and #694, and on 2026-12-13 against `origin/main` at `7f1ae442` for the PRs merged since, the open #705, #716, #753, and #756, and the branch `playbook/feat/time-segments-cap`.
It lists every PR and issue, the before state, the after state, and the gaps.

## Decision outline

The table below shows each element that the ADR decides, the decision as it stands, and where it is built or tracked.
"Decided" means the author or a merged PR settled it, and "proposed in this ADR" means that the ADR introduces it and no PR has it yet.
A decision with a date and no thread is one the author made, and the ADR is its record.

| Element | Decision | Status | Built or tracked in |
| --- | --- | --- | --- |
| Overall format | Steps, `id`, `if`, `with` and `${{ }}` expressions, after GitHub Actions | Decided, merged | #381, closes #227 |
| Typed `inputs` | `string`, `number`, `integer`, `boolean`, `choice`; then `coordinate`, `list`, `dict`, and `range` | Decided, merged; `coordinate`, `list`, and `dict` on 2026-12-10; `range` decided 2026-12-10, no PR yet; `integer` decided 2026-12-13, built on `playbook/feat/time-segments-cap`, no PR yet | #381, #533 (#528) |
| Bounds on `number` and `integer` inputs | `minimum` and `maximum`, both inclusive, on `NumberItem`, which `IntegerItem` subclasses, so that a `list` of numbers or integers takes them too; `playbook` checks every value through a strict pydantic type built from the input; a `number` refuses NaN and infinity; the shipped expansion playbooks declare `time_segments` as `type: integer, minimum: 1, maximum: 1000`; the bounds check of the run form on that branch is a stopgap that frontend step 2 removes | Decided 2026-12-09 and 2026-12-13, built on `playbook/feat/time-segments-cap` (`819b2ee7`), no PR yet | No PR yet |
| Conditional inputs | An input may have an `if` that reads other inputs; validation returns `skipped_inputs`; `playbook` ignores the value of a skipped input | Proposed in this ADR | No PR yet |
| Nested playbooks | `playbook` step, `with` sets child inputs, `inputs: inherit` promotes unset ones | Decided, merged | #381, #232 |
| Conditions | `if` reads inputs only, so the plan is fixed before any step runs | Decided, merged; data-reading conditions open | #381; `open-questions.md` |
| Step wiring | `${steps.<id>.output}` removed; each step receives the previous step's revision | Decided, merged | #381 |
| Text with expressions, `format()`, `&&`/`\|\|`/`!` | As GitHub Actions, except that `&&`, `\|\|`, and `!` return a boolean, not an operand | Decided, merged 2026-12-10 | #516 (#477) |
| `case()` | The one route for conditional values | Decided in the #516 thread, merged 2026-12-10 | #516 |
| `select` | Cuts the data: one label removes the dimension, a list or a range of labels narrows it, and `playbook` writes results back at the selected labels | Decided 2026-12-04; `select` as a label and the cut merged 2026-12-10; lists and ranges proposed in this ADR | #523 (#522) |
| Types of dimension labels | A member has the type of its dimension's labels; the type comes from the manifest of the data record; the frontend reads labels through the datarecord session, into one label picker for inputs and settings, chosen by the dimension and the shape; a playbook names a part of a compound dimension (`timestep`, `period`), and the PyPSA tool of `datarecord` is to build `snapshot` as compound in every record | Decided 2026-12-04 and 2026-12-06 | #529, #530, #531, #532, #426, #269 |
| Shapes of labels | An input names one label with `coordinate`, a list with a `list` of coordinate `items`, and a `{from, to}` range with a `range` input of coordinate `items`; a `RecordDimCoord` setting carries `shape` in its `x-record` marker, read from the Python type; a `select` takes any of the three; a range needs an ordered dimension of numbers or dates | One label and a list merged in #533; the `range` input and no input `shape` decided 2026-12-10 | #533; no PR yet for `range` |
| Blocks and dimensions | A block declares `requires`, `adds`, `removes`, and the dimensions it must not receive (`excludes`); period settings leave the blocks | Decided 2026-12-04, merged 2026-12-10 | #523 |
| `selectable` on `BlockDims` | A block that writes dimensions or properties cannot run under a `select` | Decided in the #523 review, merged 2026-12-10 | #523 |
| Capacities between steps | The shipped expansion blocks ignore every optimised capacity of earlier revisions; the shipped dispatch blocks fix them and refuse undecided assets. Each block declares its rule; a block may follow other logic; a run cannot change it | Decided in the #523 review, merged 2026-12-10 | #523 |
| `CAPACITIES` flag | Each block of `playbook-library` that solves a PyPSA network declares `Capacities.EXPAND` or `Capacities.FIXED`; no default, and a solving block without it fails; not in the engine or the catalogue | Decided in the #523 review, merged 2026-12-10 | #523 |
| `time_partition` under `select` | Cannot run under any `select`, because it writes `snapshot.<name>` on the axis that every member shares; `selectable=False` marks it | Decided in the #523 review, merged 2026-12-10 | #523 |
| A select-time rule per dimension | Rejected: "built" differs per block, and the PyPSA tool of `datarecord` already drops inactive assets | Rejected in the #523 review | #523 |
| Putting a selected dimension back on write | `Selection.lift` of `datarecord`, which rebuilds a part of a compound label; the PyPSA tool still refuses a full export over a selection | Decided 2026-12-07; results written today, full export waits on `datarecord` | `datarecord` issue not yet raised |
| The member a block was cut to | The block reads `labels` on the `Selection` it receives, which `datarecord` has today; until then `playbook-library` reads past the cut | Decided 2026-12-07; #523 merged with blocks that still read past the cut | No PR yet |
| Dimensions and parts of a store in validation | The backend reads them from the manifest of the data record, and `playbook` checks the dimensions of each step against them | Decided 2026-12-07, no PR has it | #269 |
| Default config files | Removed; values become block defaults or required inputs | Decided, merged 2026-12-10; the last readers of `default_settings` in an open PR | #547 (#464), #685 |
| Record references in settings | `x-record` on block settings | Decided, merged 2026-12-04; frontend and backend use not started | #312 (#311), #426 |
| Run inputs and settings | A run gives `inputs` and `settings` as two mappings; it cannot replace a value that `with` sets; a flag for advanced users, not built, will unlock written-out values; the backend stores both as sent, and the resolved settings of each step | Two mappings merged 2026-12-04; the lock on written-out values decided 2026-12-08, and #556 still lets a run replace them; the resolved settings of each step on the run decided 2026-12-10 | #551 (#478), #556 (#479), #564 (#482), #565 (#484), #573 (#383) |
| Evaluation | Only `playbook` evaluates an expression; validation returns `skipped_steps`, `resolved_settings`, and the inputs that each expression in a `with` value reads | Decided, merged 2026-12-04; the inputs of an expression decided 2026-12-09, and #635 reads them with regexes in the frontend | #561 (#481), #635, #677 |
| Step display `name` | An optional `name` beside the `id` | Decided 2026-12-06, proposed in this ADR | #551 thread |
| Step path format in the API | Text joined with `/` in every place; an `id` cannot contain `/`, `[`, `]`, or `=`; the `run-block` flow keeps `step_name` as its one parameter for the path | Decided 2026-12-06; #716 writes a path as a list and adds a `step_path` list parameter, and the plan steers it to text | #556, #561 threads, #480, #716 |
| Checks while a user prepares a run | One check of a draft with the issues of every layer, each with a code; rules in JSON schema; a check against the data record; `check-settings` at the start of a run | Proposed in this ADR | #485, #269, #489 |
| Errors and failed runs | One shape for an issue and a refused request; a `failure` with a code on a run and a step, with issues on the fields at fault where it has a place in the settings; a status and a log per step, and a `SKIPPED` row for a step whose `if` is false, nested steps included; cancel and "Run again" | Proposed in this ADR; the log of a top-level step merged; cancel merged as Stop, with no `failure`; `SKIPPED` rows for top-level steps on `main`, for nested steps in #716 | #572 (#537), #618 (#534), #642 (#189), #716 |
| Output of a run | The revision of its last planned step, when that step completed; the revisions of earlier steps are intermediate results, nested under it in the Inspect tab; each is a `result` reference in `store.json` with a `role` | Decided 2026-12-06 and 2026-12-09; references merged in #649, the `role` proposed in this ADR; #710 reports the last published reference as `result_revision_uuid`, which is an intermediate result for a run whose last step failed | #649, ADR 637, #370, #545, #710, #738 |
| Caching of block outputs | A block run with the same block, settings with their defaults, input revision with its selection, and image as an earlier one reuses its output; the step is `COMPLETED` with `cached: true` and `cached_from`, a flag and not a status | Decided 2026-12-13, open PR | #705 (#124) |
| Values an instance fixes | An instance fixes some settings of every run, such as the solver threads under `MANTA_BLOCK_CPU_LIMIT`; `playbook` applies them as their own layer before the settings of a run; a run that sets one gets an issue, and the flag for advanced users does not unlock it; a `with` that sets one is an issue at startup | Decided 2026-12-13; #666 merged with the threads applied after the settings of a run, which replaces the value of a run without an issue | #666 |

## Plans for each part

Each part of the repository has a plan of its own, with its state, its numbered steps, the files of each step, and a check for each step.

| Part | Plan | Ends when |
| --- | --- | --- |
| `playbook` | [`playbook.md`](playbook.md) | Every key of the ADR parses, is checked, and runs with `LocalBlockRunner`. |
| `playbook-library` | [`playbook-library.md`](playbook-library.md) | A shipped playbook uses `select` and a `coordinate` input, and every rule of a block is in its JSON schema. |
| Runner | [`runner.md`](runner.md) | Each block run has its step path, a run checks its settings first, and a failed block states its reason. |
| Backend | [`backend.md`](backend.md) | The API checks a draft against the record, and returns selections and the steps, failures, logs, and output of a run by path. |
| Frontend | [`frontend.md`](frontend.md) | The Run tab prepares, starts, follows, cancels, and repeats a run with any element. |

## Order across the parts

The steps of the five plans fall into two stages.
A stage ends with an app that still works, so each stage can be released on its own.
A stage may add syntax to `playbook` that the backend and the frontend do not support yet, as long as no shipped playbook needs that support to run.

1. The syntax of #516, #523, and #533, merged on 2026-12-10.
   `playbook` step 3 is still open, because #533 merged without typed members.
   `playbook` steps 1 to 4, `playbook-library` steps 1 and 2, runner step 1, backend step 1, and frontend step 10.
   After this stage, `main` has `case()`, the cut of `select`, the three new input types, and no reader of `default_settings`.
   The run form cannot enter a `coordinate`, `list`, or `dict` input yet.
   The shipped `capacity-expansion` and `capacity-expansion-plus-dispatch` give their `coordinate` inputs a default, so they run.
   Until the first steps of stage 2, the backend answers 501 on the detail, validation, and run requests for a playbook with a `coordinate` or `list` input without a default, or a `dict` entry that needs a value, inherited inputs included.
2. Early checks, errors, and the web app for that syntax.
   `playbook` steps 5 to 13, `playbook-library` steps 4 to 8, runner steps 2 to 4, backend steps 2 to 10 and 12 to 16, and frontend steps 1 to 8 and 11 to 17.
   It starts with frontend steps 1 and 3 and then backend step 12, so that a playbook author can ship a `coordinate`, `list`, or `dict` input without a default before the rest of the stage merges.
   Backend step 2 comes next, because every later backend step raises the error classes that it adds.
   The part of backend step 9 that corrects `result_revision_uuid` can merge before any of them, because #738 already shows that value as the result of a run.
   A `select` on `timestep` in a record without investment periods waits for the change to the PyPSA tool of `datarecord`, which builds `snapshot` as compound in every record.
   After this stage, a user starts `capacity-expansion` with a period from the project's record, and sees every problem on its field while they edit.
   A playbook can name a list or a range of labels wherever it names one label.
   The run form hides an input whose `if` is false.
   A failed run shows which step failed, why, and its log.
   A user can cancel a run, repeat it, and open its output and intermediate results in the Inspect tab.

The meta issues manta-plan/manta#488, manta-plan/manta#489, and manta-plan/manta#490 close with the last PR of stage 2.

## What every stage also delivers

No single plan has these, so the last PR of each stage has them.

- The pages that describe the design: `docs/explanation/blocks-and-playbooks.md`, `orchestration.md`, `run-lifecycle.md`, `deployment.md`, `planned-changes.md`, and `open-questions.md`.
  These are the paths on `main`; #621, open, moves explanation pages.
- The pages for a user of the web app, under `docs/user-guide/`, for each new field, status, and message.
- One end-to-end test in CI that runs a shipped playbook of the stage through the backend, the runner, and a block container on the smallest test network.
  Until it exists, the check of a stage is the manual run of `docs/howto/run-a-playbook-through-the-rest-api.md`.
  Since #751, that run needs the Prefect login in `PREFECT_API_AUTH_STRING`.
- The deployment: each new flow, such as `check-settings`, in `runner/src/runner/deploy.py`.
  Each new environment variable goes in the compose files under `docker/` and in the workflow that deploys an instance.
- The removal of what a stage replaces: runs in an older shape, and issues that the stage closes.

`initial_data` is deprecated in stage 2, by step 6 of the [plan for `playbook`](playbook.md), because every check reads the starting dimensions from the data record.
A caller that runs a playbook has a revision, `LocalBlockRunner` included, so it passes the record to the check.
The last PR of stage 2 removes `initial_data` from the syntax.

The last PR to merge rewrites the Design section of the ADR as built and deletes this folder, as the ADR index states.

## Risks

- The PRs move while the ADR is in review.
  The refresh of 2026-12-06 found #551 to #573 and #312 merged since the survey.
  The refresh of 2026-12-09 found #572, #592, #618, #619, #635, #642, #645, and #649 merged.
  The refresh of 2026-12-10 found #516, #523, #533, #547, and #677 merged, and #685, #686, and #694 open.
  The refresh of 2026-12-13 found #652, #666, #679, #695, #702, #704, #710, #722, #738, #748, and #751 merged, and #705, #716, #753, and #756 open; #614, #685, #686, and #694 are still open.
  It covers every PR merged up to `7f1ae442` that touches ADR 227.
  The decision outline and the state tables of the part plans follow that refresh.
  Before the ADR is accepted, refresh PR states again with `gh pr list --repo manta-plan/manta --state all --search "playbook"` and update `sources.md` and the state columns of the ADR.
- The ADR decided the cut of `select`, `excludes`, and `selectable` before #523 merged.
  On 2026-12-10, `main` at `d5d623de` has `excludes` and `selectable` on `BlockDims`, `run_block` with a selection, and `CAPACITIES` on each solving block.
  It does not have typed members, which the plans had placed in #533, and #533 merged without `cluster-expand-dispatch-period`, which the plans no longer need.
  The rest of the ADR's Design has not been compared with the merged diff of #523 (`f73215e4`).
  Read that diff against the `playbook` and `playbook-library` parts of the Design before the ADR is accepted, and correct them where they differ.
- The example playbook in the ADR's Decision section has not been run.
  `main` has had `case()`, the cut, and the `coordinate` input together since 2026-12-10, but it refuses the `integer` type and `minimum` and `maximum` until `playbook/feat/time-segments-cap` merges.
  Run `find_playbook_issues` on the example once that branch merges.
- The statuses of a step may grow beyond those of a line of steps.
  The frontend shows a status that it does not know by its name, so a new status needs no change to the frontend before it has a label.
  #705 marks a reused step with `cached` on a `COMPLETED` row, so caching adds no status.
- #716, #753, and #756 each add an Alembic migration.
  #753 (`960579a07b47`) and #756 (`a8c2e5f1b374`) chain from `a3f81c7d2e46` of #679, the head on `main`, and #716 (`a3f9d2c6b104`) from `e5a1c8d3f7b2`, which `a3f81c7d2e46` follows.
  Two migrations from one parent give Alembic two heads, and `alembic upgrade head` then fails.
  Each PR chains its migration from the head on `main` when it rebases, and the migrations of backend steps 6 and 16 do the same.
- Since #710, `result_revision_uuid` of a run is the revision of its last published `result` reference, and #738 shows it as the result of the run.
  For a run whose last step failed, that is an intermediate result.
  Step 9 of the [plan for the backend](backend.md) fixes this ahead of the rest of stage 2.
- The cache of #705 fills the defaults of the settings of a block from its JSON schema, which makes it a second resolver of settings beside `apply_settings`.
  Where the two differ, a step reuses an output computed with other settings.
  The index of the cache is a set of artifacts in Prefect, so the cache depends on Prefect as well, beside the steps, failures, and logs that the backend reads there for the MVP.
- Stage 2 is large, and its backend and frontend steps change response shapes.
  The [plan for the backend](backend.md) marks each breaking step, and the frontend step that follows it merges in the same release.

## Done when

- Both stages are merged, and each part plan meets its own "Done when".
- Every PR and issue in the decision outline is linked from the ADR or from this plan.
- The meta issues manta-plan/manta#488, manta-plan/manta#489, and manta-plan/manta#490 are closed.
- The Design section of the ADR describes the design as built, and this folder is deleted.
