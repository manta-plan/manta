<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Plan: `playbook`

> [!NOTE]
> This plan was written by AI.

## Goal

`playbook` parses, checks, plans, and runs every element of the syntax in [ADR 227](../0227-playbook-syntax-after-github-actions.md).
A playbook with any key of the ADR then runs with `LocalBlockRunner`.
`find_playbook_issues` reports every problem that can be known before the first block starts, each with a code, a path, and a message that says what to write instead.

Out of scope: the `run-block` and `check-settings` flows, which the [plan for the runner](runner.md) covers.

## Decision

`playbook` stays the only package that reads the syntax, and it imports nothing from Prefect.
`syntax.py` has the document, `planner.py` the plan, `validation.py` the issues, `execution.py` the run, and `blocks/run.py` what a block receives.
`blocks/run.py` has one way to narrow a revision, which is the cut that `select` makes.
The `BlockRunner` protocol is the only thing an executor implements.
It takes the address of a block run, and raises one of four errors of `playbook` for a block that did not finish.
We do not add a second evaluator.

## State

The table below shows the state of each element in `playbook` on 13 December 2026, at `7f1ae442` on `main`.

| Element | State | Where |
| --- | --- | --- |
| Typed `inputs`, `id`, `if`, `with`, expressions, nested playbooks, `inputs: inherit` | Merged | #381 |
| `inputs` and `settings` apart, a run replaces a written-out `with` value | Merged | #556 |
| The solver threads that an instance fixes, merged by the backend after the settings of a run, not by `playbook` | Merged in the backend | #666; step 9 moves them into `playbook` |
| `plan` returns the skipped steps and the resolved settings | Merged | #561 |
| Record references in block settings (`x-record`, `RecordContents`) | Merged | #312 |
| `record_contents` in `blocks/record_refs.py`, and `known_catalogue` and `known_playbooks` for the block libraries that a caller names | Open PR | #694 |
| Text with expressions, `format()`, and `&&`, `\|\|`, and `!` that return a boolean | Merged | #516 |
| `select` as a label, with its `dims` issues | Merged | #523 |
| `coordinate`, `list`, and `dict` inputs, with a list of labels as a `list` of coordinate `items` | Merged | #533 |
| `case()`, the cut, `excludes`, `selectable` | Merged | #516, #523 |
| Typed members, and the check of a `coordinate` input against its `select` | Step 3 | No PR has them; `inputs.py` and the planner give every member as text |
| Issues from every layer, with codes, and checks against the record | Steps 5 and 6 | No PR has them |
| The address of a block run, its four errors, and the display `name` | Steps 7 and 8 | No PR has them |
| The inputs that each expression in a `with` value reads | Step 10 | #635 finds them with regular expressions in the frontend |
| A `range` input, a list or a range of labels in a setting and a `select` | Step 12 | No PR has them |
| The `integer` input type; `minimum` and `maximum` on `NumberItem`, which `IntegerItem` subclasses, so that a `list` of numbers or integers takes them; every value checked through a pydantic type; a `number` that refuses NaN and infinity | Built | Branch `playbook/feat/time-segments-cap` (`819b2ee7`), no PR yet |
| An `if` on an input | Step 13 | No PR has it |

## Steps

All paths are under `playbook/src/playbook/`.
The check of every step is `uv run pytest` in `playbook/`, with `uv run ruff check src` and `uv run ruff format --check src`.
A step that changes `playbooks/syntax.py` also runs `uv run python -m playbook.playbooks.schema` in `playbook/` and commits the regenerated `playbook.schema.json`.
It also runs `pixi run docs-playbook-schema` in the repository root to check the reference page, which Git ignores, so the page is not committed.
A step that changes what a user writes updates `docs/reference/playbook/syntax.md` in the same PR.

1. Add `case()` to #516. Done in #516.
   Files: `playbooks/expressions.py`, `playbooks/tests/test_expressions.py`, `playbooks/tests/test_planner.py`.
   `case` takes an odd number of arguments, at least three, as pairs of a condition and a value and then a default.
   Each condition must be a boolean.
   `case` evaluates only up to the first true condition.
   Check: a test for `case(inputs.years > 5, 'big', inputs.years > 2, 'mid', 'small')` with `years: 3` expects `'mid'`.
2. Add the cut to #523. Done in #523.
   Files: `blocks/core.py`, `blocks/registry.py`, `blocks/run.py`, `playbooks/validation.py`, `playbooks/execution.py`, and a new `blocks/tests/test_run.py`.
   `BlockDims` gains `excludes` and `selectable`.
   `run_block(block, revision, selection)` gives the block a revision without each selected dimension, and writes each attribute value that the block commits back at the selected member.
   It refuses a block that is not `selectable`, and a dimension in `excludes` that still has labels.
   It commits the whole record when the block keeps every member of each selected dimension, and otherwise refuses a commit that wrote a dimension or a property, or an attribute that the record does not declare or declares with breakpoints.
   `LocalBlockRunner` in `playbooks/execution.py` calls `run_block_on`, which opens the `RevisionRef` and calls `run_block` with its selection.
   Step 1 of the [plan for the runner](runner.md) makes the same change in the `run-block` flow, in the same PR.
   `find_playbook_issues` and `raise_for_playbook_issues` take the selection of the starting revision.
   The `dims` check removes each selected dimension for the step and adds it back after the step.
   `_records_by_path` in `playbooks/validation.py` calls `RecordContents.without_dim` for each dimension that a step selects, as it now does only for the dimensions that a block removes.
   With a `record`, a setting marked `RecordDimCoord` or `RecordProperty` on a selected dimension is then a `config` issue, because the record that the step receives has no such dimension.
   Its message is the one of a value that the record does not have; it does not name the `select`.
   A step that selects a different member from an enclosing `select`, or from the starting revision, is a `dims` issue.
   `CATALOGUE_VERSION` in `blocks/registry.py` stays at 2, although every block entry gains two keys, because no code reads the version.
   Check: a test runs a block under `select` on a store with two members, and expects the other member unchanged.
   A second test gives a block a `RecordDimCoord("period")` setting under `select: {period: 2030}`, and expects one `config` issue at that setting.
3. Keep the type of a member, which #533 merged without.
   Files: `playbooks/syntax.py`, `playbooks/inputs.py`, `playbooks/planner.py`, `playbooks/validation.py`, and their tests.
   Today two places turn a member into text: `_resolve_item` in `playbooks/inputs.py` gives `str(value)` for a coordinate item, and `_selection` in `playbooks/planner.py` does the same for a `select`.
   `_typed_labels` in `blocks/run.py` converts the text back when the block runs.
   This step keeps the whole number or the text that the document or the input gave, in both places.
   A `coordinate` input whose value a `select` reads must name the dimension of that `select` in `dim`, or `find_playbook_issues` returns a `dims` issue.
   Check: `resolve_inputs` on `capacity-expansion` with `period: 2030` gives the whole number 2030, `find_playbook_issues` returns no issue, and `plan` gives the member as the whole number 2030.
4. Merge #516, #523, and #533 in that order, each after the review of its own PR. Merged on 2026-12-10, without step 3.
   Check: `main` has `case()`, the cut, and the three input types.
   Once `playbook/feat/time-segments-cap` merges, the example playbook in the ADR's Decision section has no issue from `find_playbook_issues`; until then, `main` refuses its `integer` type and its `minimum` and `maximum`.
5. Return the issues of every layer, each with a code.
   Files: `playbooks/issues.py`, `playbooks/validation.py`, `playbooks/planner.py`, `playbooks/settings.py`, `playbooks/expressions.py`, `playbooks/inputs.py`, and their tests.
   `find_playbook_issues` now stops at the first input issue, so one wrong input hides every settings and `dims` issue.
   It is to plan with the default of each faulty input, or with the steps that need no such input.
   It then checks the settings and dimensions of those steps too.
   `PlaybookIssue` gains a `code`, such as `settings.unknown_key` or `dims.member_missing`, which stays the same when the message text changes.
   `apply_settings` gives the issue for an unknown step path its `step_path`, where it now puts the path in `setting_path`.
   A message states what is wrong, where, and what to write instead, and contains no Python `repr`, no pydantic dump, and no parser fragment.
   A new `playbooks/tests/test_messages.py` has one case per code, and fails for a message with a quote-wrapped `repr`, a URL, or a type name such as `NoneType`.
   The structure checks run on the planned steps, so that an `if` cannot hide a broken sequence.
   Check: a test with one wrong input and one wrong setting on a step that runs for any input expects both issues.
6. Check a playbook against the data record.
   Files: `blocks/record_refs.py`, `playbooks/validation.py`, and their tests.
   `find_playbook_issues` already takes a `RecordContents` as `record`, with the labels of each dimension as text.
   `RecordContents` gains the dimensions that the record populates, the type of the labels of each, whether each is ordered, and whether its labels are compound.
   With `record`, the `dims` check starts from the dimensions of the record, and ignores `initial_data`.
   Loading a playbook that sets `initial_data` raises a `DeprecationWarning` that says to remove the key.
   The shipped playbooks drop `initial_data` in the same PR.
   `find_playbook_issues` returns a `dims` issue for a member or a coordinate value that the record does not have.
   It returns an `inputs` issue for a value of the wrong type or a comparison between two types.
   With no `record`, it checks only that a member is text or a whole number.
   The type of the labels comes from the schema in the manifest of the record.
   A `select` or a `coordinate` input names a part of a compound dimension, such as `timestep` or `period`.
   One that names the compound dimension itself, such as `snapshot`, is a `dims` issue that names the parts to use.
   Check: tests for `select: {period: '2030'}` on whole-number labels expect one `inputs` issue, for `2031` one `dims` issue, and for `capacity-expansion` on a record without periods one `dims` issue.
7. Give each block run an address, and each failure a type.
   Files: `playbooks/execution.py`, `playbooks/validation.py`, `playbooks/__init__.py`, `playbooks/tests/test_block_runner.py`.
   `StepAddress(path)` has the ids of a step and of the steps around it, and its text is `plan/expansion_myopic`.
   `BlockRunner.run_block` takes it in place of `step_path`.
   `execution.py` defines `BlockFailedError`, `BlockCrashedError` with an exit code, `BlockTimedOutError`, and `BlockCancelledError`.
   A `BlockRunner` raises one of them and no error of its own.
   `BlockRunError` in `blocks/core.py` gains an optional `setting_path`, the path of the setting at fault inside the settings of the block.
   `BlockFailedError` carries the `code`, the `message`, and, where the block gave a `setting_path`, one issue with the step path and the full setting path.
   `find_playbook_issues` returns a `structure` issue for an `id` that contains `/`, `[`, `]`, or `=`.
   Check: a test with a nested step expects the address `plan/expansion_myopic`, and a fake runner that raises `BlockTimedOutError` ends the run with that error.
   A second test with a block that raises `BlockRunError(setting_path=("solver", "threads"))` expects one issue at `plan/expansion_myopic` and `solver.threads`.
8. Add a display `name` to a step.
   Files: `playbooks/syntax.py`, `playbooks/playbook.py`, `playbooks/yaml_io.py`.
   An issue names a step by its path of ids, and never by its `name`.
   Check: a document with `name` on a step loads and saves unchanged.
9. Refuse a run setting that replaces a written-out `with` value or a value that the instance fixes.
   Files: `playbooks/settings.py`, `playbooks/tests/test_settings.py`.
   `apply_settings` refuses a run setting at any path that `with` sets, as it already refuses one that replaces a value set through an expression.
   The flag for advanced users that unlocks written-out values is not part of this step.
   An instance fixes some settings of every run, such as the solver threads under `MANTA_BLOCK_CPU_LIMIT` since #666.
   Today `_with_installation_settings` in `backend/src/manta/services/playbook_service.py` merges them with `apply_settings` after the settings of a run, so the value of a run passes validation and is then replaced without an issue.
   `apply_settings` gains a `fixed` argument, with the values of the instance by setting path, for every step whose block has that setting.
   It merges them as a layer of their own, before the settings of the run.
   A run setting at a fixed path is a `config` issue with the code `settings.fixed_by_instance`, and the flag for advanced users does not unlock it.
   A `with` that sets a fixed value, written out or through an expression, is an issue with the code `settings.instance_conflict`, which the backend finds for each playbook at startup.
   Check: a run that sets `cluster.n_hours` on `capacity-expansion-plus-dispatch` gets a `config` issue at `cluster` and `n_hours`.
   A run that sets `optimize_config.solver_options.threads` with that path fixed at 4 gets one `settings.fixed_by_instance` issue at that setting.
   A playbook whose `with` sets the threads through an expression gets one `settings.instance_conflict` issue.
10. List the inputs that each expression in a `with` value reads.
    Files: `playbooks/planner.py`, `playbooks/__init__.py`, `playbooks/tests/test_planner.py`.
    A new `expression_inputs(playbook)` returns, for each block step by step path, the settings that `with` sets through an expression.
    Each setting maps to the sorted names of the inputs that its expressions read, through `refs` of `playbooks/expressions.py`.
    A setting path is text joined with `.`, such as `aggregation.snapshot`.
    For a step of a nested playbook, it follows the `with` of the nested step, or `inputs: inherit`, to the inputs of the outer playbook.
    It reads no input values, so it has the same answer for every draft of a playbook.
    The backend then passes it to the frontend, which today finds the names with regular expressions in `features/playbook-config/overrides.ts` (#635).
    Check: a test on the example playbook in the ADR's Decision section expects `{"cluster": {"name": ["segments"], "segments": ["segments"]}, "expansion": {"aggregation.snapshot": ["segments"]}}`.
11. Refuse a playbook that does not end with a result block.
    Files: `blocks/core.py`, `blocks/registry.py`, `playbooks/validation.py`, and their tests.
    `Block` gains `RESULT: ClassVar[bool] = False`, and the catalogue entry of a block gains `result`.
    `find_playbook_issues` returns a `structure` issue when the last planned block step, nested steps included, has a block without `RESULT`.
    It checks the planned steps, so an `if` that skips the last result block also gives the issue.
    The message names the step and says that a playbook must end with a block whose output is a result, such as a capacity expansion or a dispatch.
    Step 7 of the [plan for `playbook-library`](playbook-library.md) sets the flag, in the same PR.
    Check: a test with `time_partition` as the last step expects one `structure` issue at that step.
    A second test with `if: ${{ inputs.run_dispatch }}` on the last step of the ADR's example expects no issue, because `expansion` is then the last planned step.
12. Name a range of labels in an input, and a list or a range of labels in a setting and a `select`.
    Files: `playbooks/syntax.py`, `playbooks/inputs.py`, `playbooks/planner.py`, `playbooks/validation.py`, `blocks/record_refs.py`, `blocks/run.py`, `blocks/registry.py`, and their tests.
    #533 already takes a list of labels as `{type: list, items: {type: coordinate, dim: period}}`, and no input gains a `shape` key.
    A new input type `range` has `items`, which accepts only `{type: coordinate, dim: ...}` for now.
    Its value is `{from, to}`, and includes both ends.
    `inputs.py` refuses a `from` after its `to`, and checks each end as one label of the dimension.
    A new pydantic model `CoordRange` in `blocks/record_refs.py` has `from` and `to`, with an alias for `from`, which is a Python keyword.
    Each bound has the type of the labels of its dimension: a whole number, or a date that JSON gives as ISO 8601 text, which `playbook` converts when it validates the value.
    `RecordDimCoord` reads the shape from the annotated type, `int`, `list[int]`, or `CoordRange`, and writes it into the marker as `{"kind": "coordinate", "dim": ..., "shape": ...}`.
    Today the marker has no shape, and `_check` takes one text value, although the docstring says that each item of a list is checked.
    `_check` is to check each item of a list and both ends of a range.
    `record_schema` puts the allowed labels on the setting for `one`, on `items` for `list`, and on `from` and `to` for `range`.
    A `select` value in `syntax.py` is one label, a list of labels, or a `{from, to}` range.
    `run_block` passes a list to `select` of `datarecord` as a list, and a range as `slice(from, to)`, which includes both ends on an axis of numbers or dates.
    `datarecord` 0.1.0a3 takes both, and `Selection.lift` puts back a narrowed dimension, so `datarecord` needs no change.
    The `dims` check removes a dimension only for a `select` of one label; a list or a range keeps it.
    A dimension in `excludes` that a list or a range narrows is therefore a `dims` issue.
    A `select` can be set by a `coordinate` input, a `list` input of coordinates, or a `range` input, and takes its shape from the type of the input, so this check needs no run value.
    A `select` set by an input whose `dim`, or the `dim` of whose `items`, is not the dimension of the `select` is a `dims` issue.
    A list or a range written out in a `select` with an expression in it is a `dims` issue; the value is labels only, or one whole expression.
    `_records_by_path` keeps only the selected labels of a narrowed dimension.
    With `record`, `find_playbook_issues` refuses a range on a dimension that is not ordered or whose labels are not numbers or dates.
    The issue is `inputs` for a `range` input, `config` for a setting, and `dims` for a `select` written out.
    Each label of a list or a range has the type of the labels of its dimension, as step 6 checks for one label.
    The catalogue of `playbook-library` is regenerated in the same PR.
    Check: a test runs a block under `select: {period: [2030, 2040]}` on a store with three periods, and expects the third unchanged.
    A second test gives a range input to a `select` on a dimension of names, and expects one `inputs` issue.
    A third test expects `shape: list` in the marker of `Annotated[list[int], RecordDimCoord("period")]`.
    A fourth test gives `select: {period: "${{ inputs.periods }}"}` with `periods` declared as `{type: list, items: {type: coordinate, dim: period}}` to a block that excludes `period`, without run values, and expects one `dims` issue.
    A fifth test expects one `dims` issue each for an input on `weather_year` that sets a `select` on `period`, and for `select: {period: ["${{ inputs.p }}", 2050]}`.
    A sixth test expects one `inputs` issue for the range value `{from: 2050, to: 2030}` on `period`.
13. Skip an input whose `if` is false.
    Files: `playbooks/syntax.py`, `playbooks/inputs.py`, `playbooks/planner.py`, `playbooks/validation.py`, `playbooks/playbook.schema.json`, and their tests.
    `_Input` gains `if_`, with the alias `if`, which is one expression that `check_expression` checks, as for the `if` of a step.
    `syntax.py` refuses an `if` that refers to anything but other declared inputs.
    It also refuses inputs whose `if` expressions refer to each other in a cycle, and the message names each input of the cycle.
    `inputs.py` evaluates the `if` of each input after the inputs it reads.
    A skipped input has no value: `inputs.py` checks nothing for it, uses no default, and drops a value that the run gives it.
    An `if` that reads a skipped input reads `null`.
    An input whose `if` reads an input with an issue is not skipped, so the run form keeps showing it.
    `plan` returns `skipped_inputs`, the sorted names of the skipped inputs, beside `skipped_steps`.
    `find_playbook_issues` returns a `structure` issue for a planned step whose `if`, `select`, or `with` reads a skipped input.
    The message names the step and the input.
    `effective_inputs` passes up the `if` of an inherited input only when every input it reads is also inherited.
    Otherwise the nested step has a `structure` issue.
    Regenerate the schema with `uv run python -m playbook.playbooks.schema` in `playbook/`.
    Check: a test plans the ADR's example of an `if` on an input with `expansion_mode: myopic` and `period: 2030`.
    It expects no issue and `skipped_inputs == ["period"]`.
    A second test expects one issue that names `a` and `b` for two inputs whose `if` expressions read each other.
    A third test expects one `structure` issue for a planned step that reads a skipped input.

## Risks

- Step 7 changes the `BlockRunner` protocol, which the runner implements.
  The [plan for the runner](runner.md) changes `PrefectBlockRunner` in the same PR.
- Step 5 changes which issues a caller receives for one request.
  The frontend shows issues by field, so more issues at once do not hide each other.
- A rule that a block states only in code cannot reach `find_playbook_issues`.
  Step 4 of the [plan for `playbook-library`](playbook-library.md) moves each such rule into the JSON schema.
  Step 3 of the [plan for the runner](runner.md) checks the rest when a run starts.
- Step 7 refuses an `id` that a shipped or a saved playbook may already use.
  No shipped playbook has such an id; the issue names the character to remove.

## Done when

- Every example playbook in the ADR and in `docs/reference/playbook/syntax.md` runs with `LocalBlockRunner`.
- No key of the ADR raises `NotImplementedError`.
- Every issue has a code, and `test_messages.py` covers every code.
- `uv run pytest` passes in `playbook/`.
  The committed `playbook.schema.json` is current, and `pixi run docs-playbook-schema` builds the reference page without an error.
