<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Plan: `playbook-library`

> [!NOTE]
> This plan was written by AI.

## Goal

`playbook-library` ships blocks and playbooks that follow the syntax in [ADR 227](../0227-playbook-syntax-after-github-actions.md).
`select` and a `coordinate` input then each have a shipped playbook that a user can run from the web app.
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

Currently the blocks read the selected period past the cut, through `narrowed_period`, `unnarrowed`, and `_with_period` in `pypsa_time_aggregation.py` and `pypsa_helpers.py`.
`narrowed_period` is to read `labels` on the `Selection` that a block receives, which `datarecord` has today.
`unnarrowed` and `_with_period` stay until `datarecord` accepts a full export over a selection, because `whole_network` and `write_network` write the whole network past the cut.

## State

The table below shows the state of each element in `playbook-library` on 9 December 2026.

| Element | State | Where |
| --- | --- | --- |
| `capacity-expansion` and `capacity-expansion-plus-dispatch` in the new syntax | Merged | #381, renamed in #619 |
| Block settings that name record contents, and `record_contents` | Merged | #312 |
| `cluster-expand-dispatch-period`, with a `coordinate` input | Open PR | #533 |
| `load_shedding` at `preparation.load_shedding` on the dispatch block, and two `model_validator` rules left in `pypsa_configs.py` | Merged | #645 |
| No files of default settings | Open PR | #547 |
| Blocks with `excludes` and no period settings | Step 1 | No PR has it |
| Rules between settings in the JSON schema, and typed record contents | Steps 4 and 5 | No PR has them |
| `time_segments` on `capacity-expansion`, and a cap of 1000 time segments on both expansion playbooks | Built | Branch `playbook/feat/time-segments-cap`, no PR yet |
| `period` of `capacity-expansion` shown only for overnight expansion | Step 8 | No PR has it |

## Steps

All paths are under `playbook-library/src/playbook_library/`.
The check of every step is `pixi run -e full test` and `pixi run -e dev lint` in `playbook-library/`.
A step that changes a block's settings or dimensions regenerates the catalogue with `pixi run -e pypsa catalogue` and commits `catalogue.json`.
`tests/test_catalogue.py` fails when the committed file does not match the blocks.
A step that ships a playbook adds it to "Shipped playbooks" in `docs/reference/playbook/syntax.md`.

1. Move the blocks to the cut, in #523.
   Files: `overnight_capacity_expansion.py`, `rolling_horizon_dispatch.py`, `myopic_capacity_expansion.py`, `perfect_capacity_expansion.py`, `time_partition.py`, `pypsa_helpers.py`, `pypsa_time_aggregation.py`, `examples.py`, `catalogue.json`.
   `overnight_capacity_expansion` loses its `period` setting and declares `excludes={"period"}`.
   `rolling_horizon_dispatch` loses its `periods` setting, and dispatches every investment period it receives or a model without periods.
   The myopic and perfect blocks require `snapshot` and `period`.
   `time_partition` sets `selectable=False`, because it writes a property of `snapshot`.
   Each block that solves a PyPSA network declares `CAPACITIES` as `Capacities.EXPAND` or `Capacities.FIXED`; `fit_capacities` in `pypsa_helpers.py` applies it.
   The flag has no default; a solving block without it raises as soon as it runs.
   An `EXPAND` block ignores `p_nom_opt`, `s_nom_opt`, and `e_nom_opt` of earlier revisions; a `FIXED` block fixes them and refuses an undecided asset.
   `playbook` and the catalogue do not have the flag.
   Check: a test runs the overnight block under `select: {period: 2030}` on a model with two periods, and expects optimised capacities at 2030 and none at the other period.
2. Ship `cluster-expand-dispatch-period`, in #533.
   File: `playbooks/cluster_expand_dispatch_period.yaml`.
   Its `period` input is `type: coordinate` with `dim: period`, and the default is the whole number `2050`.
   On a record with investment periods, the overnight step of `capacity-expansion` and `capacity-expansion-plus-dispatch` needs a `select` on `period` after the cut, because the overnight block excludes `period`.
   Check: `find_playbook_issues` returns no issue for the playbook with its defaults.
3. Remove the files of default settings, in #547.
   Files: `playbooks/configs/`, `playbooks/__init__.py`, the settings models in `pypsa_configs.py` and `linopy_configs.py`, `myopic_capacity_expansion.py`, `rolling_horizon_dispatch.py`.
   #321 added the HiGHS algorithm of each expansion step to `configs/capacity_expansion.yaml` and `configs/capacity_expansion_plus_dispatch.yaml`, as #619 named them.
   The overnight and perfect steps use `hipo`, which is already the default of `HighsOptions` in `linopy_configs.py`.
   The myopic step uses `ipx` with `run_crossover: "on"`; the settings model of the myopic block sets these as its defaults, so a run without the files keeps the same solver.
   Check: `library_playbooks()` returns every playbook with an empty `default_settings`.
   Each shipped playbook runs on the test network with inputs alone.
4. State every rule between settings in the JSON schema.
   Files: `time_partition.py`, `pypsa_configs.py`, `catalogue.json`, and a new `tests/test_schema_rules.py`.
   `time_partition` requires exactly one of `n_hours` and `segments`.
   `pypsa_configs.py` has two more rules as a `model_validator`, `overlap_must_be_shorter_than_horizon` and `drop_needs_entity`, after #645.
   Each rule gains a JSON schema form, such as `oneOf` or `dependentRequired`, through the `json_schema_extra` of its model.
   Each rule also gets a message that says what to write, which the schema has as a `description` of the rule.
   `test_schema_rules.py` gives each `model_validator` one input that breaks it, and expects the JSON schema of the model to refuse the same input.
   Check: `find_playbook_issues` with the catalogue alone returns a `config` issue for a `cluster` step with both `n_hours` and `segments`.
5. Keep the dimensions and the label types of a record.
   Files: `blocks/record_refs.py` of `playbook`, where `record_contents` lives, and `tests/test_record_refs.py`.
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
- Not every rule fits JSON schema, such as a rule that reads the data.
  Step 3 of the [plan for the runner](runner.md) checks every block's settings with the block's own model when a run starts, before the first block.
- Step 5 assumes that the manifest of a record states whether a dimension is ordered and how its labels are built.
  Not checked: where `datarecord` stores the parts of a compound label.
  If the manifest lacks either fact, step 5 reads it from the labels.
  The test of step 5 covers both forms.

## Done when

- `pixi run -e full test` passes.
- `catalogue.json` is current.
- The library ships at least one playbook with a `select`, and one with a `coordinate` input.
- No block has a setting that narrows its data to a member of a dimension.
- No block has a rule between settings that its JSON schema could express but lacks.
