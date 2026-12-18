<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Plan: `playbook-library`

> [!NOTE]
> This plan was written by AI.

## Goal

`playbook-library` ships blocks and playbooks that follow the syntax in [ADR 227](../0227-playbook-syntax-after-github-actions.md).
`capacity-expansion` and `capacity-expansion-plus-dispatch` then each run from the web app with a `coordinate` input that a `select` reads.
Every rule of a block's settings that JSON schema can express is in its JSON schema, so the web app reports a broken rule while the user edits.

Out of scope: new modelling methods, such as the rolling horizon of manta-plan/manta#362.

## Decision

A block states the data it runs on through its dimensions, and has no setting that narrows its data to a member.
`playbook-library` ships no file of default settings.
A value that fits every model is a default of the block; a value that fits one model is an input of the playbook.
A block states each rule between two settings in its JSON schema as well as in its code.
The backend checks settings from the schema, because it cannot import the block.
We do not copy such a rule into the frontend, where `exclusiveSettings.ts` has one today, with `checkableGroups` since #635.

The table below shows the dimensions of each block after #523.

| Block | Requires | Excludes | Runs under a `select` |
| --- | --- | --- | --- |
| `time_partition` | `snapshot` | None | No |
| `overnight_capacity_expansion` | `snapshot` | `period` | Yes |
| `myopic_capacity_expansion` | `snapshot`, `period` | None | Yes |
| `perfect_capacity_expansion` | `snapshot`, `period` | None | Yes |
| `rolling_horizon_dispatch` | `snapshot` | None | Yes |

`time_partition` writes the property `snapshot.<name>` on the snapshot axis, which every member of every other dimension shares.
A step that selected one member, such as one network of a collection, would change the time aggregation of all of them, so `selectable=False` marks the block.
`rolling_horizon_dispatch` dispatches every investment period it receives, or a model without periods.

A block reads the member it was cut to through `selected_labels` in `pypsa_helpers.py`, which reads `labels` on the `Selection` that it receives.
Currently `whole_network` and `write_network` read and write past the cut through `unnarrowed` in `pypsa_time_aggregation.py`, which undoes a selection of `period` alone.
`unnarrowed` stays until `datarecord` accepts a full export over a selection.
`_with_period` reads the time aggregation of the selected period with `period` kept, for `cluster_network` and the expansion of results.

## State

The table below shows the state of each element in `playbook-library` on 13 December 2026, at `7f1ae442` on `main`.

| Element | State | Where |
| --- | --- | --- |
| `capacity-expansion` and `capacity-expansion-plus-dispatch` in the new syntax | Merged | #381, renamed in #619 |
| Block settings that name record contents | Merged | #312 |
| `record_contents` in `playbook`, with `datarecord_helpers.py` deleted; `library_catalogue` and `library_playbooks` read through `playbook` | Open PR | #694 |
| A `coordinate` input `period` that the overnight `select` reads, in `capacity-expansion`, and `dispatch_period` in `capacity-expansion-plus-dispatch` | Merged | #523, #533 |
| `load_shedding` at `preparation.load_shedding` on the dispatch block, and two `model_validator` rules left in `pypsa_configs.py` | Merged | #645 |
| No files of default settings | Merged; the code that read them removed in an open PR | #547, #685 |
| Blocks with `excludes` and no period settings | Merged | #523 |
| A `FIXED` block sets a decided capacity and its lower and upper bounds to one value, through `pin_capacity` in `pypsa_helpers.py` | Merged | #704 |
| `HighsOptions.threads` in `linopy_configs.py`, default 0 and at least 0, which the backend sets under a CPU limit, with `tests/test_solver_threads.py` | Merged | #666 |
| Rules between settings in the JSON schema, and typed record contents | Steps 4 and 5 | No PR has them |
| `time_segments` on both expansion playbooks, as `type: integer, minimum: 1, maximum: 1000` | Built | Branch `playbook/feat/time-segments-cap` (`819b2ee7`), no PR yet |
| `period` of `capacity-expansion` shown only for overnight expansion | Step 8 | No PR has it |

## Steps

All paths are under `playbook-library/src/playbook_library/`.
The check of every step is `pixi run -e full test` and `pixi run -e dev lint` in `playbook-library/`.
A step that changes a block's settings or dimensions regenerates the catalogue with `pixi run -e pypsa catalogue` and commits `catalogue.json`.
`tests/test_catalogue.py` fails when the committed file does not match the blocks.
A step that ships a playbook adds it to "Shipped playbooks" in `docs/reference/playbook/syntax.md`.

1. Move the blocks to the cut. Done in #523.
   Files: `overnight_capacity_expansion.py`, `rolling_horizon_dispatch.py`, `myopic_capacity_expansion.py`, `perfect_capacity_expansion.py`, `time_partition.py`, `pypsa_helpers.py`, `pypsa_time_aggregation.py`, `examples.py`, `catalogue.json`.
   `overnight_capacity_expansion` loses its `period` setting and declares `excludes={"period"}`.
   `rolling_horizon_dispatch` loses its `periods` setting, and dispatches every investment period it receives or a model without periods.
   The myopic and perfect blocks require `snapshot` and `period`.
   `time_partition` sets `selectable=False`, because it writes a property of `snapshot`.
   Each block that solves a PyPSA network declares `CAPACITIES` as `Capacities.EXPAND` or `Capacities.FIXED`; `fit_capacities` in `pypsa_helpers.py` applies it.
   Since #704, `fit_capacities` fixes a decided capacity through `pin_capacity`, which sets the capacity and its lower and upper bounds to one value.
   The flag has no default; a solving block without it raises `BlockDefinitionError` as soon as its class is defined.
   An `EXPAND` block ignores `p_nom_opt`, `s_nom_opt`, and `e_nom_opt` of earlier revisions; a `FIXED` block fixes them and refuses an undecided asset.
   `playbook` and the catalogue do not have the flag.
   Check: a test runs the overnight block under `select: {period: 2030}` on a model with two periods, and expects optimised capacities at 2030 and none at the other period.
2. Give the expansion playbooks a `coordinate` input. Done in #523 and #533.
   Files: `playbooks/capacity_expansion.yaml`, `playbooks/capacity_expansion_plus_dispatch.yaml`.
   `capacity-expansion` has the input `period`, and `capacity-expansion-plus-dispatch` the input `dispatch_period`, each `type: coordinate` with `dim: period` and the default `2050`.
   The `select` of the overnight step reads it, and in `capacity-expansion-plus-dispatch` so does the `select` of the dispatch step.
   #533 had a third playbook, `cluster-expand-dispatch-period`, which did not merge, because the two expansion playbooks already cover it.
   On a record with investment periods, the overnight step of `capacity-expansion` and `capacity-expansion-plus-dispatch` needs a `select` on `period` after the cut, because the overnight block excludes `period`.
   Check: `find_playbook_issues` returns no issue for either playbook with its defaults.
3. Remove the files of default settings. Done in #547, and #685 removes the code in `playbooks/__init__.py` that read them.
   Files: `playbooks/configs/`, `playbooks/__init__.py`, the settings models in `pypsa_configs.py` and `linopy_configs.py`, `myopic_capacity_expansion.py`, `rolling_horizon_dispatch.py`.
   #321 added the HiGHS algorithm of each expansion step to `configs/capacity_expansion.yaml` and `configs/capacity_expansion_plus_dispatch.yaml`, as #619 named them.
   The overnight and perfect steps use `hipo`, which is already the default of `HighsOptions` in `linopy_configs.py`.
   The myopic step uses `ipx` with `run_crossover: "on"`.
   The settings model of the myopic block keeps the defaults of `HighsOptions`, `hipo` and `run_crossover: "off"`, so the `with` of the myopic step in each shipped playbook sets `ipx` and `run_crossover: "on"` instead.
   Since #666, `HighsOptions` also has `threads`, which the instance fixes under a CPU limit, so no shipped `with` sets it.
   Check: `library_playbooks()` returns each playbook as a `PlaybookDoc`, with no default settings.
   Each shipped playbook runs on the test network with inputs alone.
4. State every rule between settings in the JSON schema.
   Files: `time_partition.py`, `pypsa_configs.py`, `catalogue.json`, and a new `tests/test_schema_rules.py`.
   `time_partition` requires exactly one of `n_hours` and `segments`.
   `pypsa_configs.py` has two more rules as a `model_validator`, `overlap_must_be_shorter_than_horizon` and `drop_needs_entity`, after #645.
   Each rule that JSON schema can express gains a schema form, such as `oneOf` or `dependentRequired`, through the `json_schema_extra` of its model.
   `overlap_must_be_shorter_than_horizon` compares two values, which JSON schema cannot, so it stays in the block's model, and the `check-settings` flow of step 3 of the [plan for the runner](runner.md) enforces it when a run starts.
   Each rule also gets a message that says what to write, which the schema has as a `description` of the rule.
   `test_schema_rules.py` gives each `model_validator` one input that breaks it, and expects the JSON schema of the model to refuse the same input, apart from `overlap_must_be_shorter_than_horizon`.
   Check: `find_playbook_issues` with the catalogue alone returns a `config` issue for a `cluster` step with both `n_hours` and `segments`.
5. Keep the dimensions and the label types of a record.
   Files: `blocks/record_refs.py` of `playbook`, where #694 moves `record_contents` from `datarecord_helpers.py`, and `tests/test_record_refs.py`.
   `record_contents` now returns every label as text.
   It is to return the dimensions that the record populates, the labels of each, and the type of the labels, for step 6 of the [plan for `playbook`](playbook.md).
   For each dimension it also returns whether the dimension is ordered, and whether its labels are compound, with the names of their parts.
   Step 12 of the [plan for `playbook`](playbook.md) reads the order and the type to refuse a range on a dimension that is not ordered or not of numbers or dates.
   The type and the parts come from the schema in the manifest of the record.
   Check: a test on a network with the periods 2030 and 2040 expects whole-number labels, the type `integer`, an ordered dimension, and simple labels.
6. Follow the compound `snapshot` of every record.
   Files: `pypsa_time_aggregation.py`, `time_partition.py`, `blocks/record_refs.py` of `playbook`, and their tests.
   `has_periods` now reads a compound `snapshot` as "this record has investment periods".
   It is to test whether `period` is a part of `snapshot`.
   `snapshot_labels`, `snapshot_frame`, and `time_partition` are to read a label with a time step alone.
   `record_contents` returns the parts of a compound label, where it now raises for one.
   This step follows energy-models/datarecord#205.
   The test networks are built again with it.
   Check: `pixi run -e full test` passes on a network without investment periods whose `snapshot` has the time step as its only part.
7. Declare which blocks give a result.
   Files: the modules of the overnight, myopic, and perfect capacity expansion blocks, `rolling_horizon_dispatch.py`, and their tests.
   Each of these four blocks sets `RESULT = True`, which step 11 of the [plan for `playbook`](playbook.md) adds.
   They are the blocks of `RESULT_BLOCKS` in the backend today.
   Check: `find_playbook_issues` returns no `structure` issue for any shipped playbook.
8. Show `period` of `capacity-expansion` only for overnight expansion.
   Files: `playbooks/capacity_expansion.yaml`, `tests/test_playbooks.py`.
   The `period` input gains `if: ${{ inputs.expansion_mode == 'overnight' }}`, because only the overnight expansion step reads it.
   `capacity-expansion-plus-dispatch` keeps `dispatch_period` without an `if`, because its dispatch steps read it in every mode.
   This step follows step 13 of the [plan for `playbook`](playbook.md).
   Check: a test plans `capacity-expansion` with `expansion_mode: myopic` and expects `["period"]` in `skipped_inputs`.

## Risks

- Step 1 changes what a user can set, so a stored run or a draft that sets `period` or `periods` is refused.
  The [plan for the frontend](frontend.md) drops such a draft setting.
- A rule in code and its copy in the schema can drift.
  The test of step 4 fails for a `model_validator` with no schema form, and for a schema form that accepts what the validator refuses.
- Not every rule fits JSON schema, such as a rule that reads the data or compares two settings.
  Step 3 of the [plan for the runner](runner.md) checks every block's settings with the block's own model when a run starts, before the first block.
- Step 5 assumes that the manifest of a record states whether a dimension is ordered and how its labels are built.
  Not checked: where `datarecord` stores the parts of a compound label.
  If the manifest lacks either fact, step 5 reads it from the labels.
  The test of step 5 covers both forms.

## Done when

- `pixi run -e full test` passes.
- `catalogue.json` is current.
- `capacity-expansion` and `capacity-expansion-plus-dispatch` each have a `coordinate` input that a `select` reads.
- No block has a setting that narrows its data to a member of a dimension.
- No block has a rule between settings that its JSON schema could express but lacks.
