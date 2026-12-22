<!--
SPDX-FileCopyrightText: Manta contributors

SPDX-License-Identifier: Apache-2.0
-->

# playbook-library

Energy modelling blocks **and** playbooks built on [PyPSA](https://pypsa.org).

The [`playbook`](../playbook) framework defines what a block and a playbook are and runs them.
This package contains blocks and playbooks that are ready to run on a model.

[Blocks and playbooks in `playbook-library`](../docs/reference/playbook/library.md) describes each of them and the model it needs.

> This directory is developed inside the `manta` monorepo for now, but is written as a standalone package: it is also the reference for anyone writing their own library of blocks and playbooks, so it depends only on `playbook`, never on an application that runs it.

## Layout

```text
pixi.toml                       The environments blocks run in (names are the contract)
src/playbook_library/
  __init__.py                   Registers the blocks by name, without importing them
  catalogue.json                Generated description of every block
  time_partition.py             ... one module per block ...
  pypsa_helpers.py              Where blocks meet their data, and PyPSA work they share
  pypsa_configs.py              Settings models mirroring PyPSA's optimize options
  pypsa_load_shedding.py        Load shedding as a solver variable, written as the `p_shed` result
  examples.py                   The example run: `capacity-expansion` on the aggregated Croatian-Slovenian test model
  public_data.py                Downloads of the data records in the public test data bucket
  playbooks/                    The playbooks this library ships
```

## Getting started
<!-- --8<-- [start:docs-setup] -->

```bash
pixi run -e dev test     # packaging, registration, and the catalogue, without PyPSA
pixi run -e full test    # everything, including the blocks and the end-to-end run
```

To see a whole playbook run, run the `capacity-expansion` playbook on `HRV-SVN-aggregated`, a model of Croatia and Slovenia with three investment periods of 730 snapshots each, from the public `manta-public-test-data` bucket:

```bash
pixi run -e full python -m playbook_library.examples [directory]
```

Each block writes its result as a new revision into the data record it reads, but the bucket itself is read-only.
So the script first copies the data record into `<directory>/HRV-SVN-aggregated/`, or into a new temporary directory if you give none.
The playbook groups the snapshots of each investment period into 730 segments, then solves an overnight capacity expansion of 2050 by those segments.
The solve merges the buses by `country` and the assets by `technology_group`, so it has two regions, Croatia and Slovenia, and spreads its results back over every bus and asset.
The script prints the final revision.
On an Apple M3 with 16 GB of memory, the run took 26 seconds and at most 570 MB of memory.

To run a single block instead, without a playbook around it:

```bash
pixi run -e pypsa python -m playbook.blocks.run_one time_partition \
    --source playbook_library --config '{"name": "agg_6h", "n_hours": 6}' \
    --revision '{"store": "<store>", "id": "<revision>"}'
```
<!-- --8<-- [end:docs-setup] -->

## Environments
<!-- --8<-- [start:docs-environments] -->

The environment that a block runs in is defined by name in the block (`ENV = "pypsa"`).
The environments themselves are pixi's:

| Environment | What it is for |
| --- | --- |
| `default` | no PyPSA: what a process that only *reads* blocks looks like |
| `pypsa` | the solver stack: what a block runs in |
| `dev` | `default` plus pytest, ruff, and the download of the public test data |
| `full` | everything: the only environment that runs the tests of the blocks and the example run |

That `dev` has no PyPSA and its tests still pass is the check that a block's dependencies stay its own.
<!-- --8<-- [end:docs-environments] -->

## Adding a block or a playbook

[Write and run a block](../docs/howto/write-and-run-a-block.md) and [Write and run a playbook](../docs/howto/write-and-run-a-playbook.md) show how to write each one.
[Ship the library in this repository](../docs/howto/add-a-playbook-library.md#ship-the-library-in-this-repository) lists the steps to add it to this package, which include writing `catalogue.json` again.
`time_partition.py` is the shortest real block, and `capacity-expansion-plus-dispatch.yaml` is a real playbook.

<!-- TODO: regenerate and verify catalogue.json in CI, rather than relying on the
committed file being refreshed by hand. -->

### Blocks that use PyPSA
<!-- --8<-- [start:docs-pypsa-blocks] -->

A block of `playbook-library` also follows these rules:

- Read and write data through `pypsa_helpers`: `to_network(base)` converts the revision that `run` receives to a PyPSA network, and `write_network(n, base)` commits the network as a new revision of the same data record.
  Where a step's `select` names a member, `write_network` writes the results at that member.
- Subclass `PyPSABlock` for a block that solves a network, declare `CAPACITIES`, and call `fit_capacities` on the network before you solve it.
  `Capacities.EXPAND` ignores the optimal capacities of earlier revisions, as the capacity expansion blocks do.
  `Capacities.FIXED` fixes them, as `rolling_horizon_dispatch` does.
  A `PyPSABlock` without `CAPACITIES` fails as soon as its class is defined.
- Write a helper that only one block needs as a method of that block, because `pypsa_helpers` holds only what blocks share.
- Import PyPSA only inside the block modules.
  `__init__.py`, `playbooks/`, and the catalogue have to work in an environment without PyPSA.
<!-- --8<-- [end:docs-pypsa-blocks] -->

## Testing your contribution
<!-- --8<-- [start:docs-testing] -->

```bash
pixi run -e dev test     # must pass without PyPSA
pixi run -e full test    # must pass with it
pixi run -e dev lint
```

What the suite covers and where to add to it:

| File | What it checks |
| --- | --- |
| `tests/test_catalogue.py` | the committed catalogue matches the blocks and works without PyPSA |
| `tests/test_library.py` | each block, run on a tiny network: a usable network comes out as a new revision of the one it read |
| `tests/test_playbooks.py` | the shipped playbooks parse and have no issues with their default inputs, checked against the catalogue and, with PyPSA, against the blocks |
| `tests/test_pypsa_end_to_end.py` | the whole playbook, one network in and one out |

Tests that need PyPSA start with `pytest.importorskip("pypsa")` and carry `pytestmark = pytest.mark.pypsa`, so they skip rather than fail in `dev`.
A new block needs at least a case in `test_library.py` showing it produces a usable network as a new revision in the data record it read from.
Keep the networks tiny, so the suite stays quick.
<!-- --8<-- [end:docs-testing] -->

## Current limitations

- Blocks read and write revisions of a data record, but only `pypsa_helpers.py` turns them into PyPSA networks and back.
- The settings models in `pypsa_configs.py` mirror PyPSA's `optimize` options by hand, and have to be updated when those change.
