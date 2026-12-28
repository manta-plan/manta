<!--
SPDX-FileCopyrightText: Manta contributors

SPDX-License-Identifier: Apache-2.0
-->

# playbook

A **block** is one unit of work in an energy model workflow.
A **playbook** chains blocks together into something you can run.

Blocks are written in Python, and playbooks in YAML.
Each block declares the environment it needs, so one playbook can span environments that could never be installed side by side.
Each step runs in the environment of its block, and its result passes to the next step.

This package is the *framework*: what a block is, what a playbook is, and how to run one.
It ships no blocks and no playbooks of its own.
The PyPSA blocks and playbooks live next door in [`playbook-library`](../playbook-library), which imports this package exactly the way your own library would.

## What is deliberately not here

**Nothing about orchestration.** Running a block is a plain method call.
The orchestrator that drives this package decides *where* and *how* those calls happen in production, such as in containers, under a scheduler or through Prefect.
It plugs in through the `BlockRunner` protocol described below.
Nothing in this package imports Prefect, Docker or the application that runs it, and nothing ever should.
So a modeller can write and test a block without any orchestration infrastructure.
It also lets this package move to its own repository later.

## Layout

```text
src/playbook/
  blocks/          A block, and everything needed to describe one without running it
    core.py        RevisionRef, BlockDims, ConfigSchema, Block
    record_refs.py Settings that name a property or a label of the data record
    settings_rules.py  Rules between the settings of a block
    registry.py    Which blocks exist, and the catalogue that describes them
    environments.py  The environments blocks run in
    run.py         Running a block on its revisions (needs the `run` extra)
    run_one.py     Running a single block from the command line
  playbooks/       Blocks chained together
    syntax.py      The playbook document format, and its inputs
    playbook.py    What a playbook is: steps and nested playbooks
    yaml_io.py     Playbooks as documents: reading, writing, sending
    expressions.py The `${{ ... }}` expressions, parsed and evaluated without eval
    inputs.py      Resolving the inputs a run is given against their declarations
    settings.py    Merging the settings a run gives into the `with` of each step
    planner.py     What a playbook will run with given inputs, without reading data
    issues.py      How a problem with a playbook is reported
    validation.py  Checking a playbook and its inputs before it runs
    schema.py      Writing playbook.schema.json for editors
    execution.py   Running a playbook, in-process or through a pluggable BlockRunner
```

`blocks` never imports `playbooks`.
A playbook library only depends on the half it needs.

## Getting started
<!-- --8<-- [start:docs-setup] -->

```bash
uv sync
uv run pytest
```

The tests need nothing installed beyond this package and its `run` extra.
That they pass without PyPSA — or any other modelling framework — is the proof that a block's own dependencies stay its own.

Running a block opens datarecord stores, so a process that runs blocks installs `playbook[run]`.
One that only passes revisions along, such as an orchestrator or a web backend, installs plain `playbook`: everything outside `playbook.blocks.run` imports without datarecord.
<!-- --8<-- [end:docs-setup] -->

## Writing a block

```python
from datarecord import Revision

from playbook.blocks import BlockDims, ConfigSchema, Block


class ShrinkConfig(ConfigSchema):
    factor: int = 2
    """Number of snapshots to merge into one."""


class Shrink(Block[ShrinkConfig]):
    """Make the model smaller."""

    ENV = "pypsa"
    CONFIG = ShrinkConfig
    DIMS = BlockDims(requires=frozenset({"snapshot"}))

    def run(self, base: Revision) -> Revision: ...
```

What a block declares:

| Declaration | Meaning |
| --- | --- |
| `ENV` | the named environment it needs |
| `MANIFEST` | for a third-party block, where to find that environment |
| `CONFIG` | its settings, as a pydantic model |
| `DIMS` | the dimensions it requires, adds, removes, and excludes, and whether it can run under a `select` |

`run` receives the datarecord `Revision` to work on, commits its result as a new revision through `base.store`, and returns that revision.
Every revision a block run touches shares one `Workspace`, opened by whatever runs the block (`LocalBlockRunner`, `run_one`) before the block runs and closed after it, so a block never opens a store of its own.

Between processes a revision travels as a `RevisionRef`: a `store` (a local directory or an `s3://` URL) and the `id` of one revision in it.
A `RevisionRef` can also carry a `selection`, the member of each dimension that a step's [`select`](#selecting-one-member) narrows it to, such as `{"period": 2050}`.
`run_block` in `playbook.blocks.run` cuts the revision to that selection before `run` receives it, so `run` sees no selected dimension.
What `run` commits through `base.store` lands at the selected members.
Under a selection, `base.record` is a datarecord `Selection`, not a `Record`, so `run` cannot wrap it in a `WorkingRecord`.
A commit that holds every member of each selected dimension, such as a whole network written by the PyPSA tool, is written as it is, so `run` must leave the other members unchanged.
A block lists in `DIMS.excludes` the dimensions it cannot run on, and `run_block` refuses to run it on data that has one.
A block that writes dimensions or properties sets `DIMS.selectable` to `False`, because the engine can write only attribute values back at the selected members, and `run_block` refuses to run it on any selection.

When Python defines a block class, `Block` checks that it sets `ENV` and `CONFIG`.

A block refuses a setting it does not have, so a misspelt name is an error rather than a silent fall back to the default.
The block's JSON schema says the same (`additionalProperties: false`), so a process that cannot import the block refuses the setting too.

In the block's JSON schema, a setting's title is generated from its field name, so `marginal_cost` becomes "Marginal Cost".
Set `title` in its `Field` where the generated title reads badly, and put an attribute name between backticks, such as "Clip `p_max_pu`", for a settings form to show as code.
The title is for display only: a playbook still writes the setting by its field name.
The docstring under a setting is its description, so a settings form can show it as help.
Write one for every setting.

### Settings that name part of the data record

A setting can name something that has to exist in the data record.
Mark it with the kind of name and its dimension, so that a check can compare it with the record and the web app can offer the names to choose from:

```python
from typing import Annotated

from playbook.blocks import ConfigSchema, CreatesProperty, RecordDimCoord, RecordProperty


class MergeConfig(ConfigSchema):
    group_by: Annotated[str, RecordProperty("bus")]
    """Property of `bus` to merge the buses by."""

    carriers: list[Annotated[str, RecordDimCoord("carrier")]] = []
    """Carriers to keep."""

    name: Annotated[str, CreatesProperty("bus")] = "merged"
    """Name of the bus property that the block adds."""
```

| Marker | The setting names |
| --- | --- |
| `RecordProperty(dim)` | a property that `dim` has in the record, or that an earlier step creates |
| `RecordDimCoord(dim)` | a label of `dim`, such as `H2` of `carrier` |
| `CreatesProperty(dim)` | a new property that the block adds to `dim`, which later steps can name |

`RecordDimCoord` cannot refer to a dimension that combines others, such as `snapshot`, so name a label of `period` or `timestep` instead.
A step that selects on a dimension does not receive it, so a setting that names part of that dimension has to stay empty on that step.
Without the contents of a data record, a check accepts any name.

### Making a block findable

A playbook names a block by name, in processes that often cannot import it.
So a playbook library announces its blocks without importing them:

```python
# playbook_library/__init__.py
from playbook.blocks import register_lazy

register_lazy("shrink", "playbook_library.shrink:Shrink")
```

The name becomes known everywhere; the import happens only where the block actually runs.
This package reads no setting to find block libraries: the process that uses it names them, with `load_block_sources([...])`, `known_catalogue([...])` or `known_playbooks([...])`.
`known_catalogue(libraries)` and `known_playbooks(libraries)` merge the committed `catalogue.json` and the `playbooks/` of each library, without importing a block.

Blocks that live in the same environment as the code using them can skip the indirection and use the `@register("name")` decorator on the class instead.

## Writing a playbook

A playbook is a YAML document with a `name`, a list of `steps`, and optionally `initial_data` and `inputs`.
`initial_data` lists the dimensions the data has before the first step, and `inputs` declares the values a user can set for a run.
Rather than design a new YAML syntax, we loosely follow the [workflow syntax of GitHub Actions](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax).
This playbook has one step for each of three ways to optimise capacities, and the `expansion_mode` input sets which one runs:

```yaml
name: expansion

initial_data:
  dims: [snapshot]

inputs:
  expansion_mode:
    type: choice
    options: [overnight, myopic, perfect]
    default: overnight

steps:
  - id: expansion_overnight
    block: overnight_capacity_expansion
    if: ${{ inputs.expansion_mode == 'overnight' }}

  - id: expansion_myopic
    block: myopic_capacity_expansion
    if: ${{ inputs.expansion_mode == 'myopic' }}

  - id: expansion_perfect
    block: perfect_capacity_expansion
    if: ${{ inputs.expansion_mode == 'perfect' }}
```

With `{"expansion_mode": "myopic"}` as inputs, only `expansion_myopic` runs.
Its block needs a `period` dimension, which `initial_data` does not list, so the [check](#checking-a-playbook) reports a `dims` issue before any step runs.

To read a playbook from a file, call `Playbook.from_yaml(path)`.
To fetch playbooks from somewhere other than files, pass a loader of your own to `load_playbook(path, loader)`.
A document with a key the format does not have is refused when it is read.
For completion in your editor, point the YAML language server at `playbooks/playbook.schema.json`, as each shipped playbook does in a comment below its licence header.
For every key, with an example in YAML and in Python, see [the playbook syntax](../docs/reference/playbook/syntax.md).

### Steps

Steps run in list order.
Each step has an `id`, unique within its playbook, and exactly one of these keys:

| Key | Value |
| --- | --- |
| `block` | The registered name of one block. |
| `playbook` | The locator of another playbook, or that playbook written out in place. |

Each step runs on the revision returned by the last step above it that ran.
The first step to run gets the revision the run starts from.
The format has no key to pass any other step's revision to a step.

### Inputs

An input is a value a user sets for one run.
Each input has a `type`, and optionally a `description`, `required`, and a `default`.
The `type` is `string`, `number`, `boolean`, `choice`, `coordinate`, `list`, or `dict`.
A `choice` input also lists its `options`, and a `coordinate` input names its dimension in `dim`.
A `list` input names the type of every entry in `items`, such as `items: {type: number}`.
A `dict` input declares each entry under `properties`, with its own type and default.
`required` is `false` unless the input sets it to `true`, and a required input has no `default` other than `null`.

Before any step runs, `playbook` checks the input values a run is given and fills in each missing one from its default.
An optional input without a default is `null` when the run leaves it out.
`playbook` refuses an unknown name and a required input without a value.
It also refuses `null` for an input with a default, a value of the wrong type, and a choice outside `options`.
A `coordinate` value is text or a whole number, and `playbook` passes it on as given: a date is ISO 8601 text.
Each entry of a `list` is checked against `items` in the same way, and an entry that does not fit is reported at its index.

### Expressions

An expression is a string of the form `${{ ... }}` that computes a value from the inputs.
Inside it, `inputs.<name>` is the value of an input, as in `${{ inputs.expansion_mode }}`.
The operators are `==`, `!=`, `<`, `<=`, `>`, and `>=` for comparison, and `&&`, `||`, and `!` for logic, with brackets for grouping.
Literals are `'text'`, numbers, `true`, `false`, and `null`.
`format('seg_{0}', inputs.segments)` returns the text with each `{n}` replaced by the value after the text at position `n`.
`case(inputs.segments != null, 'clustered', 'full')` returns the value after the first condition that is `true`, or the last argument if none is.

The value of a whole expression keeps its type, so `${{ inputs.n_hours }}` is a number, not a string.
A value in `with` or a member in `select` can also contain text and expressions, such as `seg_${{ inputs.segments }}`; its value is text.
An `if` is one whole expression, and `playbook` refuses an `if` with text around its expression.

### Settings with `with`

`with` sets a block's settings.
Each value, at any depth, is written in place, is an expression, or is text that contains expressions:

```yaml
  - id: dispatch
    block: rolling_horizon_dispatch
    with:
      optimize_config:
        horizon_hours: ${{ inputs.horizon }}
        overlap_hours: 24
```

Here `horizon_hours` takes the value of the `horizon` input, and `overlap_hours` is always 24.

A run gives settings of a block by step path, such as `plan/expansion` for a step of a nested playbook.
`apply_settings(playbook, settings)` merges these into the `with` of a copy of the playbook.
It returns the copy with a list of issues, one for each setting that it could not apply.
A run cannot change a value that `with` sets, whether it is written in place or set through an expression.
[Settings of a run](../docs/reference/playbook/syntax.md#settings-of-a-run) lists the issues with an example of each.

A run can also give `optimize_config.solver_name`, which `with` does not set.
To let one value reach several steps, declare an input and read it in `with`.

Each step has its own `id`, so `overnight_capacity_expansion` can appear as both `expansion_2030` and `expansion_2040`, each with its own settings.

### Conditions with `if`

`if` is an expression.
When it is false, `playbook` skips the step, and the next step runs on the revision the skipped step would have run on.

Currently `if` can only refer to inputs.
So `playbook` knows which steps run before any step runs, and can [check](#checking-a-playbook) a playbook up front.
The function `plan` alone decides which steps run, so a check of a playbook and its run always agree on them.

### Selecting one member

`select` narrows the revision a step receives to one member of each dimension it names:

```yaml
  - id: dispatch
    block: rolling_horizon_dispatch
    select:
      period: ${{ inputs.period }}
```

Here `dispatch` runs on the member of `period` that the `period` input gives.
A member is text or a whole number, written in place or from an expression.
The block receives the data without `period`, and the engine writes the block's results back at that member, leaving the other members as they were.
An attribute that is not indexed by `period` has one value for every member, so a block that writes it changes it at every member.
On a `playbook` step, `select` holds for every step of the nested playbook, none of which sees the selected dimension.
When the step ends, the selection ends with it, so the next step works on every member again.
A selected dimension must be in the data before the step, as for a dimension a block requires.

### Playbooks inside playbooks

In a `playbook` step, the steps of another playbook run as one group.
`with` sets the inputs of the nested playbook.
With `inputs: inherit`, every input of the nested playbook that `with` does not set becomes an input of the outer playbook:

```yaml
name: expand_and_dispatch

initial_data:
  dims: [snapshot]

steps:
  - id: plan
    playbook: expansion.yaml
    inputs: inherit

  - id: dispatch
    block: rolling_horizon_dispatch
    if: ${{ inputs.expansion_mode == 'overnight' }}
```

So `expand_and_dispatch` takes the `expansion_mode` input of `expansion.yaml`, and the `if` of `dispatch` can refer to it.
If the outer playbook already has an input of the same name as an inherited one, the check reports a `structure` issue.
`load_playbook` raises `PlaybookLoadError` for a playbook document that nests itself, directly or through another playbook.

## Checking a playbook

Before you run a playbook, check it against the inputs it will run with.
`find_playbook_issues` reports every problem at once, each with the step, input, or setting it is about:

```python
from playbook.playbooks import find_playbook_issues

for issue in find_playbook_issues(playbook, inputs):
    print(issue)
```

For the shipped `capacity-expansion` playbook with `{"expansion_mode": "greenfield"}`, the loop prints:

```text
[inputs.invalid_value] playbook, input 'expansion_mode': 'greenfield' is not one of ['overnight', 'myopic', 'perfect']
```

`greenfield` is not one of the options, so the remaining checks use the default of `expansion_mode`, which is `overnight`.

For a playbook whose `cluster` step sets `n_hour: 3` for `time_partition`, a misspelling of `n_hours`, the loop prints:

```text
[settings.unknown_key] step 'cluster', setting 'n_hour': there is no setting called 'n_hour'. Check its spelling, or remove it
```

The issue gives the path to the misspelt key within the step's `with`.

`find_playbook_issues` returns a `list[PlaybookIssue]`, empty when nothing is wrong.
`raise_for_playbook_issues` raises `PlaybookHasIssuesError` instead, carrying the same list.
`Playbook.find_issues` and `Playbook.raise_for_issues` do the same as methods.

[Checking a playbook](../docs/reference/playbook/syntax.md#checking-a-playbook) lists the fields of an issue and the kinds of check.

Without inputs, `find_playbook_issues(playbook)` runs only the `structure` and `reference` checks, which do not depend on the inputs.
With inputs, it plans the run and checks only the steps that will run, so it does not check the settings of a skipped step.

The `dims` check starts from the dimensions that `initial_data` lists.
If you also pass the contents of the data record, as `find_playbook_issues(playbook, inputs, record)`, the check starts from the dimensions of the record instead.
It then also checks each selected label, and each setting that [names part of the record](#settings-that-name-part-of-the-data-record).
Without the record, a `playbook` step needs the dimensions that the `initial_data` of its nested playbook lists.

The JSON schema of a block, which a [catalogue](#describing-every-block-at-once) also has, checks its settings.
It catches wrong types, missing settings, unknown settings, and broken rules between settings.

A block writes a rule between settings once, in the `json_schema_extra` of its settings model:

```python
class WindowConfig(ConfigSchema):
    model_config = ConfigDict(json_schema_extra={"x-less-than": {"overlap": "horizon"}})

    horizon: int = 336
    overlap: int = 168
```

`WindowConfig(horizon=100)` is refused with:

```
`overlap` must be smaller than `horizon`, but they are 168 and 100.
```

`x-at-most` also accepts equal values.
Any other rule is an entry of `allOf` with a `description`, which is the message a user reads.
`x-less-than` and `x-at-most` are keywords of this package, so a general JSON schema validator ignores them.
A settings model with a pydantic validator is refused as soon as it is defined, because a validator cannot be serialised to JSON.
Every group of settings within it has to be a `ConfigSchema` too.

## Running a playbook

```python
result = playbook.run(revision, inputs)
```

`run` [checks](#checking-a-playbook) the playbook against `inputs` first.
If anything is wrong, it raises `PlaybookHasIssuesError` before any step runs.
Otherwise each step runs in turn on the revision the step above it returned.
A finished run is therefore a chain of revisions in the store of the input revision.
`revision` and `result` are `RevisionRef`s.

By default every block runs in the current process, which is what tests and local use want.
To run blocks anywhere else, pass a `BlockRunner`:

```python
class BlockRunner(Protocol):
    def run_block(
        self,
        block: BlockSpec,
        *,
        step_path: tuple[str, ...],
        config: dict,
        revision: RevisionRef,
    ) -> RevisionRef: ...
```

`execute_playbook` checks and plans the playbook, then walks the plan and passes each block to the runner in turn, with its settings evaluated.
`step_path` is the step's ids from the outermost playbook inwards, such as `("plan", "expansion_myopic")`.
An orchestrator can implement this protocol to run each block in its own container, for example.
This package never learns how.

## Running one block

```bash
python -m playbook.blocks.run_one <block> --source <your library> \
    --revision '{"store": "<store>", "id": "<revision>"}' \
    [--config '<json>']
```

Plain arguments in, ordinary log output, and one final `PLAYBOOK_BLOCK_RESULT` line on stdout saying where the output revision landed; the exit code says whether the block succeeded.
This is the whole contract between a block and whatever drives it, and the quickest way to try a block you are writing.

`--source` names the library holding the block, since this package ships none itself; it is required.
Run it inside the environment the block needs.
For the PyPSA blocks, that is `pixi run -e pypsa` in [`playbook-library`](../playbook-library).

## Describing every block at once

No single environment can import every block, so each one describes what it can:

```bash
python -m playbook.blocks <your library> > catalogue.json
```

Run this once per environment.
`merge_catalogues` then combines the results into the catalogue, the description of every block in the system: names, settings as JSON schema, and dimensions.
With the catalogue, a process can offer a playbook's settings and [check](#checking-a-playbook) a playbook against them without importing a single block.

`playbooks/playbook.schema.json` is the JSON schema of a playbook document, for editors.
After you change the document format, regenerate it:

```bash
uv run python -m playbook.playbooks.schema
```

The command overwrites the file and prints nothing.
A test checks that the committed file matches the format.

## Testing your contribution
<!-- --8<-- [start:docs-testing] -->

```bash
uv run pytest                 # the whole suite
uv run ruff check src         # lint
uv run ruff format --check src
```

Tests live beside the code they cover, in `tests/` inside each layer, plus `playbook/tests/` for the boundaries the package as a whole has to keep: that nothing here imports an orchestration tool, that `blocks` never imports `playbooks`, and that passing revisions along never imports datarecord.
Breaking any of them is a one-line accident that nothing else would notice, which is why they are tested rather than only written down.

The fake blocks the tests share are in `blocks/tests/fakes.py` — each fake just commits an empty revision labelled with its name, so `steps(result)` reads the lineage of a finished run as a record of which blocks ran and in what order.
Add fakes there rather than registering new ones in a test module: a block name can only be claimed once per process.

A pull request is expected to keep this suite green and to add tests for what it changes.
If you are adding a real block rather than a framework feature, it belongs in [`playbook-library`](https://github.com/manta-plan/manta/tree/main/playbook-library), which has its own suite and its own instructions.
<!-- --8<-- [end:docs-testing] -->

## Current limitations

- Resource requirements (cpu, memory, walltime) are not modelled yet.
- `if` can only refer to inputs, not to the contents of the data.
- The settings of a step cannot refer to the revision of another step.
- Without the contents of the data record, `find_playbook_issues` does not check that a selected member is a label of its dimension in the data; a block finds that only when it runs.
- `initial_data.dims` has to be declared on a playbook, because a `RevisionRef` does not describe the data it points at.
  If `initial_data.dims` lists a dimension that the starting data does not populate, a check without the contents of the data record does not find the problem, so a block finds it when it runs.
