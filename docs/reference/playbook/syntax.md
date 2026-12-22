<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Playbook syntax

A playbook is blocks chained together into something you can run, written as a YAML document.
A block is one unit of work in an energy model workflow, such as aggregating the time series or optimising capacities.
This page lists every key of a playbook document and how `playbook` checks a playbook before it runs.
The keys loosely follow the [workflow syntax of GitHub Actions](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax).
For where the two differ, see [the playbook format](../../design/playbooks/blocks-and-playbooks.md#the-playbook-format).

A small playbook has a `name`, the dimensions of its starting data in `initial_data`, and a list of `steps`, of which only `name` and `steps` are required.
The playbook's id is the stem of its filename, here `cluster_and_expand`:

=== "YAML"

    ```yaml title="cluster_and_expand.yaml"
    name: Cluster and expand

    initial_data:
      dims: [snapshot]

    steps:
      - id: cluster
        block: time_partition
        with:
          name: agg_3h
          n_hours: 3

      - id: expansion
        block: overnight_capacity_expansion
        with:
          aggregation:
            snapshot: agg_3h
    ```

=== "Python"

    ```python
    from playbook.playbooks import BlockStepDoc, PlaybookDoc, playbook_from_doc
    from playbook.playbooks.syntax import InitialDataDoc
    from playbook_library import library_catalogue

    doc = PlaybookDoc(
        name="Cluster and expand",
        initial_data=InitialDataDoc(dims=["snapshot"]),
        steps=[
            BlockStepDoc(
                id="cluster", block="time_partition", with_={"name": "agg_3h", "n_hours": 3}
            ),
            BlockStepDoc(
                id="expansion",
                block="overnight_capacity_expansion",
                with_={"aggregation": {"snapshot": "agg_3h"}},
            ),
        ],
    )
    playbook = playbook_from_doc(doc, catalogue=library_catalogue())
    ```

In step `cluster`, `time_partition` aggregates the time series to a resolution of three hours and keeps the result as the time aggregation `agg_3h`.
In step `expansion`, `overnight_capacity_expansion` then optimises capacities by `agg_3h`.

## Documents and playbooks

An example with two tabs defines the same `Playbook` in each.
The YAML tab contains the document as you write it in a file.
In the Python tab, the same document is built from the classes in `playbook.playbooks` and `playbook.playbooks.syntax`.
The document is then passed to `playbook_from_doc`, with the catalogue of the blocks that `playbook-library` ships.
Because `if` and `with` are Python keywords, their names in Python are `if_` and `with_`.

| Function | Reads | Returns |
| --- | --- | --- |
| `Playbook.from_yaml(path, catalogue)` | A YAML file. The path of a nested playbook is relative to the file that contains its step. | A `Playbook`. |
| `load_playbook(path, loader, catalogue)` | The playbook that a `PlaybookLoader` finds under `path` and every playbook nested in it. | A `Playbook`. |
| `parse_doc(raw)` | A mapping loaded from YAML or JSON. | A `PlaybookDoc`. |
| `playbook_from_doc(doc, loader, catalogue)` | A `PlaybookDoc`. | A `Playbook`. |
| `Playbook.to_doc()` | A `Playbook`. | A `PlaybookDoc`, with nested playbooks written out in place. |

`playbook_from_doc` imports each block by its name where it can.
Otherwise it looks it up in the description of every block (the `catalogue`).
For a block it finds neither way, `playbook_from_doc` raises `PlaybookLoadError`:

```text
step 'cluster': No block registered under 'time_partitionn'. Available blocks: ['myopic_capacity_expansion', 'overnight_capacity_expansion', 'perfect_capacity_expansion', 'rolling_horizon_dispatch', 'time_partition']
```

The message lists every block name that is known in the running process.

For a key that the format does not have, `parse_doc` raises `PlaybookLoadError`.
For a document with `stpes:` in place of `steps:`, `Playbook.from_yaml` raises:

```text
invalid playbook /path/to/cluster_and_expand.yaml: 2 validation errors for PlaybookDoc
steps
  Field required [type=missing, input_value={'name': 'Cluster and exp...snapshot': 'agg_3h'}}}]}, input_type=dict]
    For further information visit https://errors.pydantic.dev/2.14/v/missing
stpes
  Extra inputs are not permitted [type=extra_forbidden, input_value=[{'id': 'cluster', 'block...'snapshot': 'agg_3h'}}}], input_type=list]
    For further information visit https://errors.pydantic.dev/2.14/v/extra_forbidden
```

The first error is about the missing key `steps`.
The second is about the unknown key `stpes`.

Below its licence header, each shipped playbook has a `# yaml-language-server: $schema=` comment with the path to `playbook/src/playbook/playbooks/playbook.schema.json`.
With that comment, an editor that runs the YAML language server completes and checks the keys.
For every definition in that file, see the [playbook schema](schema.md).

## `name`

`name` is the name of the playbook that people read, such as `Long-term planning`, and is required.
It is display text, not an id: the id of a playbook is the stem of its filename.
`library_playbooks` returns each shipped playbook under that id, such as `capacity-expansion` for `capacity-expansion.yaml`.
A run records the same id.
A [nested playbook step](#playbook) also finds its playbook by file, not by `name`.

## `description`

`description` is one sentence on what the playbook does, such as `Optimise investment decisions in one or every energy model investment period.`
It is optional, with an empty string as the default.
The web app shows a `description` that is not empty in a tooltip when you hover over or focus the playbook's `name`.

## `initial_data`

`initial_data` has one key, `dims`, which lists the dimensions of the starting data, such as `snapshot` or `period`.
When a document has no `initial_data`, `dims` is empty.
`find_playbook_issues` checks each step against these dimensions (see the [`dims` check](#checking-a-playbook)).

!!! note

    We aim to drop `initial_data` once the backend can read the data record itself.
    See [Dimensions](../../design/playbooks/blocks-and-playbooks.md#dimensions) for more information.

This playbook runs a myopic capacity expansion, which needs both `snapshot` and `period`:

=== "YAML"

    ```yaml title="expand_myopic.yaml"
    name: Myopic expansion

    initial_data:
      dims: [snapshot, period]

    steps:
      - id: expansion
        block: myopic_capacity_expansion
    ```

=== "Python"

    ```python
    from playbook.playbooks import BlockStepDoc, PlaybookDoc, playbook_from_doc
    from playbook.playbooks.syntax import InitialDataDoc
    from playbook_library import library_catalogue

    doc = PlaybookDoc(
        name="Myopic expansion",
        initial_data=InitialDataDoc(dims=["snapshot", "period"]),
        steps=[BlockStepDoc(id="expansion", block="myopic_capacity_expansion")],
    )
    playbook = playbook_from_doc(doc, catalogue=library_catalogue())
    ```

With `dims: [snapshot]` in place of `[snapshot, period]`, `find_playbook_issues(playbook, {})` reports:

```text
[dims] step 'expansion': needs the 'period' dimension, which the data does not have at this point (it has: ['snapshot'])
```

The issue gives the missing dimension and the dimensions the data has before `expansion` runs.

## `inputs`

An input is a value that a user sets for one run.
`inputs` is a mapping from the name of each input to its declaration.
A name starts with a letter or an underscore and contains only letters, digits, and underscores.

Each declaration has a `type` and optionally a `description`, `required`, and a `default`.

| `type` | Value | Other keys |
| --- | --- | --- |
| `string` | Text. | |
| `number` | A finite integer or float: not NaN or infinite. `true` and `false` are not numbers. | Optionally `minimum` and `maximum`, both inclusive. A value or `default` must lie within them. |
| `integer` | A whole number, such as `730`. `730.0`, `730.5`, `true`, and `false` are not integers. | Optionally `minimum` and `maximum`, both whole numbers and inclusive. A value or `default` must lie within them. |
| `boolean` | `true` or `false`. | |
| `choice` | One of `options`. | `options`, a list of one or more texts or numbers. A `default` other than `null` must be one of them. |
| `coordinate` | One member of the dimension `dim`, such as `2050` of `period`. Text or a whole number, passed on as given. Write a date as ISO 8601 text, such as `'2030-01-01T06:00:00'`. | `dim`, the name of the dimension. A `select` that reads the input must select this dimension. |
| `list` | A list of values, each of the type `items` names. | `items`, the type of every entry: `{type: string}`, `{type: number}`, `{type: integer}`, `{type: boolean}`, `{type: choice, options: [...]}`, or `{type: coordinate, dim: ...}`, with the same rules as an input of that type. A `default` must fit `items` entry by entry. |
| `dict` | One value for each entry under `properties`. | `properties`, a mapping from the name of each entry to its declaration, of any type but `dict`. A `dict` has no `required` or `default` of its own. |

A `dict` input groups inputs that belong together.
Each entry has its own default, so a run can set one entry and keep the others:

```yaml
inputs:
  aggregate:
    type: dict
    properties:
      bus: {type: string, default: busmap_5}
      entity: {type: string}
```

With the inputs `{"aggregate": {"entity": "carrier"}}`, `${{ inputs.aggregate.bus }}` resolves to `busmap_5` and `${{ inputs.aggregate.entity }}` to `carrier`.
A `dict` input is required if one of its entries is.
It cannot be `null`.

A `list` input names the type of its entries in `items`:

```yaml
inputs:
  years:
    type: list
    items: {type: number}
    default: [2030, 2050]
```

With the inputs `{"years": [2030, "2040"]}`, `playbook` reports an `inputs` issue at `years` entry `1`, because `"2040"` is not a number.
A list of `coordinate` items passes each entry on as given, as a `coordinate` input does.

`required` is `true` or `false` and is `false` when the declaration leaves it out.
Together with `default`, it sets the value of an input that a run leaves out or gives as `null`:

| `required` | `default` | Left out of the run | `null` in the run |
| --- | --- | --- | --- |
| `true` | None, or `null`. | `playbook` reports an `inputs` issue. | `playbook` reports an `inputs` issue. |
| `false` | A value other than `null`. | The input takes the default. | `playbook` reports an `inputs` issue. |
| `false` | None, or `null`. | The input is `null`. | The input is `null`. |

For a declaration with `required: true` and a `default` other than `null`, `parse_doc` raises `PlaybookLoadError`:

```text
invalid playbook: 1 validation error for PlaybookDoc
inputs.n_hours.number
  Value error, the input is required and has `default` 3. Remove `default`, or set `required: false`. [type=value_error, input_value={'type': 'number', 'required': True, 'default': 3}, input_type=dict]
    For further information visit https://errors.pydantic.dev/2.14/v/value_error
```

The location `inputs.n_hours.number` is the declaration of the `number` input `n_hours`.

This playbook has two inputs: `n_hours` (the number of hours that `time_partition` aggregates into one) and `horizon` (the length of each rolling horizon dispatch window).

=== "YAML"

    ```yaml title="cluster_and_dispatch.yaml"
    name: Cluster and dispatch

    initial_data:
      dims: [snapshot]

    inputs:
      n_hours:
        type: number
        default: 3
        description: How many hours to merge into one.
      horizon:
        type: number
        default: 168
        description: How many hours each dispatch window spans.

    steps:
      - id: cluster
        block: time_partition
        with:
          name: h_${{ inputs.n_hours }}
          n_hours: ${{ inputs.n_hours }}

      - id: dispatch
        block: rolling_horizon_dispatch
        with:
          optimize_config:
            horizon_hours: ${{ inputs.horizon }}
            overlap_hours: 24
    ```

=== "Python"

    ```python
    from playbook.playbooks import BlockStepDoc, PlaybookDoc, playbook_from_doc
    from playbook.playbooks.syntax import InitialDataDoc, NumberInput
    from playbook_library import library_catalogue

    doc = PlaybookDoc(
        name="Cluster and dispatch",
        initial_data=InitialDataDoc(dims=["snapshot"]),
        inputs={
            "n_hours": NumberInput(
                type="number", default=3, description="How many hours to merge into one."
            ),
            "horizon": NumberInput(
                type="number",
                default=168,
                description="How many hours each dispatch window spans.",
            ),
        },
        steps=[
            BlockStepDoc(
                id="cluster",
                block="time_partition",
                with_={"name": "h_${{ inputs.n_hours }}", "n_hours": "${{ inputs.n_hours }}"},
            ),
            BlockStepDoc(
                id="dispatch",
                block="rolling_horizon_dispatch",
                with_={"optimize_config": {"horizon_hours": "${{ inputs.horizon }}", "overlap_hours": 24}},
            ),
        ],
    )
    playbook = playbook_from_doc(doc, catalogue=library_catalogue())
    ```

With the inputs `{"horizon": 336}`, `n_hours` resolves to its default `3`.
`horizon` resolves to `336`.

Before any step runs, `playbook` resolves the inputs.
Each of these is an `inputs` issue:

- a name that is not defined in the playbook
- a required input without a value
- `null` for an input with a default
- a value of the wrong type
- a choice outside `options`

For the same playbook with the inputs `{"n_hours": "3"}`, `find_playbook_issues` reports:

```text
[inputs] playbook, input 'n_hours': '3' is not a number
```

The value `"3"` is text, so it does not fit `type: number`.
With the inputs `{"n_hours": None}`, `find_playbook_issues` reports:

```text
[inputs] playbook, input 'n_hours': cannot be null. Give it a value, or leave it out to use the default 3
```

`n_hours` has a default, so a run that leaves it out gets `3`.

## `steps`

`steps` is a list of at least one step.
A step is one block, or one nested playbook, in a playbook.
Each step has exactly one of these keys:

| Key | What the step runs |
| --- | --- |
| [`block`](#block) | One block, by its registered name. |
| [`playbook`](#playbook) | Another playbook, as a group of its steps. |

Steps run in list order.
A data record revision is one saved state of a data record, made by one commit.
Reading it gives the whole model.
Each step receives the revision of the last step above it that ran.
The first step receives the revision that the run starts from.
Each block writes its result as a new revision in the same data record.
A step cannot receive the revision of any other step.

For a step without `block` or `playbook`, `parse_doc` raises `PlaybookLoadError`:

```text
invalid playbook: 1 validation error for PlaybookDoc
steps.0
  A step has neither `block` nor `playbook`. Add one of them. [type=step_kind, input_value={'id': 'cluster', 'with': {}}, input_type=dict]
```

The location `steps.0` is the first step in the list.

### `id`

`id` is the required name of the step and follows the same rule as the name of an input.
Within one playbook, each step must have its own `id`.
Two steps with the same `id` are a `structure` issue with the message `duplicate step id`.

In an issue, a step is written as its path of ids from the outermost playbook inwards, such as `plan/expansion_myopic`.

### `if`

`if` is one whole [expression](#expressions), with no text around it.
When its value is false, `0`, `''`, or `null`, the step does not run.
The next step receives the revision that the skipped step would have received.
The [`expansion` example](#inputs-inherit) has an `if` on each step, so a run with `{"expansion_mode": "overnight"}` runs only `expansion_overnight`.

An `if` can refer only to inputs, so `playbook` works out which steps run from the inputs alone, before any step starts.
For why, see [Conditions](../../design/playbooks/blocks-and-playbooks.md#conditions).

### `select`

`select` is a mapping of dimension name to one member of that dimension.
It cuts the data that the step receives to that member and removes the dimension from it, so that you can run a block on one investment period or one scenario of the data.
On a `playbook` step, the cut holds for every step of the nested playbook.

```yaml title="dispatch_one_period.yaml"
name: Dispatch one period

initial_data:
  dims: [snapshot, period]

inputs:
  period: {type: coordinate, dim: period, default: 2050}

steps:
  - id: dispatch
    block: rolling_horizon_dispatch
    select:
      period: ${{ inputs.period }}
```

A run with no inputs runs `dispatch` on the member `2050` of `period`.

A member is text, a whole number, an [expression](#expressions), or [text with expressions in it](#text-with-expressions).
`playbook` carries the member as given, so `2050` stays a whole number and `'2050'` stays text.
When the block runs, the member must have the type of the labels of the dimension: a whole number for whole-number labels, text for text labels, and ISO 8601 text for dates.
A member of another type, such as `'2050'` for a `period` of whole numbers, stops the run.
`find_playbook_issues` does not read the data, so a member that the dimension does not have is also found only when the block runs.
A `select` whose member is an expression has to be an indented mapping, as above,
because YAML cannot read `{period: ${{ inputs.period }}}` on one line: the braces of the expression end the mapping.

The block receives the revision without each selected dimension or the name of the selected member.
In the example, `rolling_horizon_dispatch` receives a model without `period` and dispatches it as a model of one period.
`playbook` writes what the block commits back at the selected member and leaves the data at every other member as it was.
An attribute that is not indexed by any selected dimension has one value for every member, so a block that writes it changes it at every member.
A dimension that a block cannot run on is defined in the block's `excludes`, so a step running the block must select one member of that dimension (e.g. `overnight_capacity_expansion` excludes `period`).
A block that writes dimensions or properties, rather than attribute values, cannot run under any `select`, because `playbook` cannot write those back at one member.
`time_partition` is such a block: it writes the time aggregation as a property of `snapshot`, so it runs only on a step without `select`.

A `select` applies to its own step only.
When the step ends, the selected dimension is back in the data, with the block's results at the selected member.
So a later step without `select` works on every member again, whereas a later step with `select` can pick another member.

`find_playbook_issues` checks `select` as follows:

- A dimension in `select` must be in the data before the step, as a dimension that a block requires is.
  Otherwise it is a `dims` issue.
- A selected dimension is not in the data of the step, so a block on the step that requires it, or any step of a nested playbook that requires it, is a `dims` issue.
- A block that excludes a dimension the data of its step has is a `dims` issue, which asks you to select one member of that dimension on the step.
- A block that cannot run under a `select`, on a step that selects or inside a step or revision that selects, is a `dims` issue.
- A member whose expression has a value other than text or a whole number, such as `20.5`, is an `inputs` issue.
- A member that reads a `coordinate` input whose `dim` is another dimension is a `dims` issue at the input.
- A step can select again the member that the `playbook` step around it selects, or that the starting revision is narrowed to.
  Selecting another member of that dimension is a `dims` issue.
  So is the same label of another type, such as `'2050'` inside a selection of `2050`.

With `period` at `2030` on a `playbook` step that nests `dispatch_one_period`, `find_playbook_issues` reports:

```text
[dims] step 'n/dispatch': selects 2050 of 'period', but it runs inside a selection of 2030
```

The issue gives the nested step, its member, and the member that the step around it selects.
With `period` at `2050` on the `playbook` step, `find_playbook_issues` reports no issue.

### `block`

`block` is the registered name of the block that the step runs, such as `time_partition`.
The [`with`](#with) of the step sets settings of the block.
A run can give the others.

### `playbook`

`playbook` is the name of another playbook, which runs in this step as a group of its own steps.
The loader looks the playbook up by this name.
With `Playbook.from_yaml`, the name is a file path relative to the file that contains the step.
The file must be in the folder of the first playbook or below it.
`playbook` can also be a whole playbook document, written out in place.

On a `playbook` step, [`with`](#with) sets the inputs of the nested playbook.
An input in `with` that is not defined in the nested playbook is a `reference` issue.

For a playbook that nests itself, directly or through another playbook, `load_playbook` raises `PlaybookLoadError` with the chain of files.
When step `m` of `a.yaml` nests `b.yaml` and step `n` of `b.yaml` nests `a.yaml`, `load_playbook` raises:

```text
step 'n': circular playbook reference: /path/to/a.yaml -> /path/to/b.yaml -> /path/to/a.yaml
```

The chain starts and ends at `a.yaml`.
For a `Playbook` built in Python that contains itself, `find_playbook_issues` reports a `structure` issue instead.

### `with`

On a `block` step, `with` is a mapping of the settings of the block.
On a `playbook` step, `with` is a mapping of the [inputs of the nested playbook](#playbook).
On both kinds of step, `parse_doc` refuses a single expression in place of the mapping.

Each value in `with` is written out in place, is an [expression](#expressions), or is [text with expressions in it](#text-with-expressions), at any depth of the mapping.
In [the inputs example](#inputs), the expression for `n_hours` is at the top of the mapping.
The one for `horizon_hours` is inside `optimize_config`.
A run can give every other setting of the block and can replace a value that is written out in place.
A setting that neither `with` nor a run sets takes the default of its block.
A value that `with` sets through an expression follows an input, so a run sets that input instead.
[`apply_settings`](#settings-of-a-run) merges the settings of a run into `with`.

Where the block can be imported, `find_playbook_issues` checks `with` against the configuration of the block.
Where the block cannot be imported, `find_playbook_issues` checks `with` against the JSON schema of the block in the catalogue.
That check finds wrong types, missing settings, and unknown settings.
A setting that does not fit is a `config` issue, which contains the path to the setting.

A JSON schema cannot state a rule that is defined in a block's code.
`time_partition` needs exactly one of `n_hours` and `segments`, so where `time_partition` cannot be imported, the block enforces this rule only when it runs.

### `inputs: inherit` { #inputs-inherit }

Only a `playbook` step has the key `inputs`, whose one value is `inherit`.
With `inputs: inherit`, every input of the nested playbook that `with` does not set becomes an input of the outer playbook:

=== "YAML"

    ```yaml title="expand_and_dispatch.yaml"
    name: Expand and dispatch

    initial_data:
      dims: [snapshot, period]

    steps:
      - id: plan
        playbook: expansion.yaml
        inputs: inherit

      - id: dispatch
        block: rolling_horizon_dispatch
        if: ${{ inputs.expansion_mode == 'overnight' }}
        select:
          period: ${{ inputs.period }}
    ```

    ```yaml title="expansion.yaml"
    name: Capacity expansion

    initial_data:
      dims: [snapshot, period]

    inputs:
      expansion_mode:
        type: choice
        options: [overnight, myopic, perfect]
        default: overnight
      period:
        type: coordinate
        dim: period
        default: 2050

    steps:
      - id: expansion_overnight
        block: overnight_capacity_expansion
        if: ${{ inputs.expansion_mode == 'overnight' }}
        select:
          period: ${{ inputs.period }}

      - id: expansion_myopic
        block: myopic_capacity_expansion
        if: ${{ inputs.expansion_mode == 'myopic' }}

      - id: expansion_perfect
        block: perfect_capacity_expansion
        if: ${{ inputs.expansion_mode == 'perfect' }}
    ```

=== "Python"

    ```python
    from playbook.playbooks import BlockStepDoc, PlaybookDoc, PlaybookStepDoc, playbook_from_doc
    from playbook.playbooks.syntax import ChoiceInput, CoordinateInput, InitialDataDoc
    from playbook_library import library_catalogue

    expansion = PlaybookDoc(
        name="Capacity expansion",
        initial_data=InitialDataDoc(dims=["period", "snapshot"]),
        inputs={
            "expansion_mode": ChoiceInput(
                type="choice", options=["overnight", "myopic", "perfect"], default="overnight"
            ),
            "period": CoordinateInput(type="coordinate", dim="period", default=2050),
        },
        steps=[
            BlockStepDoc(
                id="expansion_overnight",
                block="overnight_capacity_expansion",
                if_="${{ inputs.expansion_mode == 'overnight' }}",
                select={"period": "${{ inputs.period }}"},
            ),
            BlockStepDoc(
                id="expansion_myopic",
                block="myopic_capacity_expansion",
                if_="${{ inputs.expansion_mode == 'myopic' }}",
            ),
            BlockStepDoc(
                id="expansion_perfect",
                block="perfect_capacity_expansion",
                if_="${{ inputs.expansion_mode == 'perfect' }}",
            ),
        ],
    )
    doc = PlaybookDoc(
        name="Expand and dispatch",
        initial_data=InitialDataDoc(dims=["snapshot", "period"]),
        steps=[
            PlaybookStepDoc(id="plan", playbook=expansion, inputs="inherit"),
            BlockStepDoc(
                id="dispatch",
                block="rolling_horizon_dispatch",
                if_="${{ inputs.expansion_mode == 'overnight' }}",
                select={"period": "${{ inputs.period }}"},
            ),
        ],
    )
    playbook = playbook_from_doc(doc, catalogue=library_catalogue())
    ```

Through `inputs: inherit`, `expand_and_dispatch` has the inputs `expansion_mode` and `period`, which the `if` and `select` of its own `dispatch` step refer to.

With `with: {expansion_mode: myopic}` in place of `inputs: inherit`, the nested playbook always runs `expansion_myopic`.
The outer playbook has no inputs.
The `if` and the `select` of `dispatch` then refer to inputs that do not exist, so there are two issues:

```text
[reference] step 'dispatch': reads inputs.expansion_mode, but there is no input 'expansion_mode' (inputs: [])
[reference] step 'dispatch': reads inputs.period, but there is no input 'period' (inputs: [])
```

The list of inputs in each message is empty, because no inputs are defined in the outer playbook.

An inherited input with the same name as an input of the outer playbook is a `structure` issue:

```text
[structure] step 'plan', input 'expansion_mode': inherits input 'expansion_mode', which the playbook already has
```

The issue gives the step that inherits the input and the name that both inputs share.

## Expressions

An expression is a string of the form `${{ ... }}` that computes a value from the inputs.
It refers to a value by a dotted name that starts at `inputs`, such as `${{ inputs.horizon }}`.
`if`, any value in `with`, and any member in `select` can be an expression.

| Part | Written as |
| --- | --- |
| A comparison | `==`, `!=`, `<`, `<=`, `>`, and `>=`. |
| A combination | `&&`, `||`, and `!`, with brackets. |
| A literal | `'text'`, a number, `true`, `false`, and `null`. A `'` inside text is written `''`. |
| A function | `format('text {0}', value, ...)` and `case(condition, value, ..., default)`. |

The value of a whole expression has the type of its result, so `${{ inputs.horizon }}` is a number.
`&&`, `||`, and `!` return `true` or `false` and treat `false`, `0`, `''`, and `null` as false.

`format` returns its text with each `{n}` replaced by the value after the text at position `n`, counting from `0`.
`{{` and `}}` in the text stand for one brace.

`case` returns the value after the first condition that is `true`, or the last argument if no condition is `true`.
Each condition must be `true` or `false`, so write `inputs.segments != null`, not `inputs.segments`.
`playbook` evaluates only the conditions up to the first `true` one and only the value it returns.
Together with `format`, `case` chooses a setting from an input:

```yaml
with:
  aggregation:
    snapshot: ${{ case(inputs.segments != null, format('seg_{0}', inputs.segments), null) }}
```

With `segments` at `730`, `snapshot` is `'seg_730'`.
With `segments` at `null`, `snapshot` is `null`.

### Text with expressions

A value in `with` or a member in `select` can contain text and one or more expressions.
Its value is text, with the value of each expression written in its place:

```yaml
with:
  name: seg_${{ inputs.segments }}
  label: ${{ inputs.solver }}_${{ inputs.segments }}h
```

With `segments` at `730` and `solver` at `highs`, `name` is `'seg_730'` and `label` is `'highs_730h'`.
An expression inside text writes a boolean in lower case, as `true` or `false`.
An expression whose value is `null`, a mapping, or a list cannot be written into text and is an `inputs` issue.
To leave a setting `null` when an input is, write the whole setting with `case`, as in [Expressions](#expressions).
An expression that cannot be evaluated with the input values, such as one that orders a number against text, is an `inputs` issue.
`find_playbook_issues` returns the issue.
`execute_playbook` raises `PlaybookHasIssuesError` with it.
For step `cluster` with `if: ${{ inputs.n_hours > 'a' }}` and `n_hours` at `3`, the issue is:

```text
[inputs] step 'cluster': 3 > 'a' cannot be evaluated. `>` compares two numbers or two strings.
```

The issue gives the step whose expression `playbook` could not evaluate and the values it compared.

For an `if` with text around its expression, `parse_doc` raises `PlaybookLoadError`:

```text
invalid playbook: 1 validation error for PlaybookDoc
steps.0.block.if
  Value error, 'h_${{ inputs.n_hours }}' mixes an expression with other text. Write a condition as one whole `${{ ... }}` expression. [type=value_error, input_value='h_${{ inputs.n_hours }}', input_type=str]
    For further information visit https://errors.pydantic.dev/2.14/v/value_error
```

The location `steps.0.block.if` is the `if` of the first step.

An expression that refers to an input the playbook does not have is a `reference` issue:

```text
[reference] step 'cluster': reads inputs.n_hour, but there is no input 'n_hour' (inputs: ['horizon', 'n_hours'])
```

The message lists the inputs that the playbook has.

## Settings of a run

`apply_settings(playbook, settings)` returns a copy of `playbook` with the settings of one run merged into the `with` of its steps.
`settings` is a mapping from step id to the settings of that step.
`apply_settings` merges nested mappings key by key, so a run can add a setting inside a mapping that `with` already has.
A setting of the run replaces a value that is written out in place in `with`.
For a `playbook` step, the entry contains the settings of the nested playbook, by its own step ids.
`apply_settings` changes neither `playbook` nor `settings`.

These settings give the solver of step `dispatch` in [the inputs example](#inputs), saved as `cluster_and_dispatch.yaml`:

```yaml title="settings.yaml"
dispatch:
  optimize_config:
    solver_name: highs
```

```python
import yaml
from playbook.playbooks import Playbook, apply_settings
from playbook_library import library_catalogue

playbook = Playbook.from_yaml("cluster_and_dispatch.yaml", library_catalogue())

with open("settings.yaml") as file:
    settings = yaml.safe_load(file)
applied = apply_settings(playbook, settings)
print(applied.steps[1].with_)
```

```text
{'optimize_config': {'horizon_hours': '${{ inputs.horizon }}', 'overlap_hours': 24, 'solver_name': 'highs'}}
```

`solver_name` is beside the two settings that `with` sets.
The expression for `horizon_hours` is left for the run to evaluate.

`apply_settings` raises `PlaybookHasIssuesError`, with one `config` issue for each of these:

- a step id that the playbook does not have
- settings of a step that are not a mapping
- a setting that `with` sets through an expression
- a value that contains `${{`

For the settings `{"dispatch": {"optimize_config": {"horizon_hours": 48}}}`, the issue is:

```text
[config] step 'dispatch', setting 'optimize_config.horizon_hours': the playbook sets this to '${{ inputs.horizon }}', so a run cannot set it. Set the input 'horizon' instead
```

The issue gives the path to `horizon_hours` within the `with` of `dispatch` and names the input that sets it.
The settings `{"dispatch": {"optimize_config": {"overlap_hours": 48}}}` raise no issue, because `overlap_hours` is written out in place as `24`.

## Checking a playbook

`find_playbook_issues` checks a playbook against the inputs of one run.
It returns every problem it finds as a `PlaybookIssue`, which contains the step, input, or setting that the problem is about:

```python
from playbook.playbooks import find_playbook_issues, playbook_from_doc
from playbook_library import library_catalogue
from playbook_library.playbooks import library_playbooks

playbook = playbook_from_doc(library_playbooks()["capacity-expansion"], catalogue=library_catalogue())
for issue in find_playbook_issues(playbook, {"expansion_mode": "greenfield"}):
    print(issue)
```

```text
[inputs] playbook, input 'expansion_mode': 'greenfield' is not one of ['overnight', 'myopic', 'perfect']
```

The loop prints one issue, because `greenfield` is not one of the options of `expansion_mode`.

`find_playbook_issues` finds a misspelt setting in the same way.
With `n_hour: 3` in place of `n_hours: 3` in step `cluster` of [`cluster_and_expand.yaml`](#playbook-syntax), `find_playbook_issues(playbook, {})` reports:

```text
[config] step 'cluster', setting 'n_hour': there is no setting called 'n_hour'
```

The issue points at the setting `n_hour` in step `cluster`.

`find_playbook_issues(playbook, inputs)` returns a `list[PlaybookIssue]`.
When it finds no problem, the list is empty.
`raise_for_playbook_issues` raises `PlaybookHasIssuesError` instead, with the same list as its `issues` attribute.
The methods `Playbook.find_issues` and `Playbook.raise_for_issues` call these two functions.
`Playbook.run` checks the playbook against its inputs first and raises `PlaybookHasIssuesError` before any step runs.

A `PlaybookIssue` has these fields:

| Field | Value | Example |
| --- | --- | --- |
| `kind` | The check that failed. | `"config"` |
| `message` | What is wrong, in words. | `"there is no setting called 'n_hour'"` |
| `step_path` | The step, as ids from the outermost playbook inwards. It is empty for the playbook as a whole. | `("plan", "expansion_myopic")` |
| `input_path` | The input at fault, or `None`. | `("expansion_mode",)` |
| `setting_path` | Where in the settings of the step the problem is, or `None`. It is empty for the settings of a step as a whole. | `("optimize_config", "horizon_hours")` |

The `kind` of an issue is one of these checks:

| `kind` | Reported when |
| --- | --- |
| `structure` | Two steps share an `id`, an inherited input has the name of another input, or a playbook contains itself. |
| `reference` | An expression refers to an input that does not exist, or a nested playbook is given an input that is not defined in it. |
| `inputs` | An input value is unknown, missing, `null` where it cannot be, of the wrong type, or not one of its options. An expression cannot be evaluated with the input values. A `select` expression gives neither text nor a whole number. |
| `dims` | A step needs or selects a dimension that the data does not have at that point, a block receives a dimension it excludes, or a `select` fails another `dims` check listed under [`select`](#select). |
| `config` | The settings of a step do not fit the configuration of its block, or `apply_settings` cannot apply a setting that a run gives. |
| `environment` | The same environment is defined differently in two blocks. |

Without inputs, `find_playbook_issues(playbook)` runs only the checks that do not depend on the inputs: `structure`, `reference`, and the `dims` check of a `select` that reads a `coordinate` input of another dimension.
With inputs, it first works out which steps run and checks only those, so the settings of a step that does not run stay unchecked.
When `find_playbook_issues` finds a `structure` or a `reference` issue, it returns before the checks that need inputs.
For a playbook that contains itself, it returns only the issues about that nesting.

The `dims` check starts from the dimensions in `initial_data` and goes through the steps in the order they run, applying the dimensions that each step adds or removes.
A nested playbook is one step to the playbook around it and requires the dimensions that its own `initial_data` lists.
Its own steps are checked against those.
If `initial_data` lists a dimension that the starting data does not populate, the problem is found only when the block runs.

## Shipped playbooks

[Blocks and playbooks in `playbook-library`](library.md) describes the playbooks that Manta includes.

!!! info "See also"

    - [Playbook schema](schema.md): every definition of the JSON schema of a playbook document.
    - [playbook](api.md): the Python API, generated from the docstrings.
    - [Blocks, playbooks, and the catalogue](../../design/playbooks/blocks-and-playbooks.md): why a playbook is checked before it runs.
    - [Write and run a playbook](../../howto/write-and-run-a-playbook.md): the steps to write a playbook and run it.
