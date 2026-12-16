<!--
SPDX-FileCopyrightText: Manta contributors

SPDX-License-Identifier: Apache-2.0
-->

# playbook-library

`playbook-library` contains the blocks and playbooks that Manta ships, built on [PyPSA](https://pypsa.org).
The [`playbook`](../playbook) package defines what a block and a playbook are and runs them.
This package holds the energy modelling work itself, which a user picks and runs.

A block is one unit of work on a model:

| Block | What it does |
| --- | --- |
| `time_partition` | Group a model's snapshots into clusters, so later blocks can solve a smaller model |
| `overnight_capacity_expansion` | Decide what to build, treating the whole model as one moment in time; on a model with investment periods, its step selects one `period` |
| `myopic_capacity_expansion` | Decide what to build one investment period at a time, in order |
| `perfect_capacity_expansion` | Decide what to build in every investment period at once, with perfect foresight |
| `rolling_horizon_dispatch` | Decide how to run a system, one window of time at a time; it dispatches every investment period, or the one its step selects |

A playbook chains those blocks into something you can run.
Every input of both playbooks has a default, so a user can run either without setting an input:

| Playbook | What it does |
| --- | --- |
| `capacity-expansion` | Aggregate the time series into segments, then optimise capacities overnight, myopically, or with perfect foresight |
| `capacity-expansion-plus-dispatch` | Do the same, then run a rolling horizon dispatch of one investment period at the model's full time resolution |

Both playbooks aggregate each investment period into as many segments as their `time_segments` input gives, 730 by default.
Both set the aggregation of each solve in the `with` of its step: buses merged by `country` and assets by `technology_group`.
They therefore run on a model that has investment periods and those two properties, such as `HRV-SVN-full-res`.

When a PyPSA block expands grouped results back to the original resolution, it records the grouping in the result revision's `meta.manta.aggregation`.
For example, `{"snapshot": "seg_730", "bus": "country", "entity": "technology_group"}` identifies the time partition and the properties used to group buses and assets.
The block omits dimensions it kept at full resolution.

> This package is developed inside the `manta` monorepo for now.
> It depends on `playbook` but on no other part of Manta, because it is also the reference for anyone who writes their own library of blocks and playbooks.

## Layout

```text
pixi.toml                       The environments that blocks run in, which blocks refer to by name
src/playbook_library/
  __init__.py                   Registers the blocks by name, without importing them
  catalogue.json                Generated description of every block (see below)
  time_partition.py             ... one module per block ...
  pypsa_helpers.py              Reads and writes revisions as PyPSA networks, and PyPSA work that blocks share
  pypsa_spatial_aggregation.py  Merges buses and assets before a solve and spreads the results back
  pypsa_time_aggregation.py     Clusters a network to a time aggregation and expands its results to every snapshot
  pypsa_rolling_horizon.py      Solves a network one window of snapshots at a time
  time_aggregation.py           Time aggregations of a record, and the rules that expand series over them
  pypsa_load_shedding.py        Adds load shedding to a solve and writes it as the result `p_shed`
  pypsa_configs.py              Configuration classes for PyPSA's optimize options
  linopy_configs.py             Configuration class for the HiGHS solver options
  datarecord_helpers.py         Reads the names in a revision that block settings can refer to
  examples.py                   The example run: `capacity-expansion-plus-dispatch` on the full-resolution Croatian-Slovenian test model
  public_data.py                Downloads the stores in the public test data bucket
  playbooks/                    The playbooks this library ships
  tests/                        The test suite
```

## Getting started
<!-- --8<-- [start:docs-setup] -->

```bash
pixi run -e dev test     # packaging, registration, the catalogue, and the playbooks, without PyPSA
pixi run -e full test    # everything, including the blocks and the end-to-end run
```

To see a whole playbook run, run the `capacity-expansion-plus-dispatch` playbook on the full-resolution Croatian-Slovenian test model, `HRV-SVN-full-res`, from the public `manta-public-test-data` bucket:

```bash
pixi run -e full python -m playbook_library.examples [directory]
```

The bucket is read-only, but each block writes its result as a new revision into the store it reads.
The script therefore first downloads the `datarecord` store into `<directory>/HRV-SVN-full-res/`, or into a new temporary directory if you give none.
The playbook splits each investment period into 730 segments.
It then solves an overnight capacity expansion of 2050 on those segments and a rolling horizon dispatch of 2050 at hourly resolution.
Each solve merges the buses by `country` and the assets by `technology_group`, which leaves two regions, Croatia and Slovenia.
It then spreads its results back over every bus and asset.
The script prints the final revision.

To run a single block instead, without a playbook around it:

```bash
pixi run -e pypsa python -m playbook.blocks.run_one time_partition \
    --source playbook_library --config '{"name": "agg_6h", "n_hours": 6}' \
    --revision '{"store": "<store>", "id": "<revision>"}'
```
<!-- --8<-- [end:docs-setup] -->

## Environments
<!-- --8<-- [start:docs-environments] -->

Each block names the environment it needs in its `ENV` attribute, such as `ENV = "pypsa"`.
The block later runs in the environment of that name.
The environments are those of `pixi.toml`:

| Environment | What it is for |
| --- | --- |
| `default` | No PyPSA: enough to list the blocks, read the catalogue, and check a playbook |
| `pypsa` | PyPSA, the HiGHS solver, and `datarecord`: what a block runs in |
| `dev` | `default` plus pytest, ruff, and the download of the public test data |
| `full` | `dev` plus `pypsa` and tsam: what the tests of the blocks and the example run in |

The tests pass in `dev`, which has no PyPSA.
This shows that the package registers its blocks and reads its catalogue and playbooks without the dependencies of any block.
<!-- --8<-- [end:docs-environments] -->

[Environments and playbook libraries](../docs/explanation/playbooks/environments.md) explains how Manta builds the image a step runs in from an environment.

## Adding a block

1. Write the block in its own module, as a `MantaBlock` subclass.
   See [the `playbook` README](../playbook/README.md#writing-a-block) for what a block declares, `time_partition.py` for a block that solves nothing, and `overnight_capacity_expansion.py` for the shortest block that solves a network.
2. Register it in `__init__.py` with `register_lazy("your_block", "playbook_library.your_module:YourBlock")`.
   `register_lazy` records the location of the class without importing it, so this package still imports without PyPSA.
3. Read and write data through `pypsa_helpers`.
   `to_network(base)` builds a network from the `base` revision that the block's `run` was given.
   `write_network(n, base)` stores a network as a new revision in the store of `base`.
   A block opens no file or store itself, so the same block runs against a local store or object storage.
   Where a step's `select` names a member, `base` is the revision without that dimension, and `write_network` writes the results at that member.
   A block that cannot run on a dimension, as `overnight_capacity_expansion` cannot run on `period`, lists it in `DIMS.excludes`.
4. If the block solves a network, subclass `PyPSABlock` instead, declare `CAPACITIES`, and call `fit_capacities` on the network before you solve it.
   `Capacities.EXPAND` ignores the optimal capacities of earlier revisions, as the capacity expansion blocks do.
   `Capacities.FIXED` fixes them, as `rolling_horizon_dispatch` does.
   A `PyPSABlock` subclass that has a `run` but no `CAPACITIES` raises `BlockDefinitionError` when Python defines the class.
5. Write a helper that only one block needs as a method on that block's class.
   `pypsa_helpers` holds only what blocks share.
6. Regenerate [the catalogue](#the-catalogue) and [add tests](#testing-your-contribution).

Keep PyPSA imports inside the block modules and the `pypsa_*` modules they import.
`__init__.py`, `playbooks/`, and the catalogue have to work in an environment without PyPSA.

## Adding a playbook

1. Write it as a YAML document in `playbooks/`.
   For the format, see [the playbook syntax](../docs/reference/playbook/syntax.md).
   For a real playbook, see `capacity-expansion-plus-dispatch.yaml`.
2. Write in the step's `with` the settings that make the playbook what it is, such as the aggregation each solve uses.
   A run can replace a value written there, unless `with` sets it through an input expression.
   A run can also give every other setting of the block.
3. Declare an input for a value that decides which steps run, or that several steps share.
   In `capacity-expansion-plus-dispatch.yaml`, the `with` of each optimisation step reads the input `solver_name`, so one input sets the solver of every step.
   Give an input a default only if it suits any model.
   Leave out the default of an input that depends on the model, and write the steps to run without it.
   Do not ship any other default settings: every setting a run does not give is the default of its block.
4. Run the tests.
   The tests in `tests/test_playbooks.py` check every playbook in `playbooks/` with its default inputs, so a default that cannot run fails there.
   Most of those tests run without PyPSA and check the playbook against the catalogue, because a process that offers playbooks to a user has no PyPSA to import the blocks with.
   Add a case for anything else the playbook has to get right.

`library_playbooks()` finds a playbook by the `name` written inside the document, not by its filename, and raises `PlaybookLoadError` if two documents have the same name.

## The catalogue

`catalogue.json` describes every block: its configuration as JSON schema, its dimensions, and its environment.
With it, a process that cannot import PyPSA can still list the blocks and check a playbook and its settings against them.
The file is committed, so regenerate it after you add or change a block:

```bash
pixi run -e pypsa catalogue
```

A stale catalogue fails the tests in `full`, which CI runs.

<!-- TODO: regenerate and verify catalogue.json in CI, rather than relying on the
committed file being refreshed by hand. -->

## Testing your contribution
<!-- --8<-- [start:docs-testing] -->

```bash
pixi run -e dev test     # must pass without PyPSA
pixi run -e full test    # must pass with it
pixi run -e dev lint
```

The tests are in `src/playbook_library/tests/`:

| File | What it checks |
| --- | --- |
| `test_catalogue.py` | The committed catalogue matches the blocks and loads without PyPSA |
| `test_isolation.py` | No module imports an orchestration tool, and registering the blocks does not import them |
| `test_playbooks.py` | The shipped playbooks parse and have no issues with their default inputs, checked against the catalogue and, with PyPSA, against the blocks |
| `test_library.py` | Each block, run on a tiny network, writes a usable network as a new revision of the one it read |
| `test_time_aggregation.py` | Time aggregations are computed, kept as snapshot properties, and solved by |
| `test_spatial_aggregation.py` | Buses and assets merge by a property, and the results spread back over every bus and asset |
| `test_record_refs.py` | Settings that name part of a record are checked against the record |
| `test_solver_threads.py` | HiGHS uses the thread count a step sets |
| `test_pypsa_end_to_end.py` | A whole playbook runs from one network to another |

A test module that needs PyPSA starts with `pytest.importorskip("pypsa")`, so its tests skip in `dev` and do not fail.
The modules that run blocks also carry `pytestmark = pytest.mark.pypsa`.
A new block needs at least one case in `test_library.py` which shows that it writes a usable network as a new revision in the store it read from.
Keep the networks tiny, so the suite stays quick.
<!-- --8<-- [end:docs-testing] -->

## Current limitations

- The configuration classes in `pypsa_configs.py` and `linopy_configs.py` currently mirror PyPSA's `optimize` options and the HiGHS solver options by hand, so they have to be updated when those options change.
