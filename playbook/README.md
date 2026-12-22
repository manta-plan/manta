<!--
SPDX-FileCopyrightText: Manta contributors

SPDX-License-Identifier: Apache-2.0
-->

# playbook

A **block** is one unit of work in an energy model workflow.
A **playbook** chains blocks together into something you can run.

Blocks are written in Python, and playbooks in YAML.
The environment a block needs is defined in the block, so one playbook can span environments that could never be installed side by side.
Each step runs in the environment of its block, and its result passes to the next step.

This package is the *framework*: what a block is, what a playbook is, and how to run one.
It ships no blocks and no playbooks of its own: the PyPSA blocks and playbooks are in [`playbook-library`](../playbook-library), which imports this package in the same way as a library of your own would.

## Orchestration

Running a block is a plain method call.
An orchestrator decides where and how those calls happen in production (e.g. in containers, under a scheduler, or through Prefect) and plugs in through the [`BlockRunner` protocol](#running-blocks-somewhere-else).
This package never imports Prefect, Docker, or the application that runs it, so you can write and test a block without any orchestration infrastructure.
For the same reason, the package can move to a repository of its own later.

## Layout

```text
src/playbook/
  blocks/          A block, and everything needed to describe one without running it
    core.py        RevisionRef, BlockDims, ConfigSchema, Block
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
That they pass without PyPSA, or any other modelling framework, is the proof that a block's own dependencies stay its own.

Running a block opens data records with `datarecord`, so a process that runs blocks installs `playbook[run]`.
One that only passes revisions along, such as an orchestrator or a web backend, installs plain `playbook`: everything outside `playbook.blocks.run` imports without datarecord.
<!-- --8<-- [end:docs-setup] -->

## A block and a playbook

A block is a subclass of `Block`, with its work in `run`:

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

A playbook is a YAML document in which blocks are listed by name:

```yaml
name: Shrink the model

initial_data:
  dims: [snapshot]

inputs:
  factor:
    type: integer
    default: 2

steps:
  - id: shrink
    block: shrink
    with:
      factor: ${{ inputs.factor }}
```

The Manta docs describe both in full:

- [Write and run a block](../docs/howto/write-and-run-a-block.md) shows how to declare, register, run, and test a block, then describe it in a catalogue.
- [Write and run a playbook](../docs/howto/write-and-run-a-playbook.md) shows how to write a playbook, check it, and run it from Python.
- [Playbook syntax](../docs/reference/playbook/syntax.md) lists every key of a playbook and every check that `playbook` makes before a run.
- [Blocks, playbooks, and the catalogue](../docs/design/playbooks/blocks-and-playbooks.md) gives the reasons for the design and its limits.

## Running blocks somewhere else

By default, `Playbook.run` runs every block in the current process, which suits tests and local use.
To run blocks anywhere else, such as in a container for each block, pass an object that implements the `BlockRunner` protocol of `playbook.playbooks`.
`execute_playbook` checks the playbook, works out which steps run, and passes each block to the runner in turn, with its settings evaluated.

## Testing your contribution
<!-- --8<-- [start:docs-testing] -->

```bash
uv run pytest                 # the whole suite
uv run ruff check src         # lint
uv run ruff format --check src
```

Tests live beside the code they cover, in `tests/` inside each subpackage, plus `playbook/tests/` for the boundaries the package as a whole has to keep: that nothing here imports an orchestration tool, that `blocks` never imports `playbooks`, and that passing revisions along never imports `datarecord`.
A single import can break any of them without another test failing, so each one has a test of its own.

The fake blocks the tests share are in `blocks/tests/fakes.py`, where each fake commits an empty revision labelled with its name, so `steps(result)` reads the lineage of a finished run as a record of which blocks ran and in what order.
Add fakes there rather than registering new ones in a test module: a block name can only be claimed once per process.

A pull request is expected to keep this suite green and to add tests for what it changes.
If you are adding a real block rather than a framework feature, it belongs in [`playbook-library`](https://github.com/manta-plan/manta/tree/main/playbook-library), which has its own suite and its own instructions.
<!-- --8<-- [end:docs-testing] -->
