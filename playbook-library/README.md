<!--
SPDX-FileCopyrightText: Manta contributors

SPDX-License-Identifier: Apache-2.0
-->

# playbook-library

The blocks **and** playbooks that Manta ships, built on [PyPSA](https://pypsa.org).

The framework next door ([`playbook`](../playbook)) defines what a block and a playbook *are*, and runs them.
This is the content: the ready-made pieces of energy-model work a user can actually pick and run.

The blocks — single units of work on a model:

| Block | What it does |
| --- | --- |
| `time_partition` | Group a model's time series into stretches, so later blocks can solve less |
| `overnight_capacity_expansion` | Decide what to build, treating the whole model as one moment in time; on a model with investment periods, its step selects one `period` |
| `myopic_capacity_expansion` | Decide what to build one investment period at a time, in order |
| `perfect_capacity_expansion` | Decide what to build in every investment period at once, with perfect foresight |
| `rolling_horizon_dispatch` | Decide how to run a system, a stretch of time at a time; it dispatches every investment period, or the one its step selects |
| `water_value_calculation` | Price the energy in long-duration stores, so a rolling horizon dispatch keeps it for later; it values every investment period, or the one its step selects |

The playbooks chain those blocks into something you can run.
Each one declares its inputs with defaults, so a user can run it without setting any input:

| Playbook | What it does |
| --- | --- |
| `capacity-expansion` | Aggregate the time series into segments, 730 by default, then optimise capacities overnight, myopically or with perfect foresight |
| `capacity-expansion-plus-dispatch` | Aggregate the time series, optimise capacities overnight, myopically or with perfect foresight, then run an hourly rolling horizon dispatch of one investment period |
| `capacity-expansion-plus-dispatch-with-water-values` | As `capacity-expansion-plus-dispatch`, but price the hydrogen in its stores by a monthly solve of the period before the dispatch |

All three playbooks set their aggregation in the `with` of each step: buses merged by `country` and assets by `technology_group`.
All three also aggregate each investment period into as many segments as their `time_segments` input gives, 730 by default.
So they run on a model with investment periods and those two properties, such as `HRV-SVN-full-res`.

> This directory is developed inside the `manta` monorepo for now, but is written as a standalone package: it is also the reference for anyone writing their own library of blocks and playbooks, so it must not depend on the Manta app — only on `playbook`.

## Layout

```text
pixi.toml                       The environments blocks run in (names are the contract)
src/playbook_library/
  __init__.py                   Registers the blocks by name, without importing them
  catalogue.json                Generated description of every block (see below)
  time_partition.py             ... one module per block ...
  pypsa_helpers.py              Where blocks meet their data, and PyPSA work they share
  pypsa_configs.py              Settings models mirroring PyPSA's optimize options
  datarecord_helpers.py         What block settings can name in a datarecord revision, and a revision narrowed to a block's selection
  examples.py                   The example run: `capacity-expansion-plus-dispatch` on the aggregated Croatian-Slovenian test model
  public_data.py                Downloads of the stores in the public test data bucket
  playbooks/                    The playbooks this library ships
```

## Getting started
<!-- --8<-- [start:docs-setup] -->

```bash
pixi run -e dev test     # packaging, registration, and the catalogue, without PyPSA
pixi run -e full test    # everything, including the blocks and the end-to-end run
```

To see a whole playbook run, run the `capacity-expansion-plus-dispatch` playbook on the full-resolution Croatian-Slovenian test model, `HRV-SVN-full-res`, from the public `manta-public-test-data` bucket:

```bash
pixi run -e full python -m playbook_library.examples [directory] [--playbook NAME]
```

Each block writes its result as a new revision into the store it reads, and the bucket is read-only.
So the script first copies the datarecord store into `<directory>/HRV-SVN-full-res/`, or into a new temporary directory if you give none.
The playbook splits each investment period into 730 segments, then solves an overnight capacity expansion of 2050 on those segments and a rolling horizon dispatch of 2050 at hourly resolution.
Each solve merges the buses by `country` and the assets by `technology_group`, so it has two regions, Croatia and Slovenia, and spreads its results back over every bus and asset.
The script prints the final revision.
Pass `--playbook capacity-expansion-plus-dispatch-with-water-values` to dispatch 2050 with the hydrogen stores priced by a monthly solve instead.

To run a single block instead, without a playbook around it:

```bash
pixi run -e pypsa python -m playbook.blocks.run_one time_partition \
    --source playbook_library --config '{"name": "agg_6h", "n_hours": 6}' \
    --revision '{"store": "<store>", "id": "<revision>"}'
```
<!-- --8<-- [end:docs-setup] -->

## Environments
<!-- --8<-- [start:docs-environments] -->

Each block declares the environment it needs (`ENV = "pypsa"`), and that name is what picks the environment it later runs in.
The environments themselves are pixi's:

| Environment | What it is for |
| --- | --- |
| `default` | no PyPSA — what a process that only *reads* blocks looks like |
| `pypsa` | the solver stack: what a block actually runs in |
| `dev` | `default` plus pytest and ruff |
| `full` | everything; the only environment that can run the blocks |

That `dev` has no PyPSA and its tests still pass is the check that a block's dependencies stay its own.
<!-- --8<-- [end:docs-environments] -->

## Adding a block

1. Write it in its own module, as a `MantaBlock` subclass — see [the framework's README](../playbook/README.md#writing-a-block) for what a block declares, and `time_partition.py` for the shortest real example.
2. Register it in `__init__.py` with `register_lazy("your_block", "playbook_library.your_module:YourBlock")`.
   Registering the location rather than importing the class is what keeps this package importable without PyPSA.
3. Read and write data through `pypsa_helpers`: `to_network(base)` in, `write_network(n, base)` out, as a new revision in the store of the `base` revision the block's `run` was given.
   Blocks never open files themselves, which is what lets the same block run against a local file or object storage unchanged.
   Where a step's `select` names a member, `base` is the revision without that dimension, and `write_network` writes the results at that member.
   A block that cannot run on a dimension, as `overnight_capacity_expansion` cannot run on `period`, lists it in `DIMS.excludes`.
   A block that solves a network subclasses `PyPSABlock` instead, declares `CAPACITIES`, and calls `fit_capacities` on the network before it solves it.
   A `PyPSABlock` without `CAPACITIES` fails as soon as its class is defined.
   `Capacities.EXPAND` ignores the optimal capacities of earlier revisions, as the capacity expansion blocks do.
   `Capacities.FIXED` fixes them, as `rolling_horizon_dispatch` does.
   A helper only one block needs is a method on that block's class; `pypsa_helpers` holds only what blocks share.
4. Regenerate the catalogue (below) and add tests (below).

Keep PyPSA imports inside the block modules.
`__init__.py`, `playbooks/` and the catalogue must all keep working in an environment that has never heard of PyPSA.

## Adding a playbook

1. Write it as a YAML document in `playbooks/`.
   For the format, see [the playbook syntax](../docs/reference/playbook/syntax.md).
   For a real playbook, see `capacity_expansion_plus_dispatch.yaml`.
2. Write in the step's `with` the settings that make the playbook what it is, such as the aggregation each solve uses.
   A run can replace a value written there, but not one that `with` sets through an input expression.
   A run can also give every other setting of the block.
3. Declare an input for a value that decides which steps run, or that several steps share.
   `capacity_expansion_plus_dispatch.yaml` declares `solver_name`, and the `with` of each optimisation step reads it, so one input sets the solver of every step.
   Give an input a default only if it suits any model.
   Leave out the default of an input that depends on the model, and write the steps to run without it.
   Do not ship any other default settings: every setting a run does not give is the default of its block.
4. Run the tests.
   The tests in `tests/test_playbooks.py` check every playbook in `playbooks/` with its default inputs, so a default that cannot run fails there.
   Add a case for anything else the playbook has to get right.
   Anything that offers playbooks to a user cannot import the blocks they name.
   So most of those tests run without PyPSA, and check against the catalogue.

Playbooks are found by the name written inside the document, not by filename, so two playbooks claiming one name is an error.

## The catalogue

`catalogue.json` describes every block — settings as JSON schema, dimensions, environments — so that processes which cannot import PyPSA can still list these blocks and check a playbook and its settings against them.
It is committed; regenerate it after adding or changing a block:

```bash
pixi run -e pypsa catalogue
```

A stale catalogue fails the `full` test suite, so this is not something you can forget silently.

<!-- TODO: regenerate and verify catalogue.json in CI, rather than relying on the
committed file being refreshed by hand. -->

## Testing your contribution
<!-- --8<-- [start:docs-testing] -->

```bash
pixi run -e dev test     # must pass without PyPSA
pixi run -e full test    # must pass with it
pixi run -e dev lint
```

What the suite covers, and where to add to it:

| File | What it checks |
| --- | --- |
| `tests/test_catalogue.py` | the committed catalogue matches the blocks and works without PyPSA |
| `tests/test_library.py` | each block, run on a tiny network: a usable network comes out as a new revision of the one it read |
| `tests/test_playbooks.py` | the shipped playbooks parse and have no issues with their default inputs, checked against the catalogue and, with PyPSA, against the blocks |
| `tests/test_pypsa_end_to_end.py` | the whole playbook, one network in and one out |

Tests that need PyPSA start with `pytest.importorskip("pypsa")` and carry `pytestmark = pytest.mark.pypsa`, so they skip rather than fail in `dev`.
A new block needs at least a case in `test_library.py` showing it produces a usable network as a new revision in the store it read from — keep the networks tiny, so the suite stays quick.
<!-- --8<-- [end:docs-testing] -->

## Current limitations

- Blocks read and write revisions of a datarecord store, and turning them into PyPSA networks and back is confined to `pypsa_helpers.py`.
- The settings models in `pypsa_configs.py` mirror PyPSA's `optimize` options by hand, and have to be updated when those change.
