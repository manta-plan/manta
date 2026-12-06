<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 227: Write playbooks in a syntax modelled on GitHub Actions workflows

| ADR        | 227                                                                                                                                                                                                                                                                                                                                     |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status     | Proposed, 6 December 2026                                                                                                                                                                                                                                                                                                               |
| Decided in | [#227][], [#232][], and [#381][]; the review threads of [#516][], [#523][], [#551][], [#556][], and [#561][]; and the meta issue [#488][]. _To be filled in by the author: where the decisions of 4 and 6 December 2026 on `select`, on the types of labels, on step paths, on the output of a run, and on the display name were made._ |
| Plan       | [Plan for the playbook syntax](0227-playbook-syntax/README.md)                                                                                                                                                                                                                                                                          |

## Context

Until [#381][], a playbook chose its steps with one equality test, `when: {config, equals}`, against a separate config file.
That file had an untyped `globals` mapping and one settings mapping per step, and a step read an earlier step's result through `${steps.<id>.output}`.
The `expand` playbook and its config file show the format, shortened to two steps from `main` at [`a706c035`][a706c035]:

```yaml title="expand.yaml"
name: expand

initial_data:
  dims: [snapshot]

steps:
  - name: expansion_overnight
    block: overnight_capacity_expansion
    when:
      config: globals.expansion_mode
      equals: overnight

  - name: expansion_myopic
    block: myopic_capacity_expansion
    when:
      config: globals.expansion_mode
      equals: myopic
```

```yaml title="configs/expand.yaml"
globals:
  expansion_mode: overnight

expansion_overnight: {}

expansion_myopic: {}
```

`expansion_overnight` runs because the config file sets `globals.expansion_mode` to `overnight`.
The playbook declares neither that name, nor its type, nor its allowed values, so they are known only from the conditions and the config file.
A condition could not combine two values, and the author could not fix a setting of a step in the playbook.
The backend and the frontend each worked out which steps run, the frontend with its own copy of the `when` test.
The format also had no place for the parallel steps and the loop that the first study playbook needs ([#211][]).
Each of those would have been a key of our own design.

## Decision

A playbook follows the [workflow syntax of GitHub Actions][gha-syntax] wherever a playbook and a workflow share an idea.
`playbook` works out the plan of a run before any step starts.
The plan is the steps that run, with the settings and the data that each one receives.
The playbook below shows the syntax, with keys that are merged or in an open PR:

```yaml title="cluster_expand_dispatch_period.yaml"
name: cluster-expand-dispatch-period

initial_data:
  dims: [snapshot, period]

inputs:
  period:
    type: coordinate
    dim: period
    default: 2050
    description: The investment period to optimise capacities for, then to dispatch.
  segments:
    type: number
    default: 730
    description: The number of segments to aggregate the time series into.
  run_dispatch:
    type: boolean
    default: true
    description: Run a rolling horizon dispatch after the capacity expansion.

steps:
  - id: cluster
    block: time_partition
    with:
      name: seg_${{ inputs.segments }}
      segments: ${{ inputs.segments }}

  - id: expansion
    block: overnight_capacity_expansion
    select:
      period: ${{ inputs.period }}
    with:
      aggregation:
        snapshot: seg_${{ inputs.segments }}

  - id: dispatch
    block: rolling_horizon_dispatch
    if: ${{ inputs.run_dispatch }}
    select:
      period: ${{ inputs.period }}
```

A run with `period: 2030` aggregates the time series of every investment period into 730 segments.
It then optimises capacities for 2030 alone and dispatches that period.
With `run_dispatch: false`, `playbook` leaves `dispatch` out of the plan before the run starts.

### Inputs and settings

Three people set the values of a run, and the format shows which of them sets each value.
The author of a block describes its settings in the catalogue.
The author of a playbook fixes some of those settings in the `with` of a step.
The author also declares the `inputs`, which a user sets once for a whole run.
The user sets every other setting for one run.

- A step has an `id`, and an optional display `name`, which the frontend shows on the step.
  An `id` cannot contain `/`, `[`, `]`, or `=`.
- The path of a step is the `id` of each step around it and its own, joined with `/`, such as `plan/expansion_myopic`.
  The API writes a step path as this text in every place.
- A playbook declares its `inputs`, each with a type, and optionally a default and a description.
  The types are `string`, `number`, `boolean`, `choice`, `coordinate`, `list`, and `dict`.
- A value in `with` is written out in place, or contains `${{ }}` expressions that refer to inputs, such as `seg_${{ inputs.segments }}`.
- A run gives `inputs` and `settings` as two mappings, in `playbook`, the REST API, and the frontend.
  `settings` is by step path, for any setting that the block describes in the catalogue.
- A run can replace a value that `with` writes out, but not a value that `with` sets through an expression.
  Such a value follows an input, and a step that replaced it would disagree with the other steps that read the same input.
- A playbook has no file of default settings.
  A value that fits every model is a default of the block.
  A value that fits one model is an input or a setting of the run.

### Conditions and values

A run can take hours, so Manta reports every problem that it can know before a run, before any block starts.
The steps that run, and the settings of each, therefore follow from values that are known before the run.

- The `if` of a step is one expression that refers only to inputs, and the step runs only when the expression is true.
- An expression has comparisons, `&&`, `||`, `!`, brackets, and literals, and the functions `format()` and `case()`.
- `case(condition, value, …, default)` is the main route to a value that depends on an input.
  It returns the value of the first condition that is true, or the default, as in `case(inputs.segments != null, format('seg_{0}', inputs.segments), null)`.
- `&&` and `||` return one of their operands, as they do in GitHub Actions, so `a && b || c` also gives a conditional value.
  We document `case()` first, because a reviewer of [#516][] found the operator form hard to read.
- Only `playbook` evaluates an expression.
  The backend and the runner call `playbook`, and the frontend asks the backend which steps a run leaves out.

### Nested playbooks

A step runs a block or another playbook, so a study can use one playbook as a step of a larger one.

- The `playbook` key of a step is a locator, or the whole playbook written out in place.
- The `with` of the step sets the inputs of the nested playbook.
- With `inputs: inherit`, each input of the nested playbook that `with` does not set becomes an input of the outer playbook.
  A run therefore has one set of inputs, and a caller sets an input without knowing how the playbook is nested.
- An `if` or a `select` on the step holds for every step of the nested playbook.

### Selection on a dimension

A member is one label of a dimension, such as the investment period 2030 or one scenario.
The `select` of a step names one member of each dimension it lists, as in `select: {period: 2030}`.

- `select` cuts the data.
  The block receives the revision without each selected dimension, and never sees the member.
- `playbook` writes what the block commits back at the selected member, and leaves the data at every other member as it was.
- When the step ends, the selected dimension is back in the data.
  A later step without `select` works on every member again.
- A block has no setting that chooses a member.
  `overnight_capacity_expansion` has no `period` setting, and `rolling_horizon_dispatch` has no `periods` setting.
- A block declares the dimensions it requires, adds, and removes, and in `excludes` the dimensions it must not receive.
  `overnight_capacity_expansion` excludes `period`, so a step that runs it on a model with investment periods must select one.
  `rolling_horizon_dispatch` runs with or without `period`.
- A block that writes a dimension or a property declares that it is not `selectable`, and cannot run under a `select`.

One block therefore serves a model with investment periods and a model without them.
`playbook` checks the dimensions that every step receives before the run, from the declarations of the blocks alone.

Two parts of the cut are not settled: where `playbook` puts a selected dimension back when it writes, and how a block learns the member it was cut to.
The [open decisions][open-decisions] have the options for both.

### Capacities between steps

A block that solves a model follows one rule for the capacities that earlier steps optimised, and no setting changes it.
A capacity expansion block ignores every optimised capacity of an earlier revision, so two expansion steps are independent of each other and of their order.
A myopic expansion carries forward only what its own earlier periods built, in the same step.
A dispatch block turns each optimised capacity into a fixed capacity, and refuses an asset whose capacity is still undecided.

The rule is opinionated: some modellers carry capacity from one expansion run to the next, and a playbook cannot ask for that.

### Types of dimension labels

A member has the type of the labels of its dimension, and so does the value of a `coordinate` input.
A label of `period` is a whole number, so `2030` selects it and `'2030'` does not, and a label of `scenario` is text.

- A `coordinate` input names its dimension in `dim`.
- A block setting that names contents of the data record has an `x-manta-record` entry in its JSON schema.
  The entry has the dimension and the kind of content: a property, a coordinate, or a name that the block creates.
- The type comes from the schema in the manifest of the data record that a run starts from, and never from the playbook.
- The backend reads the dimensions, the labels, and their type from that record for validation.
  Validation refuses a member or a coordinate value that the record does not have, and a comparison between values of two types.
- The frontend reads the labels for a field through the datarecord session of the project, which it already uses to show results.
- The field depends on the dimension.
  A long, ordered dimension, such as a time series, has a slider that selects a slice.
  A long dimension of names has a dropdown that filters as the user types, or a table that opens.
  A dimension with compound labels has one selector for each part of a label.

A playbook names a part of a compound dimension, and never the dimension itself.
For the time of a model it selects on `timestep` or `period`, and a `select` or a `coordinate` input on `snapshot` is a `dims` issue.
The PyPSA tool of `datarecord` is to build `snapshot` as a compound dimension in every record, with the time step as its only part when the network has no investment periods.
Today that tool builds a simple `snapshot` for such a network.
Until it changes, a `select` on `timestep` works only on a record with investment periods, which is the record that the first release uses.

### The output of a run

The output of a run is the revision that its last step returned.
After steps that select one member after another, it has the results at every selected member.
The revision of each earlier step is an intermediate result.
The frontend lists the intermediate results under the output of the run, with less weight, so that a user can inspect any of them.

### Checks while a user prepares a run

A user sees a problem while they edit a run, and not after they press Start.

- The validation endpoint of the backend is the one check of a draft, and the frontend calls it after every change to an input or a setting.
- `find_playbook_issues` returns the issues of every layer at once, so a wrong input does not hide a wrong setting.
- A block states every rule of its settings in its JSON schema, so the backend checks the rule without importing the block.
  The frontend has no copy of a block's rule.
- With the data record of the project, the check starts from the dimensions that the record has.
  It covers each member and each `coordinate` value.
  It has to know the dimensions of a store and the parts of each compound label before it can accept `select: {weather_year: 2010}` ([#269][]).
- When a run starts, the backend checks it again.
  The runner then checks the settings of every planned block in the environment of that block, before the first block starts.

Two kinds of problem remain for the run itself.
The model can fail, as an infeasible problem does, and the infrastructure can fail.

### Errors and failed runs

Every problem has one shape, in a draft and in a run: a code, a message, and the place at fault.

- An issue of a draft has a `code`, a `message`, the path of its step, and the path of the input or the setting.
- A message says what is wrong, where, and what to write instead, and has no text from Python or from a parser.
- Every request that the API refuses has a `code` and a `message`, with its issues where it has any.
- A failed run and a failed step have a `failure` with a code and a message.
  A code names one cause: settings that the check at the start refused, an error that a block raised, or a killed container.
  The other causes are the time limit of a block and of a run that an instance sets ([#430][]), a cancel, and a lost worker.
- A step has a status of its own.
  A step that a cancel stopped is cancelled, and a step after a failed step is not run.
  The frontend shows a status that it does not know by its name.
- A step has a log of its own, because the reason of a failed block is often only there.
- A user can cancel a running run, and the cancel also stops the block run in flight.
  "Run again" on a finished run starts a draft from the inputs and settings that the run stored.

### Options not chosen

- A syntax of Manta's own would need its own design for declared inputs, conditions, and references to values.
  The workflow syntax has all three, and anyone who has written a workflow can read a playbook.
- The `when` and `globals` format could have grown.
  Each addition, from a second operator to a typed value, would have been a key of our own design.
  The playbook would still declare none of the values it reads.
- A run could reach a block only through inputs.
  The author then declares an input for every setting that a user might change, although the catalogue already describes each setting.
- A run could replace any value in `with`.
  A step that replaces a value set through an expression disagrees with the other steps that read the same input.
- A run could replace no value in `with`.
  The author then declares an input for each written-out value that a user may change.
- An `if` could refer to the data.
  The steps that run are then known only during the run, so Manta cannot check a run before it starts.
  [Open questions](../../explanation/open-questions.md#conditions-on-data) asks whether that limit should stay.
- A step could read the result of any earlier step, as `${steps.<id>.output}` allowed.
  Most energy model studies run in a line, where each step needs only the revision of the step above it.
- The outer playbook could declare each input of a nested playbook again, or a run could give those inputs under the nested step ([#232][]).
  The first repeats each type and default, and the second makes a caller follow the nesting to set an input.
- `select` could label the data without cutting it, so that the block reads the member and narrows the data itself.
  It then does no more than a block setting, and every block has to build the narrowing.
  The first version of [#523][] worked this way, and no shipped block read the member.
- A block library could register a rule for each dimension that runs at the cut.
  The rule would drop the assets that are inactive in the selected period, and the cohorts that are not built yet.
  "Built" differs for each block, as the capacity rule states, and the PyPSA tool of `datarecord` already drops inactive assets when it builds a network from a cut record.
- An expansion block could take the capacities that an earlier expansion optimised as existing capacity.
  Two expansion steps would then depend on their order, and a later step could not repeat an expansion from the same start.
- Manta could read `timestep` as `snapshot` in a record without investment periods.
  That is logic for one dimension of one tool, which is hard to maintain, and the tool that builds the record is the place that knows the difference.
- A member could travel as text.
  `playbook` then cannot check it against the type of its dimension, and both `2030` and `'2030'` pass the check.
- A playbook could declare the type of the labels of each dimension in `initial_data`.
  A record can have labels of another type, and the check then passes a member that the record does not have.
- A second evaluator in the frontend could show which steps run without a request.
  Manta would have two evaluators, in Python and in TypeScript, and wherever they differ the frontend shows steps that the run does not run.
- A run could give one `config` mapping, with the inputs under a reserved key.
  A step with the id `inputs` clashes with that key, and every caller has to know which keys are steps.
- The backend could store the resolved settings of a run, or read its inputs and settings back from Prefect.
  The resolved settings include the values that `with` sets through an expression, which the backend refuses for a new run.
  Prefect has the playbook document with the settings already merged, so it cannot show what the caller sent.
- The frontend could keep a copy of each rule of a block, to check it without a request.
  The copy drifts from the block, and today it exists for one rule of one block.
- A playbook could keep a file of default settings beside it.
  The values in such a file fit one model, and a run on another model starts from wrong defaults.

## Design

Five parts of Manta change.
`playbook` is the only one that reads the syntax, and each of the others passes values to it or shows what it returns.

```mermaid
flowchart LR
    library["Playbook library<br/>Playbooks and catalogue"]
    frontend["Frontend<br/>Run form and flow view"]
    backend["Backend<br/>Checks, starts, and stores a run"]
    pworker["Playbook worker<br/>execute_playbook"]
    bworker["Block worker<br/>run_block"]
    store[("Data record store")]
    library -- "Playbooks, catalogue" --> backend
    frontend -- "Inputs, settings" --> backend
    backend -- "Issues, plan, and steps of a run" --> frontend
    store -- "Labels for a field" --> frontend
    backend -- "Playbook document, inputs" --> pworker
    pworker -- "Block, settings, revision, selection, step path" --> bworker
    bworker -- "Reads the cut revision, writes back at the member" --> store
    store -- "Labels and their type" --> backend
```

The diagram shows the design when every part of this ADR is built.
Today the backend lists the revisions of a store and reads nothing inside one, so it checks a playbook without the labels of the record.
The frontend reads the data record store through the datarecord session of the project.
The backend and both workers import `playbook`, and the frontend does not.

In the tables below, "merged" means on `main`.
"Decided here" and "proposed here" mean that this ADR introduces the change, and no PR has it yet.
"Decided" means that the PR in the last column is to build the change, and does not have all of it yet.
Each part has a plan with its steps and a check for each: [`playbook`](0227-playbook-syntax/playbook.md), [`playbook-library`](0227-playbook-syntax/playbook-library.md), the [runner](0227-playbook-syntax/runner.md), the [backend](0227-playbook-syntax/backend.md), and the [frontend](0227-playbook-syntax/frontend.md).
For the order of the steps across the parts, see the [plan](0227-playbook-syntax/README.md).

### `playbook`

`playbook` contains the format, the expression grammar, and one function for each thing a caller does with a playbook and the values of a run.
`effective_inputs` returns the inputs of a playbook, with those that its nested playbooks pass up.
`apply_settings` merges the settings of a run into the `with` of each step.
`find_playbook_issues` returns every problem with a playbook and a set of input values, and raises nothing.
`plan` returns the steps that run, with the settings and the selection of each and every expression evaluated.
Checking a run, dispatching it, and listing its steps all use `plan`, so they cannot disagree.
[Playbook syntax](../../reference/playbook/syntax.md) is the reference for the format.

`select` passes through four functions.

1. `plan` evaluates the expressions in `select`, and gives each planned block its selection, including the selection of a `playbook` step around it.
2. `find_playbook_issues` takes each selected dimension out of the dimensions that the step receives, and puts it back after the step.
   It returns a `dims` issue when a block requires a dimension that its step selects, or receives a dimension that it excludes.
   It returns one too when a nested step selects another member than the step around it.
3. `execute_playbook` adds the selection to the `RevisionRef` of the step, which is the store URL, the revision id, and the selection.
4. `run_block`, in the process of the block worker, cuts the revision to the selection and gives the block the cut revision.
   When the block commits, `run_block` writes each attribute value back at the selected member.

`run_block` can write attribute values back at one member, but not a dimension or a property.
This ADR therefore adds a `selectable` flag to `BlockDims`, beside `requires`, `adds`, `removes`, and `excludes`.
A block that writes dimensions or properties sets `selectable` to false, and a step that runs it under a `select` is a `dims` issue.
The catalogue has `excludes` and `selectable` for every block, so the check works for a block that the checking process cannot import.

Each block run has an address, which is the path of its step, such as `plan/expansion_myopic`.
`execute_playbook` passes the address to its `BlockRunner`, which runs the block.
A `BlockRunner` raises one of four errors of `playbook` for a block that failed, crashed, timed out, or was cancelled, so `playbook` knows no error of an executor.

| Change                                                                                            | State         | Built or tracked in         |
| ------------------------------------------------------------------------------------------------- | ------------- | --------------------------- |
| Typed `inputs`, `id`, `if`, `with`, expressions, `inputs: inherit`, and no `${steps.<id>.output}` | Merged        | [#381][], closes [#227][]   |
| `inputs` and `settings` as two mappings, and a run that replaces a written-out `with` value       | Merged        | [#556][]                    |
| Record references in block settings, as `x-manta-record`                                          | Merged        | [#312][], closes [#311][]   |
| Text with expressions, `format()`, and logical operators that return an operand                   | Open PR       | [#516][], closes [#477][]   |
| `case()`                                                                                          | Decided here  | The review of [#516][]      |
| `select`, and its `dims` issues                                                                   | Open PR       | [#523][], closes [#522][]   |
| The cut, the write-back, `excludes`, and `selectable`                                             | Decided       | [#523][]                    |
| `coordinate`, `list`, and `dict` inputs                                                           | Open PR       | [#533][], closes [#528][]   |
| Typed members, and a check of members and coordinate values against the labels of a record        | Not started   | [#269][]                    |
| Issues of every layer at once, each with a code                                                   | Proposed here | [#485][]                    |
| The step path as the address of a block run, and four errors of a block run                       | Proposed here | [#480][]                    |
| A display `name` on a step                                                                        | Decided here  | A review thread of [#551][] |

### `playbook-library`

`playbook-library` contains the blocks, their catalogue, and the playbooks that Manta ships.
Its blocks lose every setting that chooses a member, and declare the dimensions they run on instead.
The table below shows the dimensions of each block after [#523][].

| Block                          | Requires             | Excludes | Runs under a `select` |
| ------------------------------ | -------------------- | -------- | --------------------- |
| `time_partition`               | `snapshot`           | None     | No                    |
| `overnight_capacity_expansion` | `snapshot`           | `period` | Yes                   |
| `myopic_capacity_expansion`    | `snapshot`, `period` | None     | Yes                   |
| `perfect_capacity_expansion`   | `snapshot`, `period` | None     | Yes                   |
| `rolling_horizon_dispatch`     | `snapshot`           | None     | Yes                   |

`time_partition` cannot run under any `select`, which `selectable=False` marks.
It writes the property `snapshot.<name>` on the snapshot axis, which every member of every other dimension shares.
A step that selected one member, such as one network of a collection, would change the time aggregation of all of them.
`rolling_horizon_dispatch` dispatches every investment period it receives, or a model without periods.

Currently `playbook-library` reads the selected period past the cut, through `narrowed_period`, `unnarrowed`, and `_with_period` in `pypsa_time_aggregation.py` and `pypsa_helpers.py`.
The overnight block needs the year to remove the cohorts that are not built, and the cut cannot yet put `period` back inside the labels of `snapshot`.
This is temporary, until the two open decisions on the cut are settled.

`expand` and `cluster-expand-dispatch` start from data with `snapshot` alone, so their overnight step runs only on a model without investment periods.
[#533][] adds `cluster-expand-dispatch-period` for a model with them.
[#547][] removes the files of default settings under `configs/`, and closes [#464][].
The library also states each rule between two settings of a block in its JSON schema.
Its `record_contents` returns the labels of a dimension with their type, whether the dimension is ordered, and whether its labels are compound.

| Change                                                         | State         | Built or tracked in |
| -------------------------------------------------------------- | ------------- | ------------------- |
| Playbooks in the new syntax                                    | Merged        | [#381][]            |
| Block settings that name record contents                       | Merged        | [#312][]            |
| No `period` or `periods` setting, and `excludes` on the blocks | Decided       | [#523][]            |
| The capacity rule of the expansion and dispatch blocks         | Decided       | [#523][]            |
| `cluster-expand-dispatch-period`, with a `coordinate` input    | Open PR       | [#533][]            |
| No files of default settings                                   | Open PR       | [#547][]            |
| Rules between settings in the JSON schema                      | Proposed here | [#485][]            |
| Typed labels of a record, with their order and their parts     | Proposed here | [#269][]            |

### Runner

The backend starts a `run-playbook` flow run with the playbook document, where the settings are merged, and with the input values.
`execute_playbook` checks the playbook again and evaluates its expressions with those values, before any block starts.

The playbook worker starts one `run-block` flow run for each block, and sends it the block, its settings, the `RevisionRef` as JSON, and the step path as text.
The selection travels inside the `RevisionRef`, and only when a step has one.
The block worker reads it there and gives it to `run_block` of `playbook`, which makes the cut.
Before the first block, the playbook worker starts one `check-settings` flow run per block environment, which builds the settings model of every planned block.
A rule that a block states only in code then fails a run in its first minute, and not hours later.

When a block raises an error, the `run-block` flow publishes the class and the message of the error, without the traceback.
When a user cancels a run, the playbook worker cancels the block run that it waits for.

| Change                                                                  | State         | Built or tracked in |
| ----------------------------------------------------------------------- | ------------- | ------------------- |
| A `run-playbook` flow run with the document and the input values        | Merged        | [#381][], [#556][]  |
| The selection in the `RevisionRef` of a `run-block` flow run            | Open PR       | [#523][]            |
| The step path of each `run-block` flow run, nested steps included       | Not started   | [#480][]            |
| A check of settings in each block environment at the start of a run     | Proposed here | [#485][]            |
| The reason of a failed block, and the cancel of the block run in flight | Proposed here | [#534][], [#189][]  |

### Backend

The backend is the one place where the frontend learns what a playbook does with a set of values.

| Request                                       | The backend returns                                                                |
| --------------------------------------------- | ---------------------------------------------------------------------------------- |
| `GET /v1/playbooks/{playbook_name}`           | `inputs`, `default_settings`, `doc`, and `blocks`                                  |
| `POST /v1/playbooks/{playbook_name}/validate` | `issues`, and with no issue `skipped_steps` and `resolved_settings`                |
| `POST /v1/runs`                               | The run, after it merges the settings, checks the playbook, and stores the request |
| `GET /v1/runs/{run_uuid}`                     | The run, with the `inputs` and `settings` of its request                           |

`doc` is the playbook as written, with each nested playbook written out in place and no expression evaluated.
`blocks` has the summary and the settings schema of each block that a step runs.
`default_settings` has the default settings of a playbook by step id, until [#547][] removes their files.
The validation and run requests take the same two mappings: `inputs` by input name, and `settings` by step path, such as `plan/expansion_myopic`.
The backend refuses any other key with HTTP 422, so a misspelt key cannot start a run with the defaults.
An issue has the path of its step and, where one is at fault, the path of the input or the setting.

The backend stores `inputs` and `settings` in two JSONB columns of the `runs` table, as the request gave them.
A caller repeats a run by posting both again.

Four changes remain for the syntax in the open PRs.

- The backend returns no selection.
  Validation is to return the selection of each step with its expressions evaluated, and the steps of a run are to state theirs ([#529][]).
- The playbook detail has only the four input types on `main`.
  It is to return `coordinate` inputs with their `dim`, and `list` and `dict` inputs ([#531][]).
- No endpoint returns the labels of a dimension or their type, and the backend checks a playbook without the data record.
  The backend is to read both from the record that the user selects, and pass them to `find_playbook_issues` ([#269][]).
- The steps of a run have the id of a top-level step only, so a nested step has the status `UNKNOWN`.
  The backend is to list them by step path ([#480][]).

Four more follow from the decisions on checks and errors.
Validation is to take the data record of the project, after the check that the user may read that project.
Every refused request is to have a code and a message, where a refused run, a missing revision, and a misspelt key have three shapes today.
A run and each of its steps are to have a failure and a log.
A run is to have its output beside the intermediate results of its steps.
A user is to cancel a run through a route of its own.

The backend reads the steps of a run from Prefect itself, with three fixes.
It reads only the `run-block` flow runs under a playbook run, so a `check-settings` flow run is not a step.
It reads them page by page, because Prefect returns at most 200 rows per request.
One module of the backend has the names of Prefect states.

The API writes a step path in two ways today.
An issue and `skipped_steps` have a list of ids, and `settings` and `resolved_settings` have text joined with `/`.
The API is to write a step path as text joined with `/` in every place.

| Change                                                                           | State         | Built or tracked in       |
| -------------------------------------------------------------------------------- | ------------- | ------------------------- |
| The playbook detail with `inputs`, `doc`, and `blocks`                           | Merged        | [#551][], closes [#478][] |
| `inputs` and `settings` in run and validation requests, and stored on the run    | Merged        | [#556][], closes [#479][] |
| `skipped_steps` and `resolved_settings` from validation                          | Merged        | [#561][], closes [#481][] |
| The selection of each step from validation and from the steps of a run           | Not started   | [#529][]                  |
| `coordinate`, `list`, and `dict` inputs in the playbook detail and in validation | Not started   | [#531][]                  |
| Dimensions, labels, and their type from the data record, for validation          | Not started   | [#269][]                  |
| The steps of a run by step path                                                  | Not started   | [#480][]                  |
| The log of one step                                                              | Open PR       | [#572][], closes [#537][] |
| One shape for every refused request, and the failure of a run and its steps      | Proposed here | [#489][]                  |
| The output of a run, with the intermediate results of its steps                  | Proposed here | [#370][]                  |
| The cancel of a run                                                              | Proposed here | [#189][]                  |

### Frontend

The frontend has no evaluator.
It builds the run form from `inputs`, posts the values to the validation endpoint when a user changes one, and hides the steps in `skipped_steps`.
With an issue, the answer has no plan, so the frontend shows every step and lists the issues.
The frontend sends every input, defaults included, so a run states the values it used after the defaults of the playbook change.

Eleven changes remain.

- The run form has fields for `string`, `number`, `boolean`, and `choice` inputs only.
  A `coordinate` input is to be a field of the labels of its dimension, which the frontend reads through the datarecord session.
  `list` and `dict` inputs are to get fields of their own ([#532][]).
- The settings form ignores `x-manta-record`.
  A setting with that entry is to offer the properties or the labels of the record, as a `coordinate` input does ([#426][]).
- The flow view has no selection.
  A step is to show the member it selects, such as `period: 2050`, on its node and in its settings panel ([#530][]).
- A nested playbook is one node with no settings, and a skipped step is hidden.
  The flow view is to show the steps of a nested playbook, and a skipped step as skipped ([#486][]).
- The settings panel does not show the values that `with` sets.
  A value that `with` sets through an expression is to be greyed out, with the input that sets it ([#487][], [#382][]).
- The frontend checks a draft only when an input changes.
  It is to check the settings too while the user edits, and mark each issue on its field ([#485][]).
- A refused request shows as the text of its HTTP status, and a failed check of a draft shows nothing.
  Every issue is to show on its field, on its step, or above the run form.
- Every node has the status of the whole run, and no node shows why it failed.
  A node is to show its own status and failure, and link to its own log ([#534][]).
- The Inspect tab offers every investment period of a record.
  It is to open the output of a run, list the intermediate results under it, and offer only the periods that the run solved ([#545][]).
- A run cannot be stopped or repeated from the Run tab.
  A running run is to have a Cancel button, and a finished run a "Run again" button ([#189][]).
- A node shows the `id` of its step.
  It is to show the display `name` where the step has one.

| Change                                                                 | State         | Built or tracked in         |
| ---------------------------------------------------------------------- | ------------- | --------------------------- |
| Types and API clients for the inputs and settings API                  | Merged        | [#564][], closes [#482][]   |
| Run form fields for `string`, `number`, `boolean`, and `choice` inputs | Merged        | [#565][], closes [#484][]   |
| Inputs in place of global settings in the user guide                   | Merged        | [#573][], closes [#383][]   |
| Step details on the run page                                           | Open PR       | [#592][], closes [#329][]   |
| Fields for `coordinate`, `list`, and `dict` inputs                     | Not started   | [#532][]                    |
| Fields for settings that name record contents                          | Not started   | [#426][]                    |
| The selected member on a step                                          | Not started   | [#530][]                    |
| Nested and skipped steps in the flow view                              | Not started   | [#486][]                    |
| Values that `with` sets, greyed out                                    | Not started   | [#487][], [#382][]          |
| A draft checked while the user edits                                   | Not started   | [#485][]                    |
| The failure and the log of each step                                   | Not started   | [#534][]                    |
| The output of a run and its intermediate results in the Inspect tab    | Not started   | [#545][]                    |
| Cancel and "Run again"                                                 | Proposed here | [#189][]                    |
| The display `name` on a node                                           | Decided here  | A review thread of [#551][] |

## Consequences

A playbook author can write any condition over the inputs, and one input can set the same value on several steps.
A new operator or function in an expression needs no change in the frontend.
A user can change a value that the playbook writes out, such as a solver option, without the author declaring an input for it.
A caller can repeat a run by posting its stored inputs and settings.
One block serves a model with investment periods and a model without them, and a playbook chooses the period, not the block.
Two expansion steps never depend on each other through optimised capacities, so a study that carries capacity from one expansion run to the next needs a new block.

Saved playbooks and stored runs in the `when` and `globals` format no longer load, and Manta does not convert them.
Old runs on a deployed instance have to be removed.
After [#523][], a playbook or a run that sets `period` or `periods` on a block is refused.
A block refuses a setting that it does not describe.

An `if` cannot read the data, and every step receives one revision.
A playbook is also not a workflow: it has no `on` and no `jobs`, and GitHub Actions cannot run one.

A block under a `select` cannot write a dimension or a property.
An attribute that no selected dimension indexes has one value for every member, so a block that writes it changes it at every member.
The results of a step with `select` exist at one member only.
The Inspect tab therefore has to limit its periods to those that a run solved ([#545][]).

The backend has to read the data record before it can check a member or offer the labels of a dimension.
Until it does, `playbook` types a member only when the block runs, so a wrong member fails the run at that step.
A playbook still lists its starting dimensions in `initial_data` until then.

The frontend needs a request to tell which steps a run leaves out, and while the inputs have an issue it shows every step.
The stored inputs and settings are what the caller sent, not what each block received.
The backend reads the steps, failures, and logs of a run from Prefect.
The names of the runner's flows and parameters are therefore part of the contract between the runner and the backend.

Once Manta stores playbooks in its database, a run can refer to a stored set of settings ([#187][]), which is a reason to read this ADR again.

[gha-syntax]: https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax
[open-decisions]: 0227-playbook-syntax/open-decisions.md
[a706c035]: https://github.com/manta-plan/manta/tree/a706c035b97d4a95355bcdcb4176f5221945c45e/playbook-library/src/playbook_library/playbooks
[#187]: https://github.com/manta-plan/manta/issues/187
[#189]: https://github.com/manta-plan/manta/issues/189
[#211]: https://github.com/manta-plan/manta/issues/211
[#227]: https://github.com/manta-plan/manta/issues/227
[#232]: https://github.com/manta-plan/manta/issues/232
[#269]: https://github.com/manta-plan/manta/issues/269
[#311]: https://github.com/manta-plan/manta/issues/311
[#312]: https://github.com/manta-plan/manta/pull/312
[#329]: https://github.com/manta-plan/manta/issues/329
[#370]: https://github.com/manta-plan/manta/issues/370
[#381]: https://github.com/manta-plan/manta/pull/381
[#382]: https://github.com/manta-plan/manta/issues/382
[#383]: https://github.com/manta-plan/manta/issues/383
[#426]: https://github.com/manta-plan/manta/issues/426
[#430]: https://github.com/manta-plan/manta/pull/430
[#464]: https://github.com/manta-plan/manta/issues/464
[#477]: https://github.com/manta-plan/manta/issues/477
[#478]: https://github.com/manta-plan/manta/issues/478
[#479]: https://github.com/manta-plan/manta/issues/479
[#480]: https://github.com/manta-plan/manta/issues/480
[#481]: https://github.com/manta-plan/manta/issues/481
[#482]: https://github.com/manta-plan/manta/issues/482
[#484]: https://github.com/manta-plan/manta/issues/484
[#485]: https://github.com/manta-plan/manta/issues/485
[#486]: https://github.com/manta-plan/manta/issues/486
[#487]: https://github.com/manta-plan/manta/issues/487
[#488]: https://github.com/manta-plan/manta/issues/488
[#489]: https://github.com/manta-plan/manta/issues/489
[#516]: https://github.com/manta-plan/manta/pull/516
[#522]: https://github.com/manta-plan/manta/issues/522
[#523]: https://github.com/manta-plan/manta/pull/523
[#528]: https://github.com/manta-plan/manta/issues/528
[#529]: https://github.com/manta-plan/manta/issues/529
[#530]: https://github.com/manta-plan/manta/issues/530
[#531]: https://github.com/manta-plan/manta/issues/531
[#532]: https://github.com/manta-plan/manta/issues/532
[#533]: https://github.com/manta-plan/manta/pull/533
[#534]: https://github.com/manta-plan/manta/issues/534
[#537]: https://github.com/manta-plan/manta/issues/537
[#545]: https://github.com/manta-plan/manta/issues/545
[#547]: https://github.com/manta-plan/manta/pull/547
[#551]: https://github.com/manta-plan/manta/pull/551
[#556]: https://github.com/manta-plan/manta/pull/556
[#561]: https://github.com/manta-plan/manta/pull/561
[#564]: https://github.com/manta-plan/manta/pull/564
[#565]: https://github.com/manta-plan/manta/pull/565
[#572]: https://github.com/manta-plan/manta/pull/572
[#573]: https://github.com/manta-plan/manta/pull/573
[#592]: https://github.com/manta-plan/manta/pull/592
