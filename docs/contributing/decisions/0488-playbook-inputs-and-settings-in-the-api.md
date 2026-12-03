<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 488: Keep a run's inputs and step settings apart, and evaluate a playbook only in the backend

| ADR        | 488                                                                                                                                                                                                                                                                                                                                             |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status     | Implemented in [#551](https://github.com/manta-plan/manta/pull/551), [#556](https://github.com/manta-plan/manta/pull/556), [#561](https://github.com/manta-plan/manta/pull/561), [#564](https://github.com/manta-plan/manta/pull/564), and [#565](https://github.com/manta-plan/manta/pull/565), 3 December 2026                                   |
| Decided in | _To be filled in by the author: the issue, meeting or PR where this was decided._                                                                                                                                                                                                                                                               |

> [!NOTE]
> This ADR was drafted with AI assistance.
> The author reviews it, and writes the intent and the "Decided in" row in their own words.

## Context

A playbook declares `inputs`, and the `with` and `if` of a step read them through `${{ }}` expressions, as [Playbook syntax](../../reference/playbook/syntax.md) describes.
The REST API and the web app were older than that syntax, and both worked with one `config` mapping per run.
The mapping had the input values under the key `inputs`, and beside them the settings of each step under the id of the step.

That shape caused four problems.

- **Two kinds of value shared one mapping.**
  A step with the id `inputs` could get no settings, and a caller could not tell an input from a step by the type of the request.
- **The web app repeated the logic of the playbook.**
  `GET /v1/playbooks/{playbook_name}` reduced the `if` of each step to one condition of the form "this input equals that value".
  For any other condition it answered HTTP 501.
  It returned no inputs, so the web app derived them from those conditions, and decided by itself which steps a run leaves out.
- **A run could change nothing that a playbook writes in `with`.**
  `apply_settings` refused every such setting, including a plain value such as `overlap: 24`.
- **Manta did not store what a run was started with.**
  `GET /v1/runs/{run_uuid}` rebuilt the config from the parameters that Prefect keeps for the flow run, with the defaults filled in and every expression evaluated.
  The backend refused that config when a caller posted it for a new run, because it contained the settings from `with`.

## Decision

The API keeps the inputs and the step settings of a run apart, and the backend is the only place that evaluates a playbook.
The decision has five parts:

1. A run takes `inputs` and `settings` as two mappings.
   `inputs` is by input name, and `settings` is by step path.
2. The backend returns a playbook as its author wrote it, and only the backend evaluates an `if` or a `${{ }}` expression.
   The web app asks the validation endpoint which steps a run leaves out.
3. A run can replace a value that `with` writes out, but not a value that `with` sets through an expression.
4. The backend stores the inputs and settings of a run on its `runs` row, as the caller sent them.
5. The backend merges the settings of a run over the default settings of the playbook, where it used to replace the defaults with them.

Other options were considered:

- **Keep one `config` mapping.**
  A step id and the key `inputs` can still clash, and every caller has to know which keys are steps.
- **Evaluate the expressions in the web app as well.**
  The web app could then show which steps run without a request.
  Manta would have two evaluators, in Python and in TypeScript, and wherever they differ the web app shows steps that the run does not run.
- **Let a run replace every value in `with`.**
  A value that `with` sets through an expression follows an input, which sets it for the whole run.
  A step that replaces it no longer agrees with the other steps that read the same input.
- **Keep refusing every value in `with`.**
  A playbook author then has to declare an input for each value that a user may change, although the catalogue already describes that setting.
- **Keep reading the inputs and settings of a run from Prefect.**
  Prefect has the playbook document with the settings already merged, so the backend cannot tell what the caller sent from what the playbook sets.
- **Store the resolved settings.**
  They are what each block received, but the backend refuses them for a new run, as it refused the old config.
  The validation endpoint returns them for a caller that needs them.
- **Replace the default settings with the settings of a run.**
  A caller that changes one setting then has to send every default again.

## Design

```text
web app                                          backend
  GET  /v1/playbooks/{playbook_name}           ──▶  inputs, default_settings, doc, blocks
  POST /v1/playbooks/{playbook_name}/validate  ──▶  issues, skipped_steps, resolved_settings
  POST /v1/runs                                ──▶  merges, checks, starts the run, stores the request
```

**The playbook detail.**
`GET /v1/playbooks/{playbook_name}` returns four things:

- `inputs` has the type, default, and description of each input, by input name, and the options of a choice.
- `default_settings` has the settings that every run starts from, by step id.
- `doc` is the playbook as written, with each nested playbook written out in place and no expression evaluated.
- `blocks` has the summary and the settings schema of each block that a step runs, by block name.

**Inputs and settings.**
`POST /v1/runs` and `POST /v1/playbooks/{playbook_name}/validate` take the same two mappings.
An input that `inputs` leaves out takes its default.
A step path is the id of a step after the ids of the nested playbook steps that contain it, joined with `/`.
Examples are `dispatch` and `plan/expansion_myopic`.
The backend refuses a key that these requests do not have with HTTP 422.
A caller that still sends `config` therefore does not get a run with the defaults.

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

**The web app.**
The web app builds a form from `inputs`, and shows the top-level steps of `doc`.
When a user changes an input, the web app posts the inputs to the validation endpoint and hides the steps in `skipped_steps`.
When the answer has no plan, it shows every step and lists the issues.
A step that runs a nested playbook appears as one step with no settings form.
Each input starts at its default, and the web app sends them all.
The run therefore states what it used, even after the defaults of the playbook change.

**A setting that the user resets.**
In the settings form, a setting that the user resets shows the default of its block.
The backend would merge the default of the playbook back in, so the web app sends the default of the block for that setting.

**The stored run.**
The `runs` table has the JSONB columns `inputs` and `settings`, with the two mappings as the request gave them.
`GET /v1/runs/{run_uuid}` and the list of runs return both, and a caller can post them again to repeat the run.
An input that is not in the stored `inputs` took its default.
A run from before the columns existed has `{}` in both.
The starting record and the status of a run still come from Prefect.

[The lifecycle of a run](../../explanation/run-lifecycle.md) describes these requests in the order a run meets them.

## Consequences

A playbook author can write any `if` condition, and a new operator in an expression needs no change in the web app.
A user can change a value that the playbook writes out, such as a solver option, without the author declaring an input for it.
A caller can repeat a run by posting its stored inputs and settings.

The API changed in a way that breaks its callers.
A run request with `config` gets HTTP 422, the playbook detail has no `steps` and no `default_config`, and a run has no `config`.

The web app now needs a request to tell which steps a run leaves out.
While the inputs have an issue, it cannot tell, and shows every step.

The stored inputs and settings are what the caller sent, not what each block received.
If the defaults of a playbook change, a run that left a value out does not state the value it used.
A caller that needs that record sends every value, as the web app does for the inputs.

A caller cannot remove a default setting of the playbook.
To get the default of the block, it sends that default, as the web app does for a setting that the user resets.

The web app shows no step inside a nested playbook, so a user cannot set the settings of such a step there.
The API already takes those settings by step path, so showing the steps needs no change to these requests.

Storing the request on the `runs` row is worth revisiting once Manta stores playbooks in its database.
A run can then refer to a stored, versioned set of settings, where it now sends them with every request.
