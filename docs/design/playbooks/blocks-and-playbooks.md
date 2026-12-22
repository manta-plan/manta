---
tags:
  - Modelling tool developers
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Blocks, playbooks, and the catalogue

Manta describes every block as data.
A process that cannot import a block can still build, check, and dispatch a playbook that uses it.
This page explains that decision and the rest of the design of the `playbook` package that follows from it.
It is for modelling tool developers who know Python.
It requires [The parts of Manta](../parts.md) and no knowledge of the platform beyond it.
[Playbooks and blocks](../../user-guide/playbooks.md) introduces the two terms from a modeller's side.
To write a block, follow [Write and run a block](../../howto/write-and-run-a-block.md).
For every key of a playbook, see the [playbook syntax](../../reference/playbook/syntax.md).

A block is one unit of work in an energy model workflow, such as aggregating a time series.
A playbook is blocks chained together into something you can run.
A step is one block, or one nested playbook, in a playbook.
The catalogue is the description of every block: its name, its settings as JSON schema, and its dimensions.

## Two subpackages

The `playbook` package has two subpackages.
`playbook.blocks` defines a block and everything needed to describe one without running it.
`playbook.playbooks` chains blocks into playbooks, checks them, and runs them.
Because `playbook.blocks` never imports `playbook.playbooks`, a block can depend on `playbook.blocks` alone.
[Architecture](../platform/architecture.md#the-packages-and-their-dependencies) lists the test that checks this rule.

## The block class

A block is a subclass of [`Block`](../../reference/playbook/api.md), with its work in a `run` method.
Everything else about a block is defined in its class attributes: its environment in `ENV`, its settings with their types and defaults (its configuration) in `CONFIG`, and its dimensions in `DIMS`.
Tools read these attributes without calling `run`.
A process can also read them from the catalogue, without importing the class at all.

`Block` checks a new subclass as soon as Python creates it.
A subclass that implements `run` has to set `ENV` and `CONFIG`.
A block class that leaves out `ENV` or `CONFIG` raises `BlockDefinitionError` when Python imports it, not partway through a run.

Each step gets a fresh instance of its block, with no state left from an earlier run.

## Revision references

A block's `run` method takes one saved state of the model (a data record revision) and returns a new one.
Between processes, Manta passes only a pointer to a revision (a revision reference), the `RevisionRef` class in `playbook.blocks`.
A revision reference contains the URL of a data record (a local directory or an `s3://` address) in its `store` field and the uuid of one revision in that data record, never the model itself.
It can also contain a selection: the member of each dimension that a step's `select` names.

Unlike a loaded model, a revision reference can pass between processes and machines.
It passes between them as plain JSON, `{"store": ..., "id": ...}`, with a `"selection"` key when the selection is not empty.
Each block writes its result as a new revision in the data record it read from, so the revisions of one data record are the history of a run.

## Dimensions

The dimensions that a block requires, adds, removes, and excludes, such as `snapshot` or `period`, are defined in the block.
To check a playbook, `playbook` starts from the dimensions defined by the playbook in `initial_data`.
It then applies the declarations of each step that runs with the given input values, in order, to work out which dimensions the data has before each step.
If a step needs a dimension that the data does not have at that point, `playbook` reports the problem, with the step's path, before anything runs.
A block excludes a dimension that it cannot run on, so a step that runs the block selects one member of that dimension with [`select`](../../reference/playbook/syntax.md#select).

Because this check uses only the declarations, it works for blocks that the checking process cannot import.
The starting dimensions have to be defined in the playbook, because `playbook` works out the dimensions without reading the data record.
The data record declares its dimensions in its schema, but a revision reference is only a pointer to it.
We aim to drop [`initial_data`](../../reference/playbook/syntax.md) once the backend can read the data record itself.

## Block names

A playbook refers to its blocks by name, as strings such as `time_partition`, because no single Python environment can import every block.

A playbook library registers each block with `register_lazy`, as a name and the location of its class, such as `playbook_library.time_partition:TimePartition`.
`playbook` reads no setting to find libraries, so the process that uses it names them.
[How a playbook library reaches Manta](environments.md#how-a-playbook-library-reaches-manta) explains how the backend does this.
Importing a library then makes every name known without importing a single block module.
Because no block module is imported, `playbook_library` imports in an environment with no PyPSA.
Its `dev` test environment has no PyPSA on purpose.
When its tests pass there, they show that a block's dependencies stay the block's own.

## The catalogue

A catalogue describes the blocks that one environment can import.
`python -m playbook.blocks <library>` prints the catalogue of one environment as JSON.
For each block, the catalogue has its name, environment, one-line summary, dimensions, and settings as JSON schema.
`merge_catalogues` merges the catalogues of several environments into one description of every block.

A catalogue has a `catalogue_version` integer, which a developer raises by hand when the catalogue's shape changes.
A process that reads a catalogue of an unfamiliar shape can then tell from this number, instead of misreading the catalogue.
Manta currently reads a catalogue without checking the number.

!!! note "Checking the catalogue version"

    We plan to have the backend [check `catalogue_version`](../../roadmap/what-manta-will-become.md#a-drawing-of-a-playbook) when it starts and refuse a catalogue whose shape it cannot read.

A playbook step contains a `BlockSpec`: a block's description from the catalogue, plus the class itself where it can be imported.
Building, checking, and dispatching a playbook need only the description.
Only running a block needs the class.
Asking for the class where it cannot be imported raises `BlockUnavailableError`, whose message states the environment the block needs.

`playbook-library` generates its catalogue in its `pypsa` environment and commits it as `catalogue.json`.
A test that runs in its `full` environment fails when the committed file no longer matches the blocks.
The backend reads this committed file instead of importing PyPSA and passes it to `runner` with every run.

## How results move between steps

The first step gets the revision reference that the run starts from.
Every later step gets the revision reference from the nearest step above it that ran.

```mermaid
flowchart LR
    initial(["Starting revision<br/>dims: bus, period, snapshot, …"]) --> cluster["Step cluster<br/>(time_partition)"]
    cluster --> expansion["Step expansion_overnight<br/>(overnight_capacity_expansion)"]
    expansion --> dispatch["Step dispatch<br/>(rolling_horizon_dispatch)"]
    classDef data fill:#E69F0033,stroke:#E69F00
    classDef block fill:#009E7333,stroke:#009E73
    class initial data
    class cluster,expansion,dispatch block
```

The diagram shows the steps of the `capacity-expansion-plus-dispatch` playbook that run when `expansion_mode` is `overnight`, with each step's id above its block.
`dispatch` gets the revision reference that `expansion_overnight` returned, which points at the optimised capacities to dispatch against.

A playbook has no other way to pass a result between steps.
It cannot pass the revision reference of one step into the settings of a later step.
We leave that out because most energy model studies run in a line.
A line of revisions covers them.

## The playbook format

The keys of a playbook loosely follow the [workflow syntax of GitHub Actions](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax).
We chose this over designing a YAML workflow syntax of our own from nothing, because many modelling tool developers have written a workflow already.
`inputs`, `steps`, `id`, `with`, `if`, and `${{ }}` expressions work in a playbook much as they do in a workflow.
If you have written a workflow, you can read a playbook.

The match is loose, because a playbook chains blocks and a workflow runs commands.
A playbook step has a `block` or a `playbook` key, where a workflow step has `uses` or `run`.
It can also narrow its data to one member of a dimension with `select`, which has no counterpart in a workflow step.
Neither `on` nor `jobs` exists in a playbook.
Its expressions can refer only to `inputs`.
GitHub Actions cannot run a playbook.

## Settings and inputs

A run can change a playbook in two ways: through an input, which is a value for the whole run, or through a setting of one step.
An input suits a value that switches steps on and off or that several steps share.
In `capacity-expansion-plus-dispatch`, the input `solver_name` sets the solver of every optimisation step.
[Settings of a run](../../reference/playbook/syntax.md#settings-of-a-run) lists which settings a run can give.

We rejected the alternative of letting a run reach a block only through inputs.
The author would then have to declare an input for every setting that any user might want to change.
Because all the settings of a block are already described in the catalogue, declaring them again as inputs adds nothing for the user.
Instead, the author writes in `with` only the values the playbook needs.
A run can replace those values and give every other setting of a block, except one that `with` sets from an input.

One block can appear twice in a playbook with different settings, because each step has its own id.
For example, `expansion_2030` and `expansion_2040` can be two steps of one block.

## Conditions

With an `if` condition, such as `${{ inputs.expansion_mode == 'myopic' }}`, a step runs only when the condition on the inputs is true.
The condition cannot refer to the data.

This restriction means a playbook can be checked before it runs: the input values alone set which steps run.
The cost is that a playbook cannot branch on the data, such as "run this step only if the network has more than 100 buses".
[Open questions](../../roadmap/open-questions.md#conditions-on-data) records whether that limit should stay.

`plan`, in `playbook.playbooks`, is the one function that works out which steps run and with which settings.
Because checking, dispatching, and reporting a run's steps all use `plan`, they always agree on which steps run.
A step that is switched off stays in the playbook.
The backend reports it as `SKIPPED` in the [steps of a run](../../reference/backend/rest-api.md).

## Playbooks inside playbooks

A step can be another playbook, given by name or written out in place, as the [`playbook` key](../../reference/playbook/syntax.md#playbook) describes.
A playbook written out in place suits a browser with no file system.

`playbook` finds a named playbook through a `PlaybookLoader`, an interface rather than a file path.
Manta currently has only a loader that reads files.
No shipped playbook nests another.
For a step that is a nested playbook, the backend currently reports the status `UNKNOWN`.

!!! note "Playbooks stored in Manta"

    We plan to [store playbooks in each project](../../roadmap/what-manta-will-become.md#playbooks-that-users-write), with a `PlaybookLoader` that reads them from Manta's own database.

## Checking a playbook

`find_playbook_issues` returns every problem it finds as one list and raises nothing.
Each issue names its step and, where one is at fault, the input or setting, so a user interface can mark the right field.

A process that cannot import a block checks its settings against the JSON schema in the catalogue.
The cost is that a JSON schema cannot express a rule that is defined in a block's code, so such a rule is checked only when the block runs.
[Checking a playbook](../../reference/playbook/syntax.md#checking-a-playbook) lists every check.
[Run lifecycle](../platform/run-lifecycle.md#where-a-playbook-is-checked) lists where each check runs in Manta.

## What this design costs

Three limits make it possible to check a playbook before it runs:

- A condition [cannot look at the data](#conditions).
- A playbook [cannot pass one step's result into another step's settings](#how-results-move-between-steps).
- A playbook [has to list its starting dimensions](#dimensions).

With these limits in view, you can judge whether a new block fits the model as it is or needs a change to `playbook`.
A block that needs only settings, the revision of the step above it, and declared dimensions fits.
A block whose output would determine which step runs next does not currently fit.
