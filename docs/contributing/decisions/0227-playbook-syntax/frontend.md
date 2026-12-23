<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Plan: frontend

> [!NOTE]
> This plan was written by AI.

## Goal

A user can prepare, start, follow, cancel, and repeat a run of a playbook with any element of the syntax in [ADR 227](../0227-playbook-syntax-after-github-actions.md), from the Run tab alone.
The run form has a field for every input type, and marks every problem on its field while the user edits.
The flow view shows every block step, with the member it selects, its own status, and the reason when it fails.
The Inspect tab opens the output of a run and its intermediate results.

Out of scope: an editor for playbooks (manta-plan/manta#18), and settings that a boolean switches on (manta-plan/manta#550).

## Decision

The frontend shows what the backend returns, and has no evaluator and no copy of a block's rules.
It keeps one check of a draft, which is the last answer of the validation endpoint: issues, skipped steps, resolved settings, and resolved selections.
Since #677, it also validates a loaded run against today's playbook to get its resolved settings, until step 17 reads `resolved_settings` from the run.
Every part of the Run tab reads that check, so the run form, the flow view, and the settings panel cannot disagree.
A draft stores only the settings that the user changed, by step path.
A change to a block default or to a `with` value then reaches every draft that did not touch that setting.
The frontend sends every input, defaults included, so a run states the values it used after the defaults of the playbook change.
With an issue, the validation answer has no plan, so the frontend shows every step.

## State

The table below shows the state of each element in the frontend on 13 December 2026, at `7f1ae442` on `main`.

| Element | State | Where |
| --- | --- | --- |
| Types and API clients for the inputs and settings API | Merged | #564 |
| Run form fields for `string`, `number`, `boolean`, and `choice` inputs | Merged | #565 |
| Skipped top-level steps hidden, from `skipped_steps` | Merged | #564 |
| Step details on the run page | Merged | #592 |
| A log tab for each top-level step | Merged | #618 |
| `with` values read-only, with the inputs of an expression found by regular expressions | Merged | #635 |
| Stop a running run | Merged | #642 |
| Publish the results of a completed run, which Inspect and Analyse then list | Merged | #649 |
| The solver threads of the instance read-only, as a written-out `with` value | Merged | #666 |
| The start and end times of a run and its steps | Merged | #702 |
| A run that starts from the scenario picked in the New Run panel, and the scenario and number of a run on the Run pages | Merged | #722, #710, #748 |
| The run pickers of the Analyse tab read from `GET /v1/runs`, with the other `result` references of a run listed as runs of their own | Merged | #738 |
| `RangeSlider` in `features/analyse/components/range-slider.tsx` | Merged | #652 |
| Nested steps as `plan › expansion_myopic`, each with a log tab, and a nested playbook node with the status of its steps | Open PR | #716 |
| A reused step labelled "Reused", with a link to the run it reused | Open PR | #705 |
| The check while editing, and fields for the other input types and for record references | Steps 2 to 4 | manta-plan/manta#485, manta-plan/manta#532, manta-plan/manta#426 |
| The full flow view, failures, logs of nested steps, and selections | Steps 5 to 8 | manta-plan/manta#486, manta-plan/manta#534, manta-plan/manta#530 |
| The output of a run, "Run again", the display `name`, and the inputs of an expression from the backend | Steps 11 to 13 and 15 | manta-plan/manta#545 |
| `minimum` and `maximum` on the field of a `number` or `integer` input, with `boundProblem()` as a second check | Built | Branch `playbook/feat/time-segments-cap`, no PR yet; step 2 removes `boundProblem()` |
| Inputs hidden from `skipped_inputs` | Step 16 | No PR has it |
| No `default_settings` in the playbook detail type, the first settings of a draft, or `buildSettings` | Open PR | #685 |
| `resolvedSettings` of a loaded run from the validation endpoint, against today's playbook | Merged | #677 |
| `resolvedSettings` of a loaded run from the run itself | Step 17 | No PR has it |

## Steps

All paths are under `frontend/src/`.
The check of every step is `pnpm test`, `pnpm lint`, `pnpm fmt:check`, and `pnpm build` in `frontend/`, where `pnpm build` is the type check.
Each step also names what to see in the Run tab against a local stack.

1. Extend the types as each backend step merges.
   Files: `utils/playbookTypes.ts`, `features/runs/types.ts`, `features/playbook-config/__fixtures__/`.
   `InputSpec` gains `coordinate` with `dim`, `list` with `items`, `dict` with `properties`, and `range` with `items`, after step 14 of the [plan for the backend](backend.md).
   No input has a `shape`; the label picker reads the shape from the type.
   `StepDoc` gains `select` and `name`.
   `ValidatePlaybookConfigResponse` gains `resolved_select`.
   `RunStep` gains `path`, `select`, and `failure`, and a run gains `failure`; the output of a run is its `result_revision_uuid`, which #710 added and step 9 of the [plan for the backend](backend.md) corrects.
   A run status and a step status are a union of the known names and `string`, so that a status the frontend does not know still has a type.
   Check: `pnpm build` passes with a fixture of `capacity-expansion-plus-dispatch`.
2. Check a draft while the user edits, and show every problem where it is.
   Files: `features/runs/store/runs-store.ts` (`planDraft`), `features/runs/components/run-detail-view.tsx`, `features/runs/components/playbook-inputs-form.tsx`, `features/runs/components/playbook-config-form.tsx`, `features/playbook-config/inputs.ts` (`splitInputIssues`), `api/manta.ts` (`getResponseErrorMessage`), `features/runs/__tests__/runs-store.test.ts`.
   `planDraft` sends the inputs, the settings from `buildSettings`, the project, and its data record, 300 ms after the last change to an input or a setting.
   It aborts a request that a newer one replaces, and keeps the answer as one check object in place of `draftSkippedSteps`, `draftPlanIssues`, and `resolvedSettings`, which #677 also fills for a loaded run until step 17 replaces that.
   The check has four states that the Run tab shows: checking, checked, out of date, and failed with a retry button.
   Today a failed validation request is dropped without a word.
   A refused request shows as "Unprocessable Entity".
   `getResponseErrorMessage` is to read the `code`, `message`, and `issues` of step 2 of the [plan for the backend](backend.md).
   An issue goes to the field that its `input_path` or `setting_path` names, for a `dict` entry and for a setting of a nested step too.
   An issue with no field, such as a rule between two settings, shows at the top of the settings panel of its step.
   An issue on an input that a nested playbook passes up shows on that input in the run form.
   An issue with no step shows above the run form.
   `playbook/feat/time-segments-cap` adds `boundProblem()` in `features/playbook-config/inputs.ts`, which checks `minimum` and `maximum` in the run form, beside the validation endpoint.
   It is a stopgap against the one check of a draft, and this step deletes it; the `min`, `max`, and `step` attributes of the field stay as hints.
   The Start button is disabled while the check has an issue or is not checked.
   Start creates the run without another check, because `POST /v1/runs` runs the same check.
   If it refuses the run with `run.has_issues`, the page shows its issues as those of a check.
   The reason of a refused Start stays on the page until the next change.
   This step closes manta-plan/manta#485.
   Check: with a number setting set to text, its field shows the issue within a second.
   Start is disabled.
3. Add fields for `coordinate`, `list`, `dict`, and `range` inputs.
   Files: `features/runs/components/playbook-inputs-form.tsx`, `features/playbook-config/inputs.ts`, a new label picker component in `features/playbook-config/`, `features/playbook-config/__tests__/inputs.test.ts`.
   The label picker reads the labels of a dimension and their type through the datarecord session of the project, as the Analyse tab reads `dimensions.snapshot` today.
   It registers the revision with `registerView` of `features/project/lib/record-server/registrations.ts`, and reads `dimensions.<dim>` with SQL.
   A `dim` such as `period` can be a part of a compound dimension, which the record stores as a field of a `STRUCT` label, as `snapshot` holds `period` and `timestep`.
   The picker finds the compound dimension from the type of each dimension's labels, as `snapshotHasPeriods` in `features/analyse/lib/record-result-source.ts` reads the type of `snapshot` today.
   It then reads the part with `SELECT DISTINCT snapshot.period FROM dimensions.snapshot`, which keeps the type of the labels.
   A record where no dimension has the part offers no labels, and the field shows the `dims` issue of validation.
   The field depends on the dimension and the shape.
   For an input the type gives the shape: a `coordinate` is `one`, a `list` of coordinates is `list`, and a `range` is `range`.
   For `one` it is a dropdown that filters as the user types, for `list` a multiselect, and for `range` a slider over the ordered labels.
   A slider gives `{from, to}`, with both ends included, and can build on `RangeSlider` of #652.
   For a long dimension of names, the dropdown or the multiselect can open a table instead.
   A dimension with compound labels has one selector for each part of a label.
   Each selector sets a `select` or an input on that part.
   A `coordinate` input, a `list` input of coordinates, and a `range` input are label pickers for the `dim` of the input or of its `items`; each label in the value has the type of the labels.
   Any other `list` input has rows that a user adds and removes.
   A `dict` input is a group of the fields of its properties.
   This step closes manta-plan/manta#532.
   Check: the run form of `capacity-expansion` offers the periods of the project's record, read from the `period` part of `snapshot`, as whole numbers.
   The run starts with the chosen one.
   A `list` input of coordinates on `period` is a multiselect, and a `range` input on `timestep` is a slider.
4. Add fields for settings that name record contents, and remove the copy of a block's rule.
   Files: `utils/jsonSchema.ts` (`resolveSchema`, `collectGroups`), `features/runs/components/playbook-config-form.tsx` (`Field`), `features/playbook-config/validation.ts`, `features/playbook-config/exclusiveSettings.ts`.
   A setting with `x-record` of the kind `coordinate` is the label picker of step 3, for the `dim` and the `shape` of its marker.
   A setting of the kind `property` is a dropdown of the properties of its dimension.
   A name that an earlier step creates, through the kind `creates`, is an option of a later `property` field.
   `validation.ts` registers the keyword with Ajv, so that the local check accepts it.
   `exclusiveSettings.ts` has a copy of the rule that `time_partition` needs exactly one of two settings, and `checkableGroups`, which #635 added to leave out the settings that `with` sets.
   Delete the file, `checkableGroups` included, after step 4 of the [plan for `playbook-library`](playbook-library.md), which puts that rule in the JSON schema.
   This step closes the frontend part of manta-plan/manta#426.
   Check: the `aggregation.snapshot` setting of the expansion step offers `seg_730` after the `cluster` step names it.
   A `cluster` step with both `n_hours` and `segments` shows one issue.
   A setting with a marker of the shape `list` is a multiselect.
5. Show every block step in the flow view.
   Files: a new `features/runs/playbook-steps.ts`, `features/runs/components/run-flow-snapshot.tsx`, `features/runs/components/run-flow-node.tsx`, `features/runs/components/run-detail-view.tsx`, `features/runs/run-draft.ts`, `features/playbook-config/steps.ts`, `features/runs/__tests__/`.
   `playbook-steps.ts` lists every step of a playbook document with its path, nested playbooks included.
   It builds the nodes of the flow view from the check of a draft or from the steps of a run.
   The steps of a nested playbook sit in a frame with the id of its step.
   A step with a `SKIPPED` row, or in `skipped_steps` for a draft, is greyed out, not hidden.
   #716 already shows a nested step as `plan › expansion_myopic`, with a log tab of its own, and gives the node of a nested playbook the status of its steps.
   Each node of a started run has the status of its own row.
   The settings panel opens for a nested block step, and stores its settings under its step path.
   This step follows step 6 of the [plan for the backend](backend.md), and closes manta-plan/manta#486.
   Check: a playbook with a nested `capacity-expansion` shows three expansion nodes in a frame, two of them greyed out.
6. Show why a run or a step failed.
   Files: `features/runs/components/run-flow-node.tsx`, `features/runs/components/run-detail-view.tsx`, `features/runs/components/run-node-config-form.tsx`, a new `features/runs/failure-text.ts`.
   A failed node shows the `message` of its `failure`.
   The run page shows the failure of the run above the flow view.
   `failure-text.ts` has one sentence of advice per code.
   The advice for `block.timed_out` names the time limit of the instance: "Aggregate the time series further, or ask the administrator of the instance to raise the limit."
   The advice for `block.crashed` names the memory limit of the instance, which #666 added, because a container that runs out of memory crashes.
   A code without advice shows its message alone.
   The statuses `CANCELLED` and `NOT_RUN` each have a label and a colour of their own.
   A status that the frontend does not know shows its name in a neutral colour.
   A step with `cached: true` is `COMPLETED`, and shows "Reused" with a link to the run in `cached_from`, as #705 builds it.
   The issues of a failure show on their fields, as the issues of a draft do, and not in the log.
   They come from a block that names the setting at fault.
   Check: a run whose block raises "the model is infeasible" shows that text on the node of the step.
7. Show the log of one step.
   Files: `features/runs/components/run-logs.tsx`, `features/runs/api.ts`, `features/runs/types.ts`.
   #618 shows a tab for the log of each top-level step, read by its id.
   What remains is the log of a nested step, read by its path, and a link from a failed node to its log.
   This step follows step 8 of the [plan for the backend](backend.md), and closes manta-plan/manta#534.
   Check: the log of a failed `dispatch` node has the lines of that block run alone.
8. Show the member that a step selects.
   Files: `features/runs/components/run-flow-node.tsx`, `features/runs/components/run-node-config-form.tsx`.
   A node shows its selection, such as `period: 2050` or `period: [2030, 2040]`, from `resolved_select` for a draft and from the row of the step for a run.
   The settings panel has the same line, read-only, and names the input that sets the member.
   This step closes manta-plan/manta#530.
   Check: after a change of the `dispatch_period` input, the `expansion_overnight` and `dispatch` nodes of `capacity-expansion-plus-dispatch` show the new period.
9. Show the values that `with` sets. Done in #635.
   Files: a new `features/playbook-config/overrides.ts`, `features/runs/components/playbook-config-form.tsx`, `features/runs/components/run-node-config-form.tsx`, `features/playbook-config/buildSettings.ts`, `features/playbook-config/steps.ts`, `features/playbook-config/validation.ts`.
   Every value that `with` sets is read-only.
   A value set through an expression shows its resolved value and the input that sets it, and a written-out value shows as written.
   `buildSettings` sends no value that `with` sets.
   The flag for advanced users that unlocks written-out values is future work, and not part of this plan.
   Since #666, the backend puts the solver threads of the instance in the `with` of `doc`, so they show read-only as a written-out value.
   After step 9 of the [plan for `playbook`](playbook.md), they are values that the instance fixes, which the flag does not unlock.
   #635 closes manta-plan/manta#487, and closes manta-plan/manta#382 apart from the advanced override that #382 mentions.
   Check: the `optimize_config.solver_name` field of an expansion step is read-only and names `solver_name`.
10. Follow the removal of period settings and of default settings.
    Files: `features/playbook-config/steps.ts` (`getInitialSettings`), `features/playbook-config/buildSettings.ts`, `features/runs/components/run-node-config-form.tsx`, `features/runs/draft-storage.ts`, `utils/playbookTypes.ts`.
    #588 removed the "Use defaults" button.
    #685 drops `default_settings` from `getInitialSettings`, `buildSettings.ts`, `run-node-config-form.tsx`, and the `PlaybookDetail` type.
    A draft then starts from the defaults of each block and the `with` of each step.
    A stored draft drops a setting that its block no longer describes, such as `period`, when it loads.
    Check: a draft saved with `period: 2050` on the expansion step loads without an issue.
11. Open the output of a run and its intermediate results.
    Files: `features/runs/components/run-detail-view.tsx`, `features/analyse/lib/result-source.ts`, `features/analyse/lib/run-source.ts`, `features/analyse/lib/inspect-filters.ts`, and the workspace component that uses it.
    #649 publishes the results of a completed run as `result` references, which the Inspect and Analyse tabs list with equal weight.
    Since #738, `runsOf` in `run-source.ts` lists the other `result` references of a run in `unwritten`, each as a run of its own; this step nests them under the output instead.
    The run page shows the reference with the role `output`, and opens it in the Inspect and Analyse tabs.
    The Inspect page lists the references with the role `intermediate` under the output of the run, nested and with less weight.
    A user can then open an intermediate result, such as the capacities before a dispatch.
    The Inspect tab offers only the periods that the run solved: the periods that its steps select, and every period of the record for a result step without a `select` on `period`.
    A period is a whole number in a selection and text in the Inspect filters today, so the filter compares them as the type of the dimension.
    A run published before step 9 of the [plan for the backend](backend.md) keeps references without a `role`, and the Inspect tab lists them without an output.
    A myopic step gives one result, because since #660 `myopic_capacity_expansion` writes one revision with every period.
    This step follows step 9 of the [plan for the backend](backend.md), and closes manta-plan/manta#545.
    Check: after a run with `period: 2030`, the Inspect tab offers 2030 alone.
    After a myopic run on a record with 2030 and 2040, the Inspect tab offers both.
    A run of three steps lists two intermediate results under its output.
12. Repeat a run.
    Files: `features/runs/components/run-detail-view.tsx`, `features/runs/store/runs-store.ts`.
    #642 added the Stop button, which cancels a running run.
    A finished run has a "Run again" button, which makes a draft from the stored inputs and settings of the run.
    The draft of a failed run shows the issues of its failure on their fields until the first check of the draft.
    Check: "Run again" on a run with `period: 2030` opens a draft with that period and the changed settings.
13. Show the display `name` of a step.
    Files: `features/runs/components/run-flow-node.tsx`, `utils/playbookTypes.ts`.
    Check: a step with `name` shows it on its node; its issues still name its `id`.
14. Follow the compound `snapshot` of every record.
    Files: `features/analyse/lib/record-result-source.ts`, `features/analyse/lib/result-queries.ts`, and their tests.
    The Analyse code now reads a `snapshot` of the type `STRUCT` as "this record has investment periods".
    It is to test whether the labels of `snapshot` have a `period` part, so that a record with a compound `snapshot` and no period still shows.
    This step follows energy-models/datarecord#205.
    Check: a record that was built from a network without investment periods shows its time series in the Analyse tab.
15. Read the inputs of an expression from the backend.
    Files: `features/playbook-config/overrides.ts`, `utils/playbookTypes.ts`, `features/runs/components/run-node-config-form.tsx`, `features/playbook-config/__tests__/overrides.test.ts`.
    `describeOverride` in `overrides.ts` finds the inputs that a `with` value reads with regular expressions, through `inputsOf`.
    It is to read them from `expression_inputs` of step 13 of the [plan for the backend](backend.md), so that the frontend parses no expression.
    `inputsOf` and its patterns are deleted.
    `isSetByExpression` reads the same field.
    Check: the `optimize_config.solver_name` field of an expansion step names `solver_name`, and `overrides.ts` has no regular expression for `${{ }}`.
16. Hide the inputs that a draft skips.
    Files: `utils/playbookTypes.ts`, `features/runs/store/runs-store.ts`, `features/runs/components/playbook-inputs-form.tsx`, and their tests.
    The store keeps `skipped_inputs` from each answer of the validation endpoint, as it keeps `skipped_steps`.
    The run form hides each skipped input, and shows every input until the first answer arrives.
    The draft keeps the value of a hidden input and sends it, so the value comes back when the user switches back.
    This step follows step 15 of the [plan for the backend](backend.md).
    Check: in `capacity-expansion`, choosing `myopic` hides `period`, and choosing `overnight` again shows the value the user set before.
17. Read the resolved settings of a loaded run from the run.
    Files: `features/runs/store/runs-store.ts`, `features/runs/types.ts`, `features/runs/__tests__/runs-store.test.ts`.
    #677 validates a loaded run against today's playbook to fill `resolvedSettings`, so a change to the playbook changes the settings that a past run shows.
    Since #666, it also shows today's thread limit of the instance for a past run.
    A loaded run is to read `resolved_settings` from the run, which step 16 of the [plan for the backend](backend.md) stores, in place of that validation call.
    This step follows step 16 of the [plan for the backend](backend.md).
    Check: a run started before a change to the playbook shows the settings it ran with.

## Risks

- The types in `utils/playbookTypes.ts` are written by hand, so they can drift from the API.
  Step 1 changes them with each backend step.
  `pnpm build` in CI catches a field that a component reads but the type lacks.
  It does not catch a field that the backend renamed, so each step is also checked against a local stack.
- Step 5 replaces `getPlaybookSteps`, `getActiveSteps`, and `toSkippedStepIds`, which the store and three components use.
  Step 5 removes them in one PR, with the tests of `run-draft.test.ts` moved to the new module.
- After step 9, a stored draft can hold a value that `with` sets, from before the lock.
  `buildSettings` leaves that value out, so the run receives the value that `with` sets; the draft is not converted.
- The check of a draft needs a request for every pause in typing.
  Step 2 aborts stale requests.
  The backend keeps the record contents by revision, so a check does not read the store again.

## Done when

- `pnpm test`, `pnpm lint`, and `pnpm build` pass in `frontend/`.
- Each shipped playbook of the [plan for `playbook-library`](playbook-library.md) can be prepared, started, and followed in the Run tab, with no field that needs hand-written JSON.
- Every issue of the validation endpoint shows on a field, on a step, or above the run form, and none shows as an HTTP status text.
- The Run tab shows a node for every block run of a run.
- A failed node shows its reason and links to its log.
