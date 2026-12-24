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

The smallest playbook has a `name`, the dimensions of its starting data in `initial_data`, and a list of `steps`.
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

Each example on this page defines one playbook twice.
The two tabs give the same `Playbook`.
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
  Field required [type=missing, input_value={'name': 'Cluster and exp...t_capacity_expansion'}]}, input_type=dict]
    For further information visit https://errors.pydantic.dev/2.13/v/missing
stpes
  Extra inputs are not permitted [type=extra_forbidden, input_value=[{'id': 'cluster', 'block...ht_capacity_expansion'}], input_type=list]
    For further information visit https://errors.pydantic.dev/2.13/v/extra_forbidden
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
The web app shows a `description` that is not empty beside the playbook's `name`.

## `initial_data`

`initial_data` has one key, `dims`, which lists the dimensions of the starting data, such as `snapshot` or `period`.
When a document has no `initial_data`, `dims` is empty.
`find_playbook_issues` checks each step against these dimensions, unless you pass it the contents of the data record (see the [`dims` check](#checking-a-playbook)).

!!! note

    `initial_data` is what the playbook author states about the starting data record.
    The backend reads the dimensions from the data record instead, both when it checks a draft run and when it starts a run.
    `Playbook.run` and the `run-playbook` flow run currently check a playbook without reading the record, so they still need `initial_data`.
    We aim to drop it once they no longer do.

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
[dims.dim_missing] step 'expansion': needs the 'period' dimension, which the data does not have at this point. The data has 'snapshot'
```

The issue gives the missing dimension and the dimensions the data has before `expansion` runs.

## `inputs`

An input is a value that a user sets for one run.
`inputs` is a mapping from the name of each input to its declaration.
A name starts with a letter or an underscore and contains only letters, digits, and underscores.

Each declaration has a `type` and optionally a `description`, `required`, a `default`, and an [`if`](#if-of-an-input).

| `type` | Value | Other keys |
| --- | --- | --- |
| `string` | Text. | |
| `number` | A finite integer or float: not NaN or infinite. `true` and `false` are not numbers. | Optionally `minimum` and `maximum`, both inclusive. A value or `default` must lie within them. |
| `integer` | A whole number, such as `730`. `730.0`, `730.5`, `true` and `false` are not integers. | Optionally `minimum` and `maximum`, both whole numbers and inclusive. A value or `default` must lie within them. |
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
    For further information visit https://errors.pydantic.dev/2.13/v/value_error
```

The location `inputs.n_hours.number` is the declaration of the `number` input `n_hours`.

This playbook has two inputs: the number of hours that `time_partition` aggregates into one and the length of each rolling horizon dispatch window:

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
          name: hourly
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
                with_={"name": "hourly", "n_hours": "${{ inputs.n_hours }}"},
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
Each of these is an `inputs` issue, with the code in brackets:

- a name that the playbook does not declare (`inputs.unknown`)
- a required input without a value (`inputs.required`)
- `null` for an input with a default (`inputs.null`)
- a value of the wrong type, or a choice outside `options` (`inputs.invalid_value`)
- a value other than a mapping for a `dict` input (`inputs.not_a_dict`)

For the same playbook with the inputs `{"n_hours": "3"}`, `find_playbook_issues` reports:

```text
[inputs.invalid_value] playbook, input 'n_hours': '3' is not a number
```

The value `"3"` is text, so it does not fit `type: number`.
With the inputs `{"n_hours": None}`, `find_playbook_issues` reports:

```text
[inputs.null] playbook, input 'n_hours': cannot be null. Give it a value, or leave it out to use the default 3
```

`n_hours` has a default, so a run that leaves it out gets `3`.

### `if` of an input

`if` on an input is one whole [expression](#expressions) that reads other inputs of the same playbook.
When its value is false, `0`, `''`, or `null`, the run skips the input: the input is `null`, takes no default, and `playbook` drops a value that the run gives it.
`capacity-expansion` asks for `period` only when overnight expansion runs, because only that step selects a period:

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

With the inputs `{"expansion_mode": "myopic", "period": 2030}`, `plan` skips `period`, drops `2030`, and lists `period` in the `skipped_inputs` of the planned group.
`playbook` reports no issue, because a run form may still hold the value from before the user changed `expansion_mode`.

`playbook` decides each input after the inputs that its `if` reads.
An input whose `if` reads an input with an issue is not skipped, and an `if` that cannot be evaluated is an `inputs.if_unevaluatable` issue.
For an `if` that reads an input the playbook does not declare, or for two inputs whose `if`s read each other, `parse_doc` raises `PlaybookLoadError`.
An entry of a `dict` input cannot have an `if` of its own, so put the `if` on the `dict` input.

A step that runs and reads a skipped input is a `structure` issue.
With the `if` of `expansion_overnight` removed from `capacity-expansion` and the inputs `{"expansion_mode": "myopic"}`, `find_playbook_issues` reports:

```text
[structure.skipped_input_read] step 'expansion_overnight', input 'period': runs and reads input 'period', but the `if` of 'period' skips it with these input values. Give the step an `if` that is false whenever 'period' is skipped, or change the `if` of 'period'
```

An input that a nested playbook passes up with `inputs: inherit` keeps its `if`, unless that `if` reads an input that the `with` of the step sets.
The input then loses its `if`, and the step has a `structure.inherited_input_if` issue.

## `steps`

`steps` is a list of at least one step.
A step is one block, or one nested playbook, in a playbook.
Each step has exactly one of these keys:

| Key | What the step runs |
| --- | --- |
| [`block`](#block) | One block, by its registered name. |
| [`playbook`](#playbook) | Another playbook, as a group of its steps. |

Steps run in list order.
A revision is one version of the model data in a `datarecord` store.
Each step receives the revision of the last step above it that ran.
The first step receives the revision that the run starts from.
Each block writes its result as a new revision in the same store.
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
Two steps with the same `id` are a `structure.duplicate_step_id` issue.

In an issue, a step is written as its path of ids from the outermost playbook inwards, such as `plan/expansion_myopic`.

### `block`

`block` is the registered name of the block that the step runs, such as `time_partition`.
The [`with`](#with) of the step sets settings of the block.
A run can give the others.

### `playbook`

`playbook` is the name of another playbook, which runs in this step as a group of its own steps.
The loader looks the playbook up by this name.
With `Playbook.from_yaml`, the name is a file path relative to the file that contains the step.
`playbook` can also be a whole playbook document, written out in place.

On a `playbook` step, [`with`](#with) sets the inputs of the nested playbook.
An input in `with` that the nested playbook does not declare is a `reference` issue.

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
        type: string
        default: "2050"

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
    from playbook.playbooks.syntax import ChoiceInput, InitialDataDoc, StringInput
    from playbook_library import library_catalogue

    expansion = PlaybookDoc(
        name="Capacity expansion",
        initial_data=InitialDataDoc(dims=["period", "snapshot"]),
        inputs={
            "expansion_mode": ChoiceInput(
                type="choice", options=["overnight", "myopic", "perfect"], default="overnight"
            ),
            "period": StringInput(type="string", default="2050"),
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
The `if` of `dispatch` then refers to an input that does not exist:

```text
[reference.unknown_input] step 'dispatch': reads inputs.expansion_mode, but there is no input 'expansion_mode'. The playbook declares no inputs, so declare 'expansion_mode' under `inputs`
```

The message asks for a declaration, because the outer playbook declares no inputs.

An inherited input with the same name as an input of the outer playbook is a `structure` issue:

```text
[structure.inherited_input_taken] step 'plan', input 'expansion_mode': inherits input 'expansion_mode', which the playbook already has. Set 'expansion_mode' in the `with` of this step, or rename the input of the playbook
```

The issue gives the step that inherits the input and the name that both inputs share.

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
A run can give every other setting of the block, but cannot change a value that `with` sets.
A value that `with` sets through an expression follows an input, so a run sets that input instead.
[`apply_settings`](#settings-of-a-run) merges the settings of a run into `with`.

`find_playbook_issues` checks `with` against the JSON schema of the block's configuration, so it does not need to import the block.
It checks a Python value as the JSON it is written as, so in Python you can give a tuple for a list, a `datetime.date` for a date, or a `ConfigSchema` object for a group of settings.
The check finds wrong types, missing settings, unknown settings, and broken rules between settings.
For example, `time_partition` needs exactly one of `n_hours` and `segments`, and `rolling_horizon_dispatch` needs `overlap_hours` to be smaller than `horizon_hours`.
A rule counts a setting that is left out as its default.
A setting that does not fit is a `settings` issue, which contains the path to the setting.

### `if`

`if` is one whole [expression](#expressions), with no text around it.
When its value is false, `0`, `''`, or `null`, the step does not run.
The next step receives the revision that the skipped step would have received.
The [`expansion` example](#playbook) has an `if` on each step, so a run with `{"expansion_mode": "overnight"}` runs only `expansion_overnight`.

An `if` can refer only to inputs, so `playbook` works out which steps run from the inputs alone, before any step starts.
For why, see [Conditions](../../design/playbooks/blocks-and-playbooks.md#conditions).

### `select`

`select` is a mapping of dimension name to one member of that dimension.
It cuts the data that the step receives to that member and removes the dimension from it.
On a `playbook` step, the cut holds for every step of the nested playbook.
This allows you to run a block on one investment period or one scenario of the data.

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
Write `select` as an indented mapping, as above, when a member is an expression.
YAML cannot read `{period: ${{ inputs.period }}}` on one line, because the braces of the expression end the mapping.

The block receives the revision without each selected dimension and never sees the member.
In the example, `rolling_horizon_dispatch` receives a model without `period` and dispatches it as a model of one period.
`playbook` writes what the block commits back at the selected member and leaves the data at every other member as it was.
An attribute that is not indexed by any selected dimension has one value for every member, so a block that writes it changes it at every member.
A block that cannot run on a dimension declares it in its `excludes`, so a step running it must select one member of that dimension.
`overnight_capacity_expansion` excludes `period`.
A block that writes dimensions or properties, rather than attribute values, cannot run under any `select`, because `playbook` cannot write those back at one member.
`time_partition` is such a block: it writes the time aggregation as a property of `snapshot`, so run it on a step without `select`.

A `select` applies to its own step only.
When the step ends, the selected dimension is back in the data, with the block's results at the selected member.
So a later step without `select` works on every member again.
A later step can also select another member.

`find_playbook_issues` checks `select` as follows:

- A dimension in `select` must be in the data before the step, as a dimension that a block requires is. Otherwise it is a `dims` issue.
- A selected dimension is not in the data of the step, so a block on the step that requires it, or any step of a nested playbook that requires it, is a `dims` issue.
- A block that excludes a dimension the data of its step has is a `dims` issue, which asks you to select one member of that dimension on the step.
- A block that cannot run under a `select`, on a step that selects or inside a step or revision that selects, is a `dims` issue.
- A member whose expression has a value other than text or a whole number, such as `20.5`, is an `inputs` issue.
- A member that reads a `coordinate` input whose `dim` is another dimension is a `dims` issue at the input.
- With a data record, a member has to be a label of its dimension in the record, and so does the value of a `coordinate` input. A label that the record does not have, or one of another type such as `'2050'` for a whole number, is a `dims` issue. It is an issue of the input if an input gives the label, and otherwise of the step.
- With a data record, a label of a dimension that combines others, such as `snapshot`, is a `dims` issue. Name a label of `period` or `timestep` instead.
- A step can select again the member that the `playbook` step around it selects, or that the starting revision is narrowed to. Selecting another member of that dimension is a `dims` issue, and so is the same label of another type, such as `'2050'` inside a selection of `2050`.

With `period` at `2030` on a `playbook` step that nests `dispatch_one_period`, `find_playbook_issues` reports:

```text
[dims.member_conflict] step 'n/dispatch': selects 2050 of 'period', but it runs inside a selection of 2030. Select 2030, or leave 'period' out
```

The issue gives the nested step, its member, and the member that the step around it selects.
With `period` at `2050` on the `playbook` step, `find_playbook_issues` reports no issue.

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
An expression inside text writes `true` and `false` as `true` and `false`.
An expression whose value is `null`, a mapping, or a list cannot be written into text and is an `inputs` issue.
To leave a setting `null` when an input is, write the whole setting with `case`, as in [Expressions](#expressions).
An expression that cannot be evaluated with the input values, such as one that orders a number against text, is an `inputs` issue.
`find_playbook_issues` returns the issue.
`execute_playbook` raises `PlaybookHasIssuesError` with it.
For step `cluster` with `if: ${{ inputs.n_hours > 'a' }}` and `n_hours` at `3`, the issue is:

```text
[inputs.unevaluatable] step 'cluster': 3 > 'a' cannot be evaluated. `>` compares two numbers or two strings.
```

The issue gives the step whose expression `playbook` could not evaluate and the values it compared.

For an `if` with text around its expression, `parse_doc` raises `PlaybookLoadError`:

```text
invalid playbook: 1 validation error for PlaybookDoc
steps.0.block.if
  Value error, 'h_${{ inputs.n_hours }}' mixes an expression with other text. Write a condition as one whole `${{ ... }}` expression. [type=value_error, input_value='h_${{ inputs.n_hours }}', input_type=str]
    For further information visit https://errors.pydantic.dev/2.13/v/value_error
```

The location `steps.0.block.if` is the `if` of the first step.

An expression that refers to an input the playbook does not have is a `reference` issue:

```text
[reference.unknown_input] step 'cluster': reads inputs.n_hour, but there is no input 'n_hour'. Read one of 'n_hours', 'horizon'
```

The message lists the inputs that the playbook has.

## Settings of a run

`apply_settings(playbook, settings, fixed=None)` returns a copy of `playbook` with the settings of one run merged into the `with` of its steps.
It also returns a list with one `settings` issue for each value that it could not apply and left out of the copy.
`settings` is a mapping from the path of a block step to the settings of that step.
`apply_settings` merges nested mappings key by key, so a run can add a setting inside a mapping that `with` already has.
A run cannot change a value that `with` sets, whether it is written out in place or set through an expression.
The path of a step inside a nested playbook starts with the id of the `playbook` step, such as `plan/expansion`.
`apply_settings` changes neither `playbook` nor `settings`.

`fixed` holds the values that an instance of Manta fixes for every run, by setting path, such as `{("optimize_config", "solver_options", "threads"): 2}`.
`apply_settings` merges each into the `with` of every block step whose block has that setting, in nested playbooks too, before the settings of the run.
Neither a playbook nor a run can set a fixed value.
The backend fixes the solver threads under a CPU limit on the block containers, and refuses to start if a playbook it serves sets them in `with`.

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
applied, issues = apply_settings(playbook, settings)
print(applied.steps[1].with_)
```

```text
{'optimize_config': {'horizon_hours': '${{ inputs.horizon }}', 'overlap_hours': 24, 'solver_name': 'highs'}}
```

`solver_name` is beside the two settings that `with` sets.
The expression for `horizon_hours` is left for the run to evaluate.

`apply_settings` returns an issue for each of these:

| Code | Reported when |
| --- | --- |
| `settings.unknown_step` | A path that is not the path of a block step. |
| `settings.set_by_expression` | A setting that `with` sets through an expression. |
| `settings.written_out` | A setting that `with` writes out in place. |
| `settings.expression_given` | A value of the run that contains `${{`. |
| `settings.fixed_by_instance` | A setting of the run that `fixed` sets. |
| `settings.instance_conflict` | A value of `fixed` that `with` sets. |

For the settings `{"dispatch": {"optimize_config": {"horizon_hours": 48}}}`, the issue is:

```text
[settings.set_by_expression] step 'dispatch', setting 'optimize_config.horizon_hours': the playbook sets this setting through an expression, so a run cannot set it. Set the input 'horizon' instead
```

The issue gives the path to `horizon_hours` within the `with` of `dispatch` and names the input that sets it.
For the settings `{"dispatch": {"optimize_config": {"overlap_hours": 48}}}`, the issue is:

```text
[settings.written_out] step 'dispatch', setting 'optimize_config.overlap_hours': the playbook sets this setting, so a run cannot change it. Leave it out of the settings
```

`overlap_hours` is written out in place as `24`, so the playbook decides it.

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
[inputs.invalid_value] playbook, input 'expansion_mode': 'greenfield' is not one of ['overnight', 'myopic', 'perfect']
```

The loop prints one issue, because `greenfield` is not one of the options of `expansion_mode`.

`find_playbook_issues` finds a misspelt setting in the same way.
This playbook sets `mip_rel_gp` on `overnight_capacity_expansion`, which has a setting called `mip_rel_gap`:

=== "YAML"

    ```yaml title="cluster_and_expand.yaml"
    name: Cluster and expand

    initial_data:
      dims: [snapshot]

    steps:
      - id: cluster
        block: time_partition
        with:
          name: hourly
          n_hours: 3

      - id: expansion
        block: overnight_capacity_expansion
        with:
          aggregation:
            snapshot: hourly
          optimize_config:
            mip_rel_gp: 0.01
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
                id="cluster", block="time_partition", with_={"name": "hourly", "n_hours": 3}
            ),
            BlockStepDoc(
                id="expansion",
                block="overnight_capacity_expansion",
                with_={
                    "aggregation": {"snapshot": "hourly"},
                    "optimize_config": {"mip_rel_gp": 0.01},
                },
            ),
        ],
    )
    playbook = playbook_from_doc(doc, catalogue=library_catalogue())
    ```

With the playbook built as `Playbook.from_yaml("cluster_and_expand.yaml", library_catalogue())`, `find_playbook_issues(playbook, {})` reports:

```text
[settings.unknown_key] step 'expansion', setting 'optimize_config.mip_rel_gp': there is no setting called 'mip_rel_gp'. Check its spelling, or remove it
```

The issue points at the setting `mip_rel_gp` inside `optimize_config` of step `expansion`.

`find_playbook_issues(playbook, inputs)` returns a `list[PlaybookIssue]`.
When it finds no problem, the list is empty.
`raise_for_playbook_issues` raises `PlaybookHasIssuesError` instead, with the same list as its `issues` attribute.
The methods `Playbook.find_issues` and `Playbook.raise_for_issues` call these two functions.
`Playbook.run` checks the playbook against its inputs first and raises `PlaybookHasIssuesError` before any step runs.

A `PlaybookIssue` has these fields:

| Field | Value | Example |
| --- | --- | --- |
| `code` | The cause, as `<kind>.<name>`. It stays the same when the message changes. | `"settings.unknown_key"` |
| `kind` | The check that failed: the part of `code` before the dot. | `"settings"` |
| `message` | What is wrong, where, and what to write instead. | `"there is no setting called 'mip_rel_gp'. Check its spelling, or remove it"` |
| `step_path` | The step, as ids from the outermost playbook inwards. It is empty for the playbook as a whole. | `("plan", "expansion_myopic")` |
| `input_path` | The input at fault, or `None`. | `("expansion_mode",)` |
| `setting_path` | Where in the settings of the step the problem is, or `None`. It is empty for the settings of a step as a whole. | `("optimize_config", "horizon_hours")` |

The `kind` of an issue is one of these checks:

| `kind` | Reported when |
| --- | --- |
| `structure` | Two steps share an `id`, an inherited input has the name of another input or loses its `if`, a step that runs reads a skipped input, or a playbook contains itself. |
| `reference` | An expression refers to an input that does not exist, or a nested playbook is given an input it does not declare. |
| `inputs` | An input value is unknown, missing, `null` where it cannot be, of the wrong type, or not one of its options, an expression cannot be evaluated with the input values, or a `select` expression gives neither text nor a whole number. |
| `dims` | A step needs or selects a dimension that neither `initial_data` lists nor an earlier step adds, that an earlier step removed, or that a `select` removes from its data. A block receives a dimension it excludes, or runs under a `select` it cannot run under. A step selects another member than the step around it or the starting revision. A `select` or a `coordinate` input names a label that the data record does not have. |
| `settings` | The settings of a step do not fit what its block accepts (`settings.required`, `settings.unknown_key`, or `settings.invalid`), or `apply_settings` cannot apply a setting (see [Settings of a run](#settings-of-a-run)). With a data record, a setting names a property or a label that the step does not receive, or gives a new property a name that is taken. |
| `environment` | Two blocks describe the same environment differently. |

Without inputs, `find_playbook_issues(playbook)` runs only the `structure` and `reference` checks, because they do not depend on the inputs.
With inputs, it first works out which steps run and checks only those, so the settings of a step that does not run stay unchecked.
An input value with an issue takes the default of its input for the rest of the check, so one wrong value hides no other issue.
A step that reads an input with an issue and no default is left out of the check.
When `find_playbook_issues` finds a `structure` or a `reference` issue, it returns before the checks that need inputs.
For a playbook that contains itself, it returns only the issues about that nesting.

The `dims` check starts from the dimensions in `initial_data`, or from those that the data record has data for if you pass `record`. It goes through the steps in the order they run.
Each step requires some dimensions and can add or remove others for the steps after it.
A block can also exclude dimensions, which it must not receive.
A step's `select` removes each selected dimension from what the step receives, until the step ends.
A nested playbook is one step to the playbook around it.
Without `record`, it requires the dimensions that its own `initial_data` lists, and its own steps are checked against those.
With `record`, its own steps are checked against the dimensions that the step receives.
Without `record`, if `initial_data` lists a dimension that the starting data does not populate, the problem is found only when the block runs.

With `record`, `find_playbook_issues` also checks the names and labels in the playbook against your data record.
To read what it needs from a revision:

```python
from playbook.blocks import record_contents
from playbook.playbooks import coordinate_dims, find_playbook_issues

record = record_contents(revision, coordinate_dims(playbook))
issues = find_playbook_issues(playbook, inputs, record)
```

`coordinate_dims` returns the dimensions whose labels the playbook names, so no other labels are read.
A new property that a step creates, such as the `name` of a `time_partition` step, cannot have the name of its own dimension, of a dimension that its own combines, or of a property that its dimension already has.
For example, a new property of `snapshot` cannot be named `timestep`, but it can be named `bus`.

## Shipped playbooks

`playbook-library` ships two playbooks.
`playbook_library.playbooks.library_playbooks()` returns them as `PlaybookDoc` objects, keyed by the stem of each filename.
Each setting that neither its `with` nor a run sets takes the default of its block.

| Id | Name | Inputs | What it runs |
| --- | --- | --- | --- |
| [`capacity-expansion`](https://github.com/manta-plan/manta/blob/main/playbook-library/src/playbook_library/playbooks/capacity-expansion.yaml) | Long-term planning | `expansion_mode`: `overnight`, `myopic`, or `perfect`, with `overnight` as the default. `period`: a `coordinate` of `period`, with `2050` as the default, asked only when `expansion_mode` is `overnight`. `time_segments`: an `integer` from `1` to `1000`, with `730` as the default. | Aggregates the time series, then optimises capacities with one capacity expansion block, chosen by `expansion_mode`. Overnight expansion builds for the investment period `period`. |
| [`capacity-expansion-plus-dispatch`](https://github.com/manta-plan/manta/blob/main/playbook-library/src/playbook_library/playbooks/capacity-expansion-plus-dispatch.yaml) | Long term + short term planning | `expansion_mode`: `overnight`, `myopic`, or `perfect`, with `overnight` as the default. `dispatch_period`: a `coordinate` of `period`, with `2050` as the default. `solver_name`: `highs`, the only option and the default. `time_segments`: an `integer` from `1` to `1000`, with `730` as the default. | Aggregates the time series, then optimises capacities with the block that `expansion_mode` picks, and runs a rolling horizon dispatch of the investment period `dispatch_period`. |

Both playbooks set their aggregation in `with`.
Each capacity expansion block merges the buses by `country` and the assets by `technology_group`.
The `with` of each capacity expansion step also sets `optimize_config.solver_options`.
A run cannot change these values, because they are written out in place.

In `capacity-expansion`, with `time_segments` at its default of `730`, `time_partition` aggregates the time series into 730 segments in each investment period, kept as `seg_730`.
Each capacity expansion block solves by `seg_730`.

In `capacity-expansion-plus-dispatch`, the `with` of each optimisation step also sets `optimize_config.solver_name` to the `solver_name` input.
With `time_segments` at its default of `730`, `time_partition` aggregates the time series of each investment period into 730 segments and keeps the result as the time aggregation `seg_730`.
Each investment period needs at least as many snapshots as `time_segments`.
The expansion step that runs then solves by `seg_730`.
Its rolling horizon dispatch merges buses and assets the same way, but solves every hour of the one investment period that its `select` names, as [`select`](#select) describes:

```yaml
- id: dispatch
  block: rolling_horizon_dispatch
  select:
    period: ${{ inputs.dispatch_period }}
  with:
    optimize_config:
      solver_name: ${{ inputs.solver_name }}
      solver_options:
        solver: simplex
    aggregation:
      snapshot: null
      bus: country
      entity: technology_group
    preparation:
      load_shedding: {}
```

The dispatch runs in windows of 336 hours that overlap by 168 hours, the defaults of `rolling_horizon_dispatch`, and lets the solver shed load.
A run can set other windows in `optimize_config.horizon_hours` and `optimize_config.overlap_hours` of the step `dispatch`.
The `preparation` of each optimisation step changes the model after aggregation and before the solver runs.
Its `clip_p_max_pu` sets small time-varying availabilities to 0, as PyPSA-Eur does.
For the step `dispatch`, `preparation.load_shedding` lets the solver shed load at any bus with demand, at the `marginal_cost` it sets.
An empty mapping (`{}`) uses the default cost of 100,000 per MWh, and a step without `preparation.load_shedding` sheds no load.
Set `preparation.add_load_shedding` to `false` to switch off load shedding without clearing its settings.
It defaults to `true`, so existing playbooks that supply a mapping keep using it.
The result holds the shed load as `p_shed`, in MW for each bus and snapshot, and its cost as `marginal_cost_shed`, per MWh for each bus and investment period.
A dispatch of some investment periods keeps the costs stored for the others.
With the default inputs, the dispatch reads the revision narrowed to the 2050 investment period.
The overnight expansion step selects `${{ inputs.dispatch_period }}` as well, so it optimises capacities for the period that the dispatch runs.
In `capacity-expansion`, the overnight expansion step selects its `period` input in the same way.
The expansion step before the dispatch writes an optimised value for each capacity it optimises.
`rolling_horizon_dispatch` fixes each capacity that has such a value in the revision it receives.
For a capacity without an optimised value, the dispatch uses the capacity in the model.

The `initial_data` of both playbooks lists `period` and `snapshot`, because myopic and perfect foresight expansion need investment periods.
So both playbooks need a model with investment periods, a `country` bus property, and a `technology_group` asset property, such as `HRV-SVN-full-res`.

!!! info "See also"

    - [Playbook schema](schema.md): every definition of the JSON schema of a playbook document.
    - [playbook](api.md): the Python API, generated from the docstrings.
    - [Blocks, playbooks, and the catalogue](../../design/playbooks/blocks-and-playbooks.md): why a playbook is checked before it runs.
