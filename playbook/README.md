<!--
SPDX-FileCopyrightText: Manta contributors

SPDX-License-Identifier: Apache-2.0
-->

# playbook

A **block** is one unit of work in an energy model workflow.
A **playbook** chains blocks together into something you can run.

You write a block in Python and a playbook in YAML.
Each block declares the environment it needs, so one playbook can use blocks whose dependencies cannot be installed side by side.
Each step runs in the environment of its block and passes its result to the next step.

This package is the framework: it defines a block and a playbook, checks playbooks, and runs them.
It ships no blocks and no playbooks.
The ones Manta ships are in [`playbook-library`](../playbook-library), which imports this package as your own library would.

For the reasons behind the design, see [Blocks, playbooks, and the catalogue](../docs/explanation/playbooks/blocks-and-playbooks.md).
For every key of a playbook document, see [the playbook syntax](../docs/reference/playbook/syntax.md).

## What is deliberately not here

This package contains no orchestration.
Running a block is a plain method call.
Manta's `runner` package decides where and how those calls happen in production, through the `BlockRunner` protocol described under [Running a playbook](#running-a-playbook).
No module here imports Prefect, Docker, or Manta.
A test fails if one does.
You can therefore write and test a block without Manta's infrastructure.

## Layout

```text
src/playbook/
  blocks/            A block, and everything needed to describe one without running it
    core.py          RevisionRef, BlockDims, ConfigSchema, MantaBlock
    registry.py      Which blocks exist, and the catalogue that describes them
    environments.py  The environments blocks run in
    record_refs.py   Settings that name a property or coordinate of the data
    run.py           Running a block on its revisions (needs the `run` extra)
    run_one.py       Running a single block from the command line
    __main__.py      Printing the catalogue of one environment
  playbooks/         Blocks chained together
    syntax.py        The playbook document format, and its inputs
    playbook.py      What a playbook is: steps and nested playbooks
    yaml_io.py       Playbooks as documents: reading, writing, sending
    expressions.py   The `${{ ... }}` expressions, parsed and evaluated without eval
    inputs.py        Resolving the inputs a run is given against their declarations
    settings.py      Merging the settings a run gives into the `with` of each step
    planner.py       What a playbook will run with given inputs, without reading data
    issues.py        How a problem with a playbook is reported
    validation.py    Checking a playbook and its inputs before it runs
    schema.py        Writing playbook.schema.json for editors
    execution.py     Running a playbook, in-process or through a pluggable BlockRunner
```

`blocks` never imports `playbooks`, so a library of blocks depends on `playbook.blocks` alone.

## Getting started
<!-- --8<-- [start:docs-setup] -->

```bash
uv sync
uv run pytest
```

The tests need only this package and its `run` extra.
They pass without PyPSA or any other modelling framework, which shows that a block's dependencies stay its own.

Running a block opens `datarecord` stores, so a process that runs blocks installs `playbook[run]`.
A process that only passes revisions along, such as an orchestrator or a web backend, installs plain `playbook`: every module outside `playbook.blocks.run` imports without `datarecord`.
<!-- --8<-- [end:docs-setup] -->

## Writing a block

A block is a subclass of `MantaBlock` with its work in `run`:

```python
from datarecord import Revision

from playbook.blocks import BlockDims, ConfigSchema, MantaBlock


class ShrinkConfig(ConfigSchema):
    factor: int = 2
    """Number of snapshots to merge into one."""


class Shrink(MantaBlock[ShrinkConfig]):
    """Make the model smaller."""

    ENV = "pypsa"
    CONFIG = ShrinkConfig
    DIMS = BlockDims(requires=frozenset({"snapshot"}))

    def run(self, base: Revision) -> Revision: ...
```

`Shrink` runs in the `pypsa` environment, has one setting, and requires the `snapshot` dimension.
A block declares itself through these class attributes:

| Attribute | Meaning |
| --- | --- |
| `ENV` | The name of the environment the block needs. |
| `MANIFEST` | For a third-party block, the location of that environment. |
| `CONFIG` | The settings of the block (its configuration), as a subclass of `ConfigSchema`. |
| `DIMS` | The dimensions the block requires, adds, removes, and excludes, and whether it can run under a `select`. |

When Python defines a block class, `MantaBlock` checks that it sets `ENV` and `CONFIG` and raises `BlockDefinitionError` otherwise.

`run` receives the `datarecord` `Revision` to work on, commits its result as a new revision through `base.store`, and returns that revision.
A block never opens a store of its own.
`LocalBlockRunner` or `run_one` opens one `Workspace` before the block runs, shares it between every revision the run touches, and closes it afterwards.
Between processes, a revision travels as a `RevisionRef`: a `store` (a local directory or an `s3://` URL) and the `id` of one revision in it.

### Settings

A block refuses a setting it does not have, so a misspelt name raises an error instead of leaving the default in place.
The block's JSON schema states the same rule (`additionalProperties: false`), so a process that cannot import the block refuses the setting too.

Write a docstring under every setting: it is the setting's description, which a settings form shows as help.
The title of a setting is generated from its field name, so `marginal_cost` becomes "Marginal Cost".
Set `title` in the setting's `Field` where the generated title reads badly.
An attribute name between backticks in a title, such as "Clip `p_max_pu`", is shown as code.
A playbook still writes the setting by its field name.

### Running under a `select`

A step's [`select`](../docs/reference/playbook/syntax.md#select) narrows the revision to one member of each dimension it names, such as `{"period": "2050"}`.
The `RevisionRef` carries those members as its `selection`.
`run_block` in `playbook.blocks.run` passes `run` the revision without each selected dimension and writes what `run` commits through `base.store` back at the selected members.
A selection changes three things for the author of a block:

- `base.record` is a `datarecord` `Selection`, not a `Record`, so `run` cannot wrap it in a `WorkingRecord`.
- `run_block` writes a commit that holds every member of each selected dimension, such as a whole network written by the PyPSA tool, as it is.
  `run` must leave the other members of such a commit unchanged.
- A block that writes dimensions or properties sets `DIMS.selectable` to `False`, because `run_block` can write only attribute values back at the selected members.
  `run_block` refuses to run such a block on any selection.

A block lists in `DIMS.excludes` the dimensions it cannot run on.
`run_block` refuses to run it on data that has labels of one, so a step that runs the block selects one member of that dimension.

### Making a block findable

A playbook refers to a block by its registered name, often in a process that cannot import the block.
A playbook library therefore registers its blocks without importing them:

```python
# playbook_library/__init__.py
from playbook.blocks import register_lazy

register_lazy("shrink", "playbook_library.shrink:Shrink")
```

Importing the library makes the name `shrink` known.
`playbook` imports `Shrink` only where the block runs.
A process reads the libraries to import from the `MANTA_BLOCK_SOURCES` environment variable, a comma-separated list of module names, or takes them from a call to `load_block_sources([...])`.

A block in the same environment as the code that uses it can use the `@register("name")` decorator on its class instead.

## Writing a playbook

A playbook is a YAML document with a `name`, a list of `steps`, and optionally `initial_data` and `inputs`.
Its keys loosely follow the [workflow syntax of GitHub Actions](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax).
This playbook has one step for each of three ways to optimise capacities.
Its `expansion_mode` input sets which one runs:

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

With the inputs `{"expansion_mode": "myopic"}`, only `expansion_myopic` runs.

Steps run in list order.
Each step runs on the revision returned by the last step above it that ran.
The first step to run gets the revision the run starts from.
The format has no key that passes the revision of any other step to a step.

The table below shows what each key does.
Each key links to its rules and examples in [the playbook syntax](../docs/reference/playbook/syntax.md).

| Key | Meaning |
| --- | --- |
| [`initial_data`](../docs/reference/playbook/syntax.md#initial_data) | The dimensions the data has before the first step, in `dims`. |
| [`inputs`](../docs/reference/playbook/syntax.md#inputs) | The values a user can set for one run, each with a `type` and optionally a `description`, `required`, and a `default`. |
| [`id`](../docs/reference/playbook/syntax.md#id) | The name of a step, unique within its playbook. |
| [`block`](../docs/reference/playbook/syntax.md#block) | The registered name of the block that the step runs. |
| [`playbook`](../docs/reference/playbook/syntax.md#playbook) | Another playbook that the step runs as a group of steps, as a locator or written out in place. |
| [`with`](../docs/reference/playbook/syntax.md#with) | The settings of the step's block, or the inputs of its nested playbook. |
| [`if`](../docs/reference/playbook/syntax.md#if) | A condition on the inputs, which skips the step when it is false. |
| [`select`](../docs/reference/playbook/syntax.md#select) | One member of each dimension it names, which the step's data is narrowed to. |

A value in `with`, `if`, or `select` can be an [expression](../docs/reference/playbook/syntax.md#expressions) of the form `${{ ... }}`, which computes a value from the inputs.

To read a playbook from a file, call `Playbook.from_yaml(path)`.
To fetch playbooks from somewhere other than files, pass a loader of your own to `load_playbook(path, loader)`.
Both take a catalogue as their last argument, which describes the blocks that the process cannot import.
Both raise `PlaybookLoadError` for a document with a key the format does not have and for a document that nests itself.
For completion in your editor, point the YAML language server at `src/playbook/playbooks/playbook.schema.json`, as each shipped playbook does in a comment below its licence header.

A run can also give settings of a block by step id.
[`apply_settings(playbook, settings)`](../docs/reference/playbook/syntax.md#settings-of-a-run) merges them into the `with` of a copy of the playbook and refuses a setting that `with` sets through an expression.

## Checking a playbook

Before you run a playbook, check it against the inputs it will run with.
`find_playbook_issues` returns every problem at once, each with the step, input, or setting it is about:

```python
from playbook.playbooks import Playbook, find_playbook_issues
from playbook_library import library_catalogue

playbook = Playbook.from_yaml("expansion.yaml", library_catalogue())
for issue in find_playbook_issues(playbook, {"expansion_mode": "myopic"}):
    print(issue)
```

The example needs `playbook-library`, which ships the three blocks.
For the playbook above, saved as `expansion.yaml`, the loop prints:

```text
[dims] step 'expansion_myopic': needs the 'period' dimension, which the data does not have at this point (it has: ['snapshot'])
```

`myopic_capacity_expansion` requires a `period` dimension, which `initial_data` does not list.
With `{"expansion_mode": "greenfield"}`, the loop prints:

```text
[inputs] playbook, input 'expansion_mode': 'greenfield' is not one of ['overnight', 'myopic', 'perfect']
```

`greenfield` is not one of the options, so `find_playbook_issues` checks no step.

`find_playbook_issues` returns a `list[PlaybookIssue]`, which is empty when it finds no problem.
`raise_for_playbook_issues` raises `PlaybookHasIssuesError` instead, with the same list as its `issues` attribute.
`Playbook.find_issues` and `Playbook.raise_for_issues` are the same two checks as methods.

The `kind` of an issue is `structure`, `reference`, `inputs`, `dims`, `config`, or `environment`.
For what each kind reports and for the fields of a `PlaybookIssue`, see [Checking a playbook](../docs/reference/playbook/syntax.md#checking-a-playbook) in the playbook syntax.

Without inputs, `find_playbook_issues(playbook)` runs only the `structure` and `reference` checks, which do not depend on the inputs.
With inputs, it works out which steps run and checks only those, so the settings of a skipped step stay unchecked.

Where a block can be imported, its own configuration checks its settings.
Where it cannot, its JSON schema from a [catalogue](#describing-every-block-at-once) does, which finds wrong types, missing settings, and unknown settings.
A JSON schema cannot state a rule that a block writes in code, such as `time_partition` needing one of `n_hours` and `segments` but not both.
Where the block cannot be imported, the block enforces that rule only when it runs.

## Running a playbook

```python
result = playbook.run(revision, inputs)
```

`run` [checks](#checking-a-playbook) the playbook against `inputs` first and raises `PlaybookHasIssuesError` before any step runs if it finds a problem.
Otherwise each step runs in turn on the revision that the step above it returned.
`revision` and `result` are `RevisionRef`s.
A finished run is a chain of revisions in the store of `revision`.

By default every block runs in the current process, which suits tests and local use.
To run blocks anywhere else, pass a `BlockRunner` as `runner`:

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

`execute_playbook` checks and plans the playbook, then passes each block of the plan to the runner in turn, with its settings evaluated.
`step_path` contains the ids of the step from the outermost playbook inwards, such as `("plan", "expansion_myopic")`.
Manta's `runner` package implements this protocol as `PrefectBlockRunner`, which runs each block in the container image of its environment.

## Running one block

```bash
python -m playbook.blocks.run_one <block> --source <your library> \
    --revision '{"store": "<store>", "id": "<revision>"}' \
    [--config '<json>']
```

The command takes plain arguments and writes ordinary log output.
Its last line on stdout starts with `MANTA_BLOCK_RESULT` and contains the output revision as JSON.
Its exit code states whether the block succeeded.
These are all that a block and the process that drives it share, so this command is also the quickest way to try a block you are writing.

`--source` names the library that contains the block, because this package ships none.
Without `--source`, the command reads the libraries from `MANTA_BLOCK_SOURCES`.
Run the command inside the environment the block needs.
For the blocks Manta ships, run it with `pixi run -e pypsa` in [`playbook-library`](../playbook-library).

## Describing every block at once

No single environment can import every block, so each environment describes the blocks it can import:

```bash
python -m playbook.blocks <your library> > catalogue.json
```

Run this once per environment.
`merge_catalogues` then combines the results into the catalogue, the description of every block: names, settings as JSON schema, and dimensions.
With the catalogue, a process can offer the settings of a playbook and [check](#checking-a-playbook) a playbook against them without importing a block.

## The playbook schema

`src/playbook/playbooks/playbook.schema.json` is the JSON schema of a playbook document, for editors.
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

The tests of each layer are beside its code, in `src/playbook/blocks/tests/` and `src/playbook/playbooks/tests/`.
`src/playbook/tests/` tests three rules for the package as a whole: no module imports an orchestration tool, `blocks` never imports `playbooks`, and passing revisions along never imports `datarecord`.
One import can break any of these rules without a visible effect, so they are tested and not only written down.

The fake blocks that the tests share are in `src/playbook/blocks/tests/fakes.py`.
Each fake commits a revision labelled with its `label` setting, or with its class name if that is empty.
`steps(result)` therefore returns the labels of the blocks that ran in a finished run, in order.
Add a fake there instead of registering a new one in a test module, because a block name can be registered only once per process.

A pull request is expected to keep this suite passing and to add tests for what it changes.
A real block, as opposed to a framework feature, belongs in [`playbook-library`](https://github.com/manta-plan/manta/tree/main/playbook-library), which has its own suite and its own instructions.
<!-- --8<-- [end:docs-testing] -->

## Current limitations

[What this design costs](../docs/explanation/playbooks/blocks-and-playbooks.md#what-this-design-costs) gives the reasons for the limits on `if`, on settings, and on `initial_data`.

- Resource requirements (CPU, memory, walltime) are not modelled yet.
- `if` can refer only to inputs, not to the contents of the data.
- The settings of a step cannot refer to the revision of another step.
- `find_playbook_issues` does not check that a selected member is a label of its dimension in the data.
  That problem is found only when the step runs.
- A playbook has to declare `initial_data.dims`, because a `RevisionRef` does not describe the data it points at.
  If `initial_data.dims` lists a dimension that the starting data does not populate, a block finds the problem only when it runs.
