<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 488: Declare a playbook's inputs in the GitHub Actions syntax, and keep a run's inputs and step settings apart

| ADR        | 488                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status     | Implemented in [#381](https://github.com/manta-plan/manta/pull/381), [#551](https://github.com/manta-plan/manta/pull/551), [#556](https://github.com/manta-plan/manta/pull/556), [#561](https://github.com/manta-plan/manta/pull/561), [#564](https://github.com/manta-plan/manta/pull/564), and [#565](https://github.com/manta-plan/manta/pull/565), 3 December 2026                             |
| Decided in | _To be filled in by the author: the issue, meeting or PR where this was decided._                                                                                                                                                                                                                                                                                                               |

> [!NOTE]
> This ADR was drafted with AI assistance.
> The author reviews it, and writes the intent and the "Decided in" row in their own words.

## Context

A playbook is a chain of steps, and each step runs a block or another playbook.
One playbook serves several studies, so a user sets two things for each run: which steps run, and the settings of each block.
Four constraints shape how a playbook and a run state those two things.

- **Three people set values.**
  The author of a block describes its settings in the catalogue.
  The author of a playbook fixes some of those settings, and chooses the values that a user sets once for a whole run.
  The user sets every other setting for one run.
  The format has to show which of the three sets each value.
- **Manta checks a run before it starts.**
  A run can take hours, so Manta reports every problem with it before any block starts.
  The steps that run, and the settings of each, therefore follow from values that are known before the run.
- **Three services read a playbook.**
  The backend, the runner, and the web app each need to know which steps a run leaves out.
  Two services that work that out separately can disagree.
- **A user repeats a run.**
  A user starts a second run with one value changed.
  Manta therefore has to tell the values that the user gave apart from the values that the playbook sets.

## Decision

A playbook follows the [workflow syntax of GitHub Actions](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax), and a run gives the values of its inputs apart from the settings of its steps.
The decision has eight parts:

1. A playbook declares its `inputs`, each with a type, and optionally a default and a description.
   A user sets an input once for a whole run.
2. The `with` of a step sets settings of its block.
   Each value is written out in place, or is a `${{ }}` expression that refers to an input.
3. The `if` of a step is an expression, and the step runs only when the expression is true.
   An expression refers only to inputs.
4. A step that runs a nested playbook sets the inputs of that playbook in `with`, or passes them up to the outer playbook with `inputs: inherit`.
5. A run gives settings by step, for any setting that the block describes in the catalogue.
   A run can replace a value that `with` writes out, but not a value that `with` sets through an expression.
6. A run gives `inputs` and `settings` as two mappings, in the `playbook` package, the REST API, and the web app.
7. Only the `playbook` package evaluates an expression.
   The backend and the runner call the package, and the web app asks the backend which steps a run leaves out.
8. The backend stores the inputs and settings of a run as the caller sent them.

Other options were considered:

- **A syntax of Manta's own.**
  The workflow syntax already has declared inputs, conditions, and references to values, and it is in wide use.
  Anyone who has written a workflow can read a playbook.
- **A `globals` section in a settings document.**
  In this option, a settings document apart from the playbook has one section for each step, and a `globals` section that every step can read.
  A step has a `when` condition that compares one of those settings with one value.
  The playbook then declares none of the values that it reads, so their names, types, and defaults are known only from the conditions and the settings document.
  A condition cannot combine two values, and the author cannot fix a setting of a step in the playbook.
- **A run that reaches a block only through inputs.**
  The author then declares an input for every setting that a user might change, although the catalogue already describes each setting.
- **A run that replaces any value in `with`.**
  A value that `with` sets through an expression follows an input, which sets it for the whole run.
  A step that replaces it disagrees with the other steps that read the same input.
- **A run that replaces no value in `with`.**
  The author then declares an input for each written-out value that a user may change.
- **An `if` that refers to the data.**
  The steps that run are then known only during the run, so Manta cannot check a run before it starts.
  [Open questions](../../explanation/open-questions.md#conditions-on-data) asks whether that limit should stay.
- **The inputs of a nested playbook under its step in the run.**
  A caller then has to know how a playbook is nested to set an input.
  With `inputs: inherit`, a run has one set of inputs.
- **One `config` mapping for a run, with the inputs under a reserved key.**
  A step with the id `inputs` clashes with that key, and every caller has to know which keys are steps.
- **A second evaluator in the web app.**
  The web app could then show which steps run without a request.
  Manta would have two evaluators, in Python and in TypeScript, and wherever they differ the web app shows steps that the run does not run.
- **The inputs and settings of a run read from Prefect.**
  Prefect has the playbook document with the settings already merged, so the backend cannot tell what the caller sent from what the playbook sets.
- **The resolved settings stored for a run.**
  The resolved settings are what each block receives.
  They include the values that `with` sets through an expression, so the backend refuses them for a new run.
- **The settings of a run in place of the default settings.**
  A caller that changes one setting then has to send every default again.

## Design

```text
playbook-library                web app
  playbooks, default settings     │  inputs, settings
  catalogue                       ▼
        └──────────────────▶  backend  ── playbook document, inputs ──▶  runner
                                 │                                          │
                                 └────────── `playbook` package ────────────┘
```

### The `playbook` package

[Playbook syntax](../../reference/playbook/syntax.md) is the reference for the format, and [Blocks, playbooks and the catalogue](../../explanation/blocks-and-playbooks.md) explains it.
The package has one function for each thing that a caller does with a playbook and the values of a run:

- `effective_inputs` returns the inputs of a playbook, with those that its nested playbooks pass up.
- `apply_settings` returns a copy of a playbook with the settings of a run merged into the `with` of its steps.
- `find_playbook_issues` returns every problem with a playbook and a set of input values, and raises nothing.
- `plan` returns the steps that run and the settings of each, with every expression evaluated.

Checking a run, dispatching it, and reporting its steps all use `plan`, so they cannot disagree.

### The playbook library

`playbook-library` ships each playbook as a YAML document.
It can ship default settings for a playbook under `configs/`, by step id.
The default settings are the settings that every run of that playbook starts from.

### The backend

```text
web app                                          backend
  GET  /v1/playbooks/{playbook_name}           ──▶  inputs, default_settings, doc, blocks
  POST /v1/playbooks/{playbook_name}/validate  ──▶  issues, skipped_steps, resolved_settings
  POST /v1/runs                                ──▶  merges, checks, starts the run, stores the request
```

**The playbook detail.**
`GET /v1/playbooks/{playbook_name}` returns four things:

- `inputs` has the type, default, and description of each input, by input name, and the options of a choice.
- `default_settings` has the default settings of the playbook, by step id.
- `doc` is the playbook as written, with each nested playbook written out in place and no expression evaluated.
- `blocks` has the summary and the settings schema of each block that a step runs, by block name.

**Inputs and settings.**
`POST /v1/runs` and `POST /v1/playbooks/{playbook_name}/validate` take the same two mappings.
`inputs` is by input name, and an input that it leaves out takes its default.
`settings` is by step path.
A step path is the id of a step after the ids of the nested playbook steps that contain it, joined with `/`.
Examples are `dispatch` and `plan/expansion_myopic`.
The backend refuses a key that these requests do not have with HTTP 422, so a misspelt key cannot start a run with the defaults.

**Merging.**
For each step, the backend merges the default settings of the playbook into `with`, and then the settings of the run, both with [`apply_settings`](../../reference/playbook/syntax.md#settings-of-a-run).
Nested mappings merge key by key.
A setting replaces a value that `with` writes out.
For a value that contains an expression, `apply_settings` returns a `config` issue that names the input to set instead.

**The plan.**
The validation endpoint returns every issue that it finds.
When it finds none, it also returns `skipped_steps` and `resolved_settings`.
`skipped_steps` has the path of each step whose `if` is false.
`resolved_settings` has the settings that each remaining block step receives, by step path, with every expression evaluated.
Both are `null` when there is an issue.

**The stored run.**
The `runs` table has the JSONB columns `inputs` and `settings`, with the two mappings as the request gave them.
`GET /v1/runs/{run_uuid}` and the list of runs return both, and a caller can post them again to repeat the run.
An input that is not in the stored `inputs` took its default.
The status of a run, and the record that it starts from, come from Prefect.

### The runner

The backend starts a `run-playbook` flow run with the playbook document, in which the settings are merged, and with the input values.
`execute_playbook` checks the playbook again and evaluates its expressions with those values, before any block starts.
[The lifecycle of a run](../../explanation/run-lifecycle.md) describes these steps in the order a run meets them.

### The web app

The web app builds a form from `inputs`, and shows the top-level steps of `doc`.
When a user changes an input, the web app posts the inputs to the validation endpoint and hides the steps in `skipped_steps`.
When the answer has no plan, it shows every step and lists the issues.
A step that runs a nested playbook appears as one step with no settings form.
Each input starts at its default, and the web app sends them all.
The run therefore states what it used, even after the defaults of the playbook change.

In the settings form, a setting that the user resets shows the default of its block.
The backend would merge the default of the playbook back in, so the web app sends the default of the block for that setting.

## Consequences

A playbook author can write any `if` condition over the inputs, and a new operator in an expression needs no change in the web app.
One input can switch steps on and off, and can set the same value on several steps, such as the solver of every optimisation.
A user can change a value that the playbook writes out, such as a solver option, without the author declaring an input for it.
A caller can repeat a run by posting its stored inputs and settings.

A playbook cannot branch on the data.
A playbook is also not a workflow: it has no `on` and no `jobs`, and GitHub Actions cannot run one.

The web app needs a request to tell which steps a run leaves out.
While the inputs have an issue, it cannot tell, and shows every step.

The stored inputs and settings are what the caller sent, not what each block received.
If the defaults of a playbook change, a run that left a value out does not state the value it used.
A caller that needs that record sends every value, as the web app does for the inputs.

A caller cannot remove a default setting of the playbook.
To get the default of the block, it sends that default, as the web app does for a setting that the user resets.

The web app shows no step inside a nested playbook, so a user cannot set the settings of such a step there.
The API takes those settings by step path, so showing the steps needs no change to these requests.

The default settings under `configs/` hold for the MVP.
They fit one model, and [#464](https://github.com/manta-plan/manta/issues/464) tracks their removal.

Storing the request on the `runs` row is worth revisiting once Manta stores playbooks in its database.
A run can then refer to a stored, versioned set of settings, instead of sending them with every request.
