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
It requires no knowledge of the platform.
[Playbooks and blocks](../../user-guide/playbooks.md) introduces the two terms from a modeller's side.
To write a block, see the [`playbook` README](https://github.com/manta-plan/manta/blob/main/playbook/README.md).
For every key of a playbook, see the [playbook syntax](../../reference/playbook/syntax.md).

A block is one unit of work in an energy model workflow, such as aggregating a time series.
A playbook is blocks chained together into something you can run.
A step is one block, or one nested playbook, in a playbook.
The catalogue is the description of every block: its name, its settings as JSON schema, and its dimensions.

## Two layers

The `playbook` package has two layers.
`playbook.blocks` defines a block and everything needed to describe one without running it.
`playbook.playbooks` chains blocks into playbooks, checks them, and runs them.
Because the block layer never imports the playbook layer, a block can depend on the block layer alone.
[Architecture](../platform/architecture.md#the-packages-and-their-dependencies) lists the test that checks this rule.

## The block class

A block is a subclass of [`Block`](../../reference/playbook/api.md), with its work in a `run` method.
Everything else a block states about itself is a class attribute: its environment in `ENV`, its settings with their types and defaults (its [configuration](../../user-guide/how-a-project-works.md)) in `CONFIG`, and its dimensions in `DIMS`.
Tools read these attributes without calling `run`.
A process can also read them from the catalogue, without importing the class at all.

`Block` checks a new subclass as soon as Python creates it.
A subclass that implements `run` has to set `ENV` and `CONFIG`.
A block class that leaves out either raises `BlockDefinitionError` when Python imports it, not partway through a run.

Each step gets a fresh instance of its block, with no state left from an earlier run.

## Records

A block's `run` method takes one revision of the model and returns a new one.
Between processes, Manta passes only a pointer to a revision (a record), the `RevisionRef` class in `playbook.blocks`.
A record contains a store URL and the uuid of one revision in that store, never the model itself.
A record can also contain a selection: the member of each dimension that a step's `select` names.
The store is a local directory or an `s3://` address.

Unlike a loaded model, a record can pass between processes and machines.
It passes between them as plain JSON, `{"store": ..., "id": ...}`, with a `"selection"` key when the selection is not empty.
Each block writes its result as a new revision in the store it read from.
The revisions of one store are the history of a run.

## Dimensions

Each block declares the dimensions it requires, adds, removes, and excludes, such as `snapshot` or `period`.
To check a playbook, `playbook` starts from the dimensions that the data record has data for, or from those the playbook lists in `initial_data` when the process that checks it does not read the record.
It then applies the declarations of each step that runs with the given input values, in order, to work out which dimensions the data has before each step.
If a step needs a dimension that the data does not have at that point, `playbook` reports the problem, with the step's path, before anything runs.
A block excludes a dimension that it cannot run on, so a step that runs the block selects one member of that dimension with [`select`](../../reference/playbook/syntax.md#select).

Because this check uses only the declarations, it works for blocks that the checking process cannot import.
The backend reads the data record, so it finds a dimension without data before a run starts.
A playbook still has to list its starting dimensions, because the `run-playbook` flow run checks it again without reading the record.
In a check without the record, a dimension that the playbook lists but the record does not populate shows only when a block that needs it runs.
We aim to drop `initial_data`, as the [playbook syntax](../../reference/playbook/syntax.md#initial_data) states.

## Block names

A playbook refers to its blocks by name, as strings such as `time_partition`, because no single Python environment can import every block.

A playbook library registers each block with `register_lazy`, as a name and the location of its class, such as `playbook_library.time_partition:TimePartition`.
`playbook` reads no setting to find libraries, so the process that uses it names them.
The backend reads them from the `MANTA_BLOCK_SOURCES` environment variable at startup, and offers the blocks and playbooks of every library it names.
Importing a library then makes every name known without importing a single block module.
`playbook_library` therefore imports in an environment with no PyPSA.
Its `dev` test environment has no PyPSA on purpose.
When its tests pass there, they show that a block's dependencies stay the block's own.

## The catalogue

A catalogue describes the blocks that one environment can import.
`python -m playbook.blocks <library>` prints the catalogue of one environment as JSON.
For each block, the catalogue has its name, environment, one-line summary, dimensions, and settings as JSON schema.
`merge_catalogues` merges the catalogues of several environments into one description of every block.

A catalogue has a `catalogue_version` integer, which a developer raises by hand when the catalogue's shape changes.
A process that reads a catalogue of an unfamiliar shape can then tell from this number, instead of misreading it.
Manta currently reads a catalogue without checking the number.

!!! note "Checking the catalogue version"

    We plan to have the backend check `catalogue_version` when it starts and refuse a catalogue whose shape it cannot read, as [What Manta will become](../../roadmap/what-manta-will-become.md#a-drawing-of-a-playbook) describes.

A playbook step contains a `BlockSpec`: a block's description from the catalogue, plus the class itself where it can be imported.
Building, checking, and dispatching a playbook need only the description.
Only running a block needs the class.
Asking for the class where it cannot be imported raises `BlockUnavailableError`, whose message states the environment the block needs.

`playbook-library` generates its catalogue in its `pypsa` environment and commits it as `catalogue.json`.
A test that runs in its `full` environment fails when the committed file no longer matches the blocks.
The backend reads this committed file instead of importing PyPSA and passes it to `runner` with every run.

## How results move between steps

The first step gets the record that the run starts from.
Every later step gets the record from the nearest step above it that ran.

```mermaid
flowchart LR
    initial(["Input record<br/>dims: bus, period, snapshot, …"]) --> cluster["cluster<br/>(time_partition)"]
    cluster --> expansion["expansion_overnight<br/>(overnight_capacity_expansion)"]
    expansion --> dispatch["dispatch<br/>(rolling_horizon_dispatch)"]
```

The diagram shows the steps of the `capacity-expansion-plus-dispatch` playbook that run when `expansion_mode` is `overnight`, with each step's id above its block.
`dispatch` gets the record that `expansion_overnight` returned, which points at the optimised capacities to dispatch against.

A playbook has no other way to pass a result between steps.
It cannot pass the record of one step into the settings of a later step.
We leave that out because most energy model studies run in a line.
A line of records covers them.

## The playbook format

The keys of a playbook loosely follow the [workflow syntax of GitHub Actions](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax).
We chose this over designing a YAML workflow syntax of our own from nothing.
`inputs`, `steps`, `id`, `with`, `if`, and `${{ }}` expressions work in a playbook much as they do in a workflow.
If you have written a workflow, you can read a playbook.

The match is loose, because a playbook chains blocks and a workflow runs commands.
A playbook step has a `block` or a `playbook` key, where a workflow step has `uses` or `run`.
It can also narrow its data to one member of a dimension with `select`, which has no counterpart in a workflow step.
A playbook has no `on` and no `jobs`.
Its expressions can refer only to `inputs`.
A playbook is not a workflow: GitHub Actions cannot run one.

## Settings and inputs

The author of a playbook sets a setting in a step's `with`.
A run can give every other setting of the block.
A setting in `with` is a value written in place, an expression that refers to an input, or text that contains such expressions.
A run gives its settings by step path.
[`apply_settings`](../../reference/playbook/syntax.md#settings-of-a-run) merges them into the `with` of each step before `playbook` checks the playbook.
A run cannot change a setting that `with` sets.
Where `with` sets it through an expression, a user changes the input instead, which sets that value for the whole run.

An input is a value that a user sets once for a whole run, with a type and an optional default.
A step's `with` and `if` refer to an input through a `${{ inputs.<name> }}` expression.
Through `if`, one input can switch steps on and off, so the same playbook can run a different kind of analysis.
One input can also set the same value on several steps.
In `capacity-expansion-plus-dispatch`, the input `solver_name` sets the solver of every optimisation step.

We rejected the alternative of letting a run reach a block only through inputs.
The author would then have to declare an input for every setting that any user might want to change.
Because a block already describes all its settings in the catalogue, declaring them again as inputs adds nothing for the user.
Instead, the author writes in `with` only the values the playbook needs.
A user keeps access to every other setting of a block.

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
The backend's `GET /v1/runs/{run_uuid}/steps` route reports it as `SKIPPED`.

## Playbooks inside playbooks

A step can be another playbook.
In YAML, the step's `playbook` key contains either a locator, `playbook: <locator>`, or the whole playbook written out in place.
A playbook written out in place suits a browser with no file system.

The step's `with` sets the inner playbook's inputs.
With `inputs: inherit`, each input of the inner playbook that `with` does not set becomes an input of the outer playbook.
When `playbook` checks a playbook, it checks the nested playbooks too.
It reports a problem inside one with the full path of step ids.
`playbook` refuses to read a playbook document that nests itself, directly or through another playbook, because a run of such a document would loop for ever.

`playbook` reads a locator through a `PlaybookLoader`, an interface rather than a file path.
Manta currently has only a loader that reads files.
No shipped playbook nests another.
For a step that is a nested playbook, `GET /v1/runs/{run_uuid}/steps` currently reports the status `UNKNOWN`.

!!! note "Playbooks stored in Manta"

    We plan to store playbooks in each project, with a `PlaybookLoader` that reads a locator from Manta's own database, as [What Manta will become](../../roadmap/what-manta-will-become.md#playbooks-that-users-write) describes.

## Checking a playbook

`find_playbook_issues` returns the problems it finds with a playbook as one list and raises nothing.
Each issue has the path of its step and, where one is at fault, the path of the input or setting.
A user interface can then mark the right step and the right field.
For each kind of check, see the [playbook syntax](../../reference/playbook/syntax.md#checking-a-playbook).

When `find_playbook_issues` gets no input values, it runs only the checks that hold for any values, such as step ids that clash or an expression that refers to an input that does not exist.
Every other check depends on which steps run, which in turn depend on the input values.

`playbook` checks the settings of a block against the JSON schema of its configuration, whether or not the block can be imported.
This check catches wrong types, missing or unknown settings, and broken rules between settings.
For example, `rolling_horizon_dispatch` needs `overlap_hours` to be smaller than `horizon_hours`.
A block states such a rule once, in its JSON schema, so a process without PyPSA can check it too.
Standard JSON Schema cannot compare two settings, so `playbook` adds its own keywords for that, `x-less-than` and `x-at-most`.
A setting can also name a part of the data record, such as the property of `bus` to merge the buses by.
`playbook` checks such a name against the record, or against the properties that an earlier step creates, when it gets the contents of the record.
Any other check that needs the data, such as whether `horizon_hours` is a whole number of snapshots, waits until the block runs.
[Run lifecycle](../platform/run-lifecycle.md#where-a-playbook-is-checked) lists where each check runs.

## What this design costs

The design gives up three things for checking before a run:

- A condition cannot look at the data.
- A playbook cannot pass one step's result into another step's settings.
- A playbook lists the dimensions of its starting data in `initial_data`, because a check in a process that does not read the data record needs them.

With these limits in view, you can judge whether a new block fits the model as it is or needs a change to `playbook`.
A block that needs only settings, the record of the step above it, and declared dimensions fits.
A block that has to decide from the data which step runs next does not currently fit.
