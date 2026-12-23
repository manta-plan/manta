<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 227: Write playbooks in a syntax modelled on GitHub Actions workflows

| ADR        | 227                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status     | Proposed, 6 December 2026                                                                                                                                                                                                                                                                                                                                                                    |
| Decided in | [#227][], [#232][], and [#381][]; the review threads of [#516][], [#523][], [#551][], [#556][], and [#561][]; the meta issue [#488][]; and this ADR ([#614][]). |
| Plan       | [Plan for the playbook syntax](0227-playbook-syntax/README.md)                                                                                                                                                                                                                                                                                                                               |

## Context

Until [#381][], a playbook chose its steps with one equality test, `when: {config, equals}`, against a separate config file.
That file had an untyped `globals` mapping and one settings mapping per step.
A step read an earlier step's result through `${steps.<id>.output}`.
`playbook` knew nothing about the contents of the data record, so an `initial_data` key was required to seed the dimensions of the incoming data.
A snippet of the `expand` playbook and its config file from `main` at [`a706c035`][a706c035] shows the format:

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
A condition could not combine two values; the author could not fix a setting of a step in the playbook.
The backend and the frontend each worked out which steps run, the frontend with its own copy of the `when` test.
The format also had no place for the parallel steps and the loop that the first study playbook needs ([#211][]).

## Decision

A playbook follows the [workflow syntax of GitHub Actions][gha-syntax] where possible.
At some points, we deviate from it for readability or to meet our specific modelling needs.
For instance, we keep a data record as the input and output of every step.
We also add a `select` key that filters this data record.
The playbook below shows the syntax:

```yaml title="example.yaml"
name: example-expand-dispatch-period

inputs:
  period:
    type: coordinate
    dim: period
    default: 2050
    description: The investment period to optimise capacities for, then to dispatch.
  segments:
    type: integer
    default: 730
    minimum: 1
    maximum: 1000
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
With `segments: 5000`, `playbook` refuses the run before it starts, because the input allows at most 1000 segments.

### Inputs and settings

Three people and the instance of Manta set the values of a run.
The author of a block describes its settings with a [pydantic][pydantic] model, which is rendered in `playbook-library/src/playbook_library/catalogue.json`.
The author of a playbook fixes some of those settings in the `with` of a step.
They also declare the `inputs`, which a user sets once for a whole run.
The user sets every other setting for one run.
The instance fixes a few settings of every run, such as the solver threads under a CPU limit on the block containers.

- A step has an `id`, and an optional display `name`, which the frontend shows on the step.
  An `id` cannot contain `/`, `[`, `]`, or `=`.
- The path of a step is the `id` of each step around it and its own, joined with `/`, such as `plan/expansion_myopic`.
  The API writes a step path as this text in every place.
- A playbook declares its `inputs`, each with a type, and optionally a default and a description.
  The types are `string`, `number`, `integer`, `boolean`, `choice`, `coordinate`, `list`, `dict`, and `range`.
  A `list` input declares the type of its entries in `items`.
  A `dict` input declares its entries under `properties`, each with its own type and default, and has no default of its own.
  A `coordinate` input names one label of a dimension, a `list` of coordinates names a list of labels, and a `range` input names a range of labels, as [Types of dimension labels](#types-of-dimension-labels) describes.
- A `number` or an `integer` input can set `minimum` and `maximum`, both inclusive, and `playbook` refuses a value outside them before the run starts.
  The `items` of a `list` of numbers or integers can set them too.
  A `number` input refuses NaN and infinity.
  An author uses them to keep the time and memory of a run within limits, such as `maximum: 1000` on time segments.
  `playbook` refuses a playbook whose `minimum` is greater than its `maximum`, or whose `default` is outside them.
- An input can have an `if`, and the run form shows the input only when the `if` is true, as [Conditions and values](#conditions-and-values) describes.
- A value in `with` is written out in place, or contains `${{ }}` expressions that refer to inputs, such as `seg_${{ inputs.segments }}`.
- A run gives `inputs` and `settings` as two mappings, in `playbook`, the REST API, and the frontend.
  `settings` is by step path, for any setting that the block describes in the catalogue.
- A run cannot replace a value that `with` sets, whether `with` writes the value out or sets it through an expression.
  A playbook can depend on a written-out value, such as `n_hours: null` beside `segments` on a `time_partition` step.
  A value set through an expression follows an input, and a step that replaced it would disagree with the other steps that read the same input.
- A flag for advanced users will unlock the written-out values of a run, so that they can change them.
  Manta does not have this flag yet.
  The flag does not unlock a value that `with` sets through an expression.
- A run cannot replace a value that the instance fixes, and the flag does not unlock it.
  `playbook` applies the values of the instance as a layer of their own, before the settings of the run, and a run that sets one gets an issue.
  A `with` that sets a value that the instance fixes is an issue with a code of its own, which the backend finds for each playbook at startup.
- A playbook has no file of default settings.
  A value that fits every model is a default of the block.
  A value that fits one model is an input or a setting of the run.

### Conditions and values

A run can take hours, so Manta reports as many problems as possible before any block starts.
The steps that run, and the settings of each, therefore follow from values that are known before the run.

- The `if` of a step is one expression that refers only to inputs.
  `playbook` leaves the step out when the value of its `if` is `false`, `0`, `''`, or `null`.
- The `if` of an input refers only to other inputs, and `playbook` refuses a playbook whose inputs refer to each other in a cycle.
  An input whose `if` is false is skipped: `playbook` checks no value for it and gives it to no expression.
  `playbook` ignores a value that a run gives a skipped input, so a run draft keeps the value while the user switches between options.
  A step that runs and reads a skipped input is an issue of the playbook.
- An expression has comparisons, `&&`, `||`, `!`, brackets, literals, and the functions `format()` and `case()`.
- `format(text, value, …)` replaces each `{n}` in `text` with the value at position `n`, as in `format('seg_{0}', inputs.segments)`.
  `{{` and `}}` stand for literal braces.
- `case(condition, value, …, default)` returns the value of the first condition that is true, as in `case(inputs.segments != null, format('seg_{0}', inputs.segments), null)`.
  It is the only way to write a conditional value.
- `&&`, `||`, and `!` return `true` or `false`, and treat `false`, `0`, `''`, and `null` as false.
  In GitHub Actions, `&&` and `||` return one of their operands; a playbook departs from that, so `a && b || c` is a condition and never a value.
- Only `playbook` evaluates an expression.
  The backend and the runner call `playbook`; the frontend asks the backend which steps and inputs a run leaves out.
  The backend also returns the inputs that each expression in a `with` value reads, so the frontend parses no expression.

The inputs below show an `if` on an input:

```yaml
inputs:
  expansion_mode:
    type: choice
    options: [overnight, myopic, perfect]
    default: overnight
  period:
    type: coordinate
    dim: period
    default: 2050
    if: ${{ inputs.expansion_mode == 'overnight' }}
```

With `expansion_mode: myopic`, the validation endpoint lists `period` in `skipped_inputs`, and the run form hides it.
Only the overnight expansion step reads `period`, and that step does not run.

### Nested playbooks

A step runs a block or another playbook, so a study can use one playbook as a step of a larger one.

- The `playbook` key of a step is the name of another playbook (if the YAML file is in the same directory) or a file path.
- The `with` of the step sets the inputs of the nested playbook.
- With `inputs: inherit`, each input of the nested playbook that `with` does not set becomes an input of the outer playbook.
  A run therefore has one set of inputs.
  A caller sets an input without knowing how the playbook is nested.
- An `if` or a `select` on the step holds for every step of the nested playbook.

### Selection on a dimension

A study often runs a step on one investment period, weather year, or scenario of a model, or on a few of them.
A member is one label of a dimension, such as the investment period 2030 or one scenario.
The `select` of a step names one member, a list of members, or a range of members of each dimension it lists.
Examples are `select: {period: 2030}`, `select: {period: [2030, 2040]}`, and `select: {period: {from: 2030, to: 2050}}`.

- `select` cuts the data.
  With one member, the block receives the revision without that dimension.
  With a list or a range, the block receives the dimension with only the selected members.
- A block that needs the member reads it from `labels` on the `Selection` of `datarecord` that it receives as its record.
  `overnight_capacity_expansion` reads the year this way, to remove the cohorts that are not built in it.
- `run_block` of `playbook` writes what the block commits back at the selected members, through `Selection.lift` of `datarecord`, and leaves the data at every other member as it was.
  The one exception is an attribute that no selected dimension indexes: it has one value for every member, so a block that writes it changes it at every member.
  `lift` also puts back a dimension that is a part of a compound label, such as `period` inside `snapshot`.
- When the step ends, the selected dimension is back in the data.
  A later step without `select` works on every member again.
- A block has no setting that narrows its data to a member, because `select` does that.
  `overnight_capacity_expansion` has no `period` setting; `rolling_horizon_dispatch` has no `periods` setting.
- A setting may still name a label as a value the block works with, through `RecordDimCoord`, such as the carrier `H2`.
  The block then receives every carrier.
  Such a setting cannot name a label of a dimension that its step cuts to one member, because the block receives no such dimension.
  On a dimension that its step narrows to a list or a range, it can name only a selected member.
- A block declares the dimensions it requires, adds, and removes, and in `excludes` the dimensions it must not receive.
  `overnight_capacity_expansion` excludes `period`, so a step that runs it on a model with investment periods must select one.
  A list or a range of periods leaves `period` in the data, so it does not meet `excludes`.
  `rolling_horizon_dispatch` runs with or without `period`.
- A block that writes a dimension or a property declares that it is not `selectable`, and cannot run under a `select`.
- A step that selects a different member from an enclosing `select`, or from the selection of the starting revision, is a `dims` issue.

`playbook` checks the dimensions that every step receives before the run, from the declarations of the blocks alone.

Currently the PyPSA tool of `datarecord` writes the results of a network over a selection, but refuses a full export over one.
Until it accepts one, `whole_network` and `write_network` of `playbook-library` undo a selection of `period` alone (`datarecord` issue not yet raised).
A block that adds components, as the dispatch block does when it adds load shedding, therefore runs under a `select` on `period`, and is refused under a `select` on any other dimension.

### Capacities between steps

A playbook chains blocks that each solve the model, so a later block has to know what to do with the capacities that earlier steps optimised.
The shipped blocks follow one of two rules.
A capacity expansion block ignores every optimised capacity of an earlier revision, so two expansion steps are independent of each other and of their order.
A dispatch block turns each optimised capacity into a fixed capacity, and refuses an asset whose capacity is still undecided.
Each block declares its rule as `Capacities.EXPAND` or `Capacities.FIXED`.
A block may follow logic other than these two, such as an expansion that builds on the capacities of an earlier one.
A run cannot change the rule of a block.

### Types of dimension labels

An input, a `select`, and a block setting that name a label all need the labels of a dimension and their type.
For instance, a label of `period` is a whole number, so `2030` can be used to select it but `'2030'` cannot.

- An input names one label, a list of labels, or a range of labels through its type, and no input has a `shape` key.
  `{type: coordinate, dim: period}` takes one label, such as `2030`.
  `{type: list, items: {type: coordinate, dim: period}}` takes a list of labels, such as `[2030, 2040]`.
  `{type: range, items: {type: coordinate, dim: period}}` takes a range of labels, such as `{from: 2030, to: 2050}`, which includes both ends.
  The `items` of a `range` input are currently always a `coordinate`.
- Validation refuses a `range` input whose dimension is not ordered or whose labels are not numbers or dates, and a value whose `from` comes after its `to`.
  It checks each end as one label of that dimension.
- In JSON, a date label is ISO 8601 text, such as `"2026-01-01T00:00:00"`; `playbook` converts each label to the type of its dimension when it validates the value, so `select` receives a date.
- A block setting that names contents of the data record has an `x-record` entry in its JSON schema.
  The entry has the dimension and the kind of content: a property, a coordinate, or a name of a property that the block creates.
  For a coordinate, `RecordDimCoord` reads the shape from the annotated type and writes it into the `x-record` entry.
  `Annotated[int, RecordDimCoord("period")]` is `one`, `Annotated[list[int], RecordDimCoord("period")]` is `list`, and `Annotated[CoordRange, RecordDimCoord("timestep")]` is `range`.
  Nobody writes the marker by hand.
- A `coordinate` input, a `list` input of coordinates, or a `range` input can set a `select`, as in `select: {period: "${{ inputs.periods }}"}`.
  The expression is the whole value, so `playbook` passes the run value to `select` unchanged: `2030`, `[2030, 2040]`, or `{from: 2030, to: 2050}`.
  The `dim` of the input, or of its `items`, must be the dimension that the `select` names; otherwise `find_playbook_issues` returns a `dims` issue.
  The type of the input gives the shape of the selection, so the `excludes` check runs before any value is given.
- A list or a range written out in a `select` contains labels only, and no expression.
  `find_playbook_issues` returns a `dims` issue for `select: {period: {from: "${{ inputs.start }}", to: 2050}}`; a `range` input sets that selection instead.
- Every label in a list or a range has the type of the labels of its dimension, as one label does.
- A range needs an ordered dimension whose labels are numbers or dates.
  On any other dimension, `find_playbook_issues` returns an issue: `inputs` for a `range` input, `settings` for a setting, and `dims` for a `select` written out.
- The type comes from the schema in the manifest of the data record that a run starts from, and never from the playbook.
- The backend reads the dimensions, the labels, and their type from that record for validation.
  Validation refuses a member or a coordinate value that the record does not have, and a comparison between values of two types.
- The frontend reads the labels for a field of the run form through the datarecord session of the project, which it already uses to show results.
- The frontend has one label picker for inputs and settings, and its field depends on the dimension and the shape.
  For an input, the type gives the shape: a `coordinate` is `one`, a `list` of coordinates is `list`, and a `range` is `range`.
  For a setting, the `x-record` marker gives it.
  For `one` the field is a dropdown that filters as the user types, for `list` a multiselect, and for `range` a slider over the ordered labels.
  For a long dimension of names, the dropdown or the multiselect can open a table instead.

A playbook may name a part of a compound dimension, but never the compound dimension itself.
For the time of a model it selects on `timestep` or `period`; a `select` or a `coordinate` input on `snapshot` raises a `dims` issue.
Currently, the PyPSA tool of `datarecord` builds a compound `snapshot` only for a network with investment periods; for a network without them, `snapshot` is a simple dimension.
A `select` or a `coordinate` input on `timestep` therefore works only on a record with investment periods, which is the record the first release uses.
[datarecord#205][] is the change that removes that limit.

### The output of a run

The output of a run is the revision that its last step returned.
After steps that select one member after another, it has the results at every selected member.
A myopic step gives one result: since [#660][], `myopic_capacity_expansion` aggregates once, solves every period on the merged network, and writes one revision with every period.
The revision of each earlier step is an intermediate result.
When a run has completed, the backend publishes its results as references of the kind `result` in the store's `store.json`.
[ADR 637][adr-637] decides this, and [#649][] builds it.
It publishes each step whose block declares `RESULT`, such as the capacity expansion and dispatch blocks.
The flag replaces the constant `RESULT_BLOCKS` of the backend, as ADR 637 proposes.
A playbook must end with such a block: `playbook` refuses one whose last planned step has a block without `RESULT`, with a `structure` issue.
The output of a run is therefore published, unless a user deletes its reference, which the routes of [#585][] allow for any reference but `base`.
Each reference has a `role`, which is `output` for the last planned step when it completed, and `intermediate` for an earlier one.
A run whose last planned step did not complete has no output.
Manta adds no table to Postgres for results.
The frontend lists the intermediate results under the output of the run, with less weight, so that a user can inspect any of them.

### Checks while a user prepares a run

A user sees most problems while they edit a run, not after they press Start.

- The validation endpoint of the backend is the one check of a run draft, and the frontend calls it after every change to an input or a setting.
  Since [#677][], the frontend also validates a loaded run against today's playbook, until it reads the resolved settings of the run from the backend.
- `find_playbook_issues` returns the issues of every layer at once, so a wrong input does not hide a wrong setting.
- A block states each rule between its settings in its JSON schema, so the backend checks the rule without importing the block.
  `playbook` refuses a block whose settings model has a rule in Python.
  The frontend has no copy of a block's rule.
- With the data record of the project, the check starts from the dimensions that the record has.
  It covers each member and each `coordinate` value.
  It has to know the dimensions of a store and the parts of each compound label before it can accept `select: {weather_year: 2010}` ([#269][]).
- When a run starts, the backend checks it again.

Two kinds of problem remain for the run itself.
The model can fail, as an infeasible problem does; the infrastructure can fail too.

### Errors and failed runs

Every problem has one shape, in a draft and in a run: a code, a message, and the place at fault.

- An issue of a draft has a `code`, a `message`, the path of its step, and the path of the input or the setting.
- The frontend shows each issue on the field that its paths name, and not in the log.
  An issue without a setting path shows at the top of the settings of its step.
  An issue without a step path shows at the top of the run form.
- A message says what is wrong, where, and what to write instead, and has no text from Python or from a parser.
- Every request that the API refuses has a `code` and a `message`, with its issues where it has any.
- A failed run and a failed step have a `failure` with a code and a message.
  A code names one cause: an error that a block raised, or a killed container.
  The other causes are the time limit of a block and of a run that an instance sets ([#430][]), and a lost worker.
  A container that uses more memory than the instance allows ([#666][]) is a killed container.
- A `failure` has `issues` of the same shape as the issues of a draft, wherever the cause has a place in the settings.
  A block that knows which of its settings is at fault raises `BlockRunError` with the path of that setting.
  The runner adds the path of the step.
  A solver that returns infeasible, a time limit, or a killed container has no place in the settings, so its `failure` has no issues.
- The frontend shows the issues of a failed run on the fields of the run, and again on the draft that "Run again" starts.
- A step has a status of its own.
  A step that a cancel stopped is cancelled; a step after a failed step is not run.
  A step whose `if` is false, nested steps included, is skipped, and the steps of a run list it with that status.
  A step that reused the output of an earlier block run with the same block, settings, and input is completed, with a flag that says it is cached and the run it came from ([#705][]).
  The frontend shows a status that it does not know by its name.
- A step has a log of its own, because the reason of a failed block is often only there.
- A user can stop a running run with the Stop button, which cancels it ([#642][]).
  The run is then cancelled, with the state message "Stopped by the user." and no `failure`.
  The cancel also stops the block run in flight; a finished run cannot be stopped.
  "Run again" on a finished run starts a draft from the inputs and settings that the run stored.

### Options not chosen

- A syntax of our own would need its own design for declared inputs, conditions, and references to values.
  The workflow syntax has all three.
  Anyone who has written a workflow can read a playbook.
- The `when` and `globals` format could have grown.
  Each addition, from a second operator to a typed value, would have been a key of our own design.
  The playbook would still declare none of the values it reads.
- An `if` could refer to the data.
  The steps that run are then known only during the run, so Manta cannot check a run before it starts.
  [Open questions](../../explanation/open-questions.md#conditions-on-data) asks whether that limit should stay.
- A step could read the result of any earlier step, as `${steps.<id>.output}` allowed.
  Most energy model studies run in a line, where each step needs only the revision of the step above it.
- The outer playbook could declare each input of a nested playbook again, or a run could give those inputs under the nested step ([#232][]).
  The first repeats each type and default; the second makes a caller follow the nesting to set an input.
- `select` could label the data without cutting it, so that the block reads the member and narrows the data itself.
  It then does no more than a block setting.
  Every block would have to build the narrowing.
- A block library could register a rule for each dimension that runs at the cut.
  The rule would drop the assets that are inactive in the selected period, and the cohorts that are not built yet.
  Which cohorts count as built differs for each block.
  The PyPSA tool of `datarecord` already drops inactive assets when it builds a network from a cut record.
- The shipped expansion blocks could take the capacities that an earlier expansion optimised as existing capacity.
  Two expansion steps would then depend on their order.
  A later step could not repeat an expansion from the same start.
  A study that carries capacity between expansion runs uses a block that declares that logic instead.
- Manta could read `timestep` as `snapshot` in a record without investment periods.
  That is logic for one dimension of one tool.
  The tool that builds the record is the place that knows the difference.
- A `coordinate` input could take a `shape` key of `one`, `list`, or `range`.
  [#533][] already writes a list of labels as a `list` input with coordinate `items`.
  Two forms for one list would each need their own checks and their own field in the run form.
- A `range` input could also take a range of plain numbers.
  We leave that for when a block needs one.
- A separate `RecordDimRange` could describe a range in a block setting.
  `RecordDimCoord` already reads the shape from the Python type, so a second marker would describe the same thing twice.
- A member could travel as text.
  `playbook` then cannot check it against the type of its dimension; both `2030` and `'2030'` pass the check.
- A playbook could declare the type of the labels of each dimension in `initial_data`.
  A record can have labels of another type.
  The check then passes a member that the record does not have.
- A second evaluator in the frontend could show which steps run without a request.
  Manta would have two evaluators, in Python and in TypeScript.
  Wherever they differ the frontend shows steps that the run does not run.
- The backend could store only the resolved settings of a run, or read its inputs and settings back from Prefect.
  The resolved settings include the values that `with` sets through an expression, which the backend refuses for a new run, so "Run again" cannot post them.
  Prefect has the playbook document with the settings already merged, so it cannot show what the caller sent, and it has nothing for a step that never started.
- The frontend could validate a loaded run against today's playbook to show its settings, as [#677][] does.
  A change to the playbook after the run then changes the settings that the run shows.
- The frontend could find the setting at fault in the text of an error message.
  Each block words its messages in its own way, so the frontend would match text that changes without notice.
- The frontend could keep a copy of each rule of a block, to check it without a request.
  The copy drifts from the block.
  Today it exists for one rule of one block.
- A playbook could keep a file of default settings beside it.
  The values in such a file fit one model; a run on another model starts from wrong defaults.
- A block could cap its own settings, such as `segments` of `time_partition`, in its settings model.
  The cap then applies to every playbook that uses the block.
  A playbook for a small model on a large machine could not raise it.
- The runner could check the settings of every planned block before the first block starts, in a `check-settings` flow that builds the settings models in the environment of each block.
  A rule that a block states only in Python would then stop the run at its start, and not hours later when that block starts.
  No block can have such a rule, because `playbook` refuses it.
  The flow would add one container start per environment to every run.
- Every input could stay in the run form, with a description that names the option it applies to.
  A user then sets a value that the run does not read, and nothing in the form tells them so.

## Design

Five parts of Manta change.
`playbook` is the only one that reads the syntax.
Each of the others passes values to it or shows what it returns.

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
The backend and both workers import `playbook`; the frontend does not.
Each part has a plan with its state, its steps, and a check for each step: [`playbook`](0227-playbook-syntax/playbook.md), [`playbook-library`](0227-playbook-syntax/playbook-library.md), the [runner](0227-playbook-syntax/runner.md), the [backend](0227-playbook-syntax/backend.md), and the [frontend](0227-playbook-syntax/frontend.md).
For the order of the steps across the parts, see the [plan](0227-playbook-syntax/README.md).

### `playbook`

`playbook` contains the format, the expression grammar, and one function for each thing a caller does with a playbook and the values of a run.
`effective_inputs` returns the inputs of a playbook, with those that its nested playbooks pass up.
`apply_settings` merges the values that the instance fixes, and then the settings of a run, into the `with` of each step.
`find_playbook_issues` returns every problem with a playbook and a set of input values, and raises nothing.
It checks the default and every value of an input against a strict pydantic type.
`playbook` builds that type from the type, the options, and the bounds of the input.
`plan` returns the steps that run, with the settings and the selection of each and every expression evaluated.
Checking a run, dispatching it, and listing its steps all use `plan`, so they cannot disagree.
[Playbook syntax](../../reference/playbook/syntax.md) is the reference for the format.

`run_block` gives a block the revision cut to the selection of its step.
`run_block` passes a list of members as a list, and a range as a `slice` with both ends included, which `select` of `datarecord` takes today.
`run_block` writes what the block commits back at the selected members, through `Selection.lift` of `datarecord`.
Each block run has an address, which is the path of its step, such as `plan/expansion_myopic`.
A `BlockRunner` raises one of four errors of `playbook` for a block that failed, crashed, timed out, or was cancelled.
`record_contents` returns the labels of a dimension with their type, whether the dimension is ordered, and the parts of a compound label.
It needs only `datarecord`, so the backend reads a record with it and does not import a block library.
`playbook` reads no setting to find a block library, so its caller names the libraries.
`known_catalogue` and `known_playbooks` read the committed catalogue and the playbooks of each library that the caller names, without importing a block ([#694][]).

### `playbook-library`

`playbook-library` contains the blocks, their catalogue, and the playbooks that Manta ships.
It is one block library; an instance can name others beside it.
A block has no setting that narrows its data to a member.
It declares the dimensions it requires and excludes, and whether it runs under a `select`.
A block states each rule between its settings in its JSON schema, so the backend checks the rule without importing the block.

### Runner

The backend starts a `run-playbook` flow run with the playbook document and the input values.
The playbook worker starts one `run-block` flow run for each block, with its settings, the `RevisionRef` with the selection of its step, the step path, and the `module:Class` of the block from the catalogue.
The block container imports that module and no other, so it needs no list of block libraries ([#694][]).
A failed block publishes the message of a `BlockRunError` and the setting at fault where the block names one; any other error publishes a fixed message that points to its log.
A cancel of the run also cancels the block run in flight.

### Backend

The backend is the one place where the frontend learns what a playbook does with a set of values.
At startup, it reads the playbooks and the catalogue of each block library that `MANTA_BLOCK_SOURCES` names, through `known_playbooks` and `known_catalogue`.
It calls `playbook` for every answer, and reads the dimensions, the labels, and their type from the data record of the project for validation.
A validation request and a run request take the same two mappings: `inputs` by input name, and `settings` by step path.
The backend stores both on the run as sent, with the resolved settings of each step by step path, and returns those as `resolved_settings` with the run.
The resolved settings include the values that the instance fixes, so a run records the solver threads it ran under.
A refused request comes from one error class of the backend, which has one HTTP status and one `code`, and one exception handler writes the answer without a traceback.
It lists the steps of a run by step path, from the `run-block` flow runs in Prefect.
Every refused request and every failure has a `code` and a `message`.
Where a problem has a place, it also has `issues` with the path of the step and of the input or setting at fault.

### Frontend

The frontend has no evaluator and no copy of the rules of a block.
It builds the run form from `inputs`, checks a draft through the validation endpoint while the user edits, and shows each issue on its field.
The run form hides each input that the validation endpoint lists as skipped.
The flow view shows every block step, nested steps included, with its selection, its own status, its failure, and its log.
The Inspect tab opens the output of a run, with the intermediate results of its steps under it.

## Consequences

### Authors and users change more values without new keys

A playbook author can combine inputs in any condition.
One input can set the same value on several steps.
Because only `playbook` evaluates expressions, a new operator or function needs no change in the frontend.
A user changes the inputs and the settings that `with` does not set.
To let users change a value that the playbook writes out, such as a solver option, the author declares an input for it.
A value that the instance fixes, such as the solver threads, is the exception: no playbook and no run can set it.
To repeat a run, a caller posts its stored inputs and settings again.

### One block serves models with and without investment periods

A playbook chooses the investment period with `select`, so the same block runs on a model with periods and on one without.
An expansion block ignores the capacities that earlier expansion steps optimised.
A study that carries capacity between expansion runs therefore needs a block that declares that logic.

### Old playbooks and runs no longer load

Manta no longer loads playbooks or stored runs in the `when` and `globals` format; it does not convert them.
Old runs on a deployed instance have to be removed.
A block refuses any setting that it does not describe.
After [#523][], Manta therefore refuses a playbook or a run that sets `period` or `periods` on a block.

### A playbook cannot read the data or run as a workflow

An `if` reads inputs only, so Manta knows the steps of a run before the first one starts.
Each step receives the revision of the step before it; it cannot read the result of an earlier step.
A playbook follows the syntax of a GitHub Actions workflow, but it has no `on` and no `jobs`.
GitHub Actions cannot run it.

### A step with `select` writes indexed attributes at the selected members only

A block under a `select` writes attributes at the selected members, because every member shares a dimension or a property.
It may also commit the whole record, as long as the record keeps every member of each selected dimension, which is how the dispatch block adds load shedding.
`run_block` refuses any other write of a dimension or a property, and an attribute that the record does not declare or declares with breakpoints.
An attribute that no selected dimension indexes also has one value for every member, so a block that writes it changes it at every member.
The results of a step with `select` exist only at the members that it selects.
The Inspect tab therefore offers only the periods that a run solved ([#545][]).

### A wrong member fails the run until the backend reads the data record

Until the backend reads the data record, it cannot check a member or offer the labels of a dimension.
`playbook` then checks the type of a member only when the block runs.
A wrong member fails the run at that step; the run form does not show it.
A playbook also lists its starting dimensions in `initial_data` until then.
Once the backend reads the record, `initial_data` is deprecated, and `playbook` reads the starting dimensions from the record alone.

### The frontend relies on the backend, which relies on Prefect

The frontend has no evaluator, so it asks the backend which steps a run leaves out.
While the inputs have an issue, the backend returns no plan.
The frontend then shows every step.
The backend stores the inputs and settings that the caller sent, and the resolved settings of each step, which it works out before it starts the run.
A past run therefore shows the settings that its blocks received, even after the playbook changes, and even for a step that never started.
For the MVP, it reads the steps, failures, and logs of a run from Prefect, without paging.
No playbook of the MVP has 200 block runs, which is the most that Prefect returns for one request ([#572][]).
A PR that renames a flow or a parameter of the runner changes the backend too.

### Run data in Manta's database is a reason to read this ADR again

After the MVP, the backend is to read the steps, failures, and logs of a run from Manta's database, not from Prefect.
Read this ADR again then, because its backend lists the steps of a run from the `run-block` flow runs in Prefect.

### Stored playbooks are a reason to read this ADR again

Once Manta stores playbooks in its database ([#187][]), a run can refer to a stored set of settings instead of sending them.
Read this ADR again then, because its run request sends the inputs and settings with every run.

### Blocks or images that users manage are a reason to read this ADR again

Currently, the blocks, their catalogue, and their images are all built from this repository, and a block states every rule between its settings in its JSON schema.
The check of the backend therefore finds every setting that breaks a rule before the run starts.
Read this ADR again once users write blocks or build images outside this repository, or once a block needs a rule that its JSON schema cannot express.
An image can then differ from the catalogue that the backend checks against, or fail to import a block, and the run finds out only when that block starts.
A check of every planned block in its own image before the first block, such as the `check-settings` flow under [Options not chosen](#options-not-chosen), may then be worth its extra container starts.

[gha-syntax]: https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax
[pydantic]: https://pydantic.dev/docs/validation
[a706c035]: https://github.com/manta-plan/manta/tree/a706c035b97d4a95355bcdcb4176f5221945c45e/playbook-library/src/playbook_library/playbooks
[#187]: https://github.com/manta-plan/manta/issues/187
[#211]: https://github.com/manta-plan/manta/issues/211
[#227]: https://github.com/manta-plan/manta/issues/227
[#232]: https://github.com/manta-plan/manta/issues/232
[#269]: https://github.com/manta-plan/manta/issues/269
[#381]: https://github.com/manta-plan/manta/pull/381
[#430]: https://github.com/manta-plan/manta/pull/430
[#488]: https://github.com/manta-plan/manta/issues/488
[#516]: https://github.com/manta-plan/manta/pull/516
[#523]: https://github.com/manta-plan/manta/pull/523
[#533]: https://github.com/manta-plan/manta/pull/533
[#545]: https://github.com/manta-plan/manta/issues/545
[#551]: https://github.com/manta-plan/manta/pull/551
[#556]: https://github.com/manta-plan/manta/pull/556
[#561]: https://github.com/manta-plan/manta/pull/561
[#572]: https://github.com/manta-plan/manta/pull/572
[#585]: https://github.com/manta-plan/manta/pull/585
[#614]: https://github.com/manta-plan/manta/pull/614
[#642]: https://github.com/manta-plan/manta/pull/642
[#649]: https://github.com/manta-plan/manta/pull/649
[#666]: https://github.com/manta-plan/manta/pull/666
[#660]: https://github.com/manta-plan/manta/pull/660
[#677]: https://github.com/manta-plan/manta/pull/677
[#694]: https://github.com/manta-plan/manta/pull/694
[#705]: https://github.com/manta-plan/manta/pull/705
[adr-637]: 0637-publish-the-results-of-a-finished-run-as-references.md
[datarecord#205]: https://github.com/energy-models/datarecord/issues/205
