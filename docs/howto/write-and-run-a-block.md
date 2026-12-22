---
tags:
  - Modelling tool developers
description: Write a block in a playbook library of your own and run it on a data record from a terminal, without the rest of Manta.
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Write and run a block

This guide shows how to write a [block](../user-guide/concepts.md#block) in a playbook library of your own, run it on a [data record](../user-guide/concepts.md#data-record) from a terminal, and describe it in a [catalogue](#describe-the-block-in-a-catalogue), without the rest of Manta.
You need [pixi](https://pixi.sh), a [clone of the repository](../installation/full-stack.md#1-clone-the-repository), and [the `pypsa` and `full` environments of `playbook-library`](../installation/blocks-and-playbooks.md).

You start with a script for [one part of your workflow](prepare-for-manta.md).
You finish with a block, a test that runs it, a catalogue that describes it, and the data record revision that the block wrote.
In the first half of the guide, you write one small block, run it, and test it.
The second half gives the rules for a block of your own: its dimensions, the settings that name part of the data record, the revision it writes, and the errors it raises.

Currently, `playbook` is not published as a package, so this guide runs your library in the `pypsa` environment of `playbook-library` instead, which has `playbook`, `datarecord`, and PyPSA.
Each command puts your library's source on `PYTHONPATH`.
If your blocks need other dependencies, you can [give them an environment of their own](add-a-playbook-library.md#add-an-environment).
We plan to publish `playbook` to PyPI and conda-forge, which [What Manta will become](../roadmap/what-manta-will-become.md#playbook-libraries-outside-this-repository) tracks.

## Lay out the library

A playbook library is a Python package that registers its blocks when it is imported.
The example library in this guide is called `my_library` and sits next to your Manta clone:

```text
manta/                       the clone of the repository
my-library/
  src/my_library/
    __init__.py              registers the blocks by name
    scale.py                 one module per block
  tests/
    test_scale.py
```

Run every command in this guide from `my-library/`.

## Write the block class

A block is a subclass of `Block` in which you define its environment, its configuration, and its dimensions.
It does its work in `run`.
Write `src/my_library/scale.py`:

```python
import logging

from datarecord import Revision, WorkingRecord
from duckdb import ColumnExpression as col
from duckdb import ConstantExpression as lit
from playbook.blocks import Block, BlockDims, ConfigSchema
from pydantic import Field

logger = logging.getLogger(__name__)


class ScaleMarginalCostConfig(ConfigSchema):
    factor: float = Field(default=1.0, gt=0)
    """Number to multiply every marginal cost by."""


class ScaleMarginalCost(Block[ScaleMarginalCostConfig]):
    """Multiply the marginal cost of every asset by one factor."""

    ENV = "pypsa"
    CONFIG = ScaleMarginalCostConfig
    DIMS = BlockDims(requires=frozenset({"entity"}), selectable=False)

    def run(self, base: Revision) -> Revision:
        cost = base.record.attributes["marginal_cost"]
        keys = [col(dim) for dim in base.record.schema.dimensions_of("marginal_cost")]
        scaled = cost.select(*keys, (col("value") * lit(self.config.factor)).alias("value"))
        logger.info("Scaling %d marginal costs by %s", len(scaled), self.config.factor)
        with WorkingRecord(base.record) as record:
            record.set("marginal_cost", scaled)
            return base.store.commit(record)
```

`run` receives the revision to work on, commits its result through `base.store` as a new revision of the same data record, and returns that revision.
In between, it reads the attribute `marginal_cost` as a DuckDB relation, with one column for each dimension of the attribute and a `value` column,
and multiplies `value` by `factor` while keeping the dimension columns.

The program that runs the block opens the revision and passes it to `run`.
In this guide, that program is a command on your computer; in Manta, it is the runner.
The block itself therefore holds no path to a data record.
This lets the same block run unchanged no matter what runs it.

Each declaration has one job:

- `ENV` names the environment the block runs in.
  The blocks of `playbook-library` all run in `pypsa`.
- `CONFIG` is the block's configuration (a subclass of `ConfigSchema`, which is a pydantic model).
  Write a docstring under every setting: it is the setting's description, which the web app shows as help text.
  The title of a setting is generated from its name (e.g. "Factor"), so set `title` in its `Field` where the generated title reads badly.
  Put an attribute name in a title between backticks (e.g. "Clip `p_max_pu`"), which a settings form can show as code.
- `DIMS` states the [dimensions](../user-guide/concepts.md#dimension) of the data record that the block requires, adds, removes, and excludes, and whether it can run under a `select`.
  `ScaleMarginalCost` requires `entity` (the dimension whose members are the assets of the model).
  [Declare the dimensions](#declare-the-dimensions) gives the rules.
- `MANIFEST` is for a block from another library, to say where its environment comes from.
  Nothing in Manta reads it yet, so leave it out.

`Block` raises `BlockDefinitionError` as soon as a subclass with a `run` method is defined without `ENV` or `CONFIG`.
The [`playbook` reference](../reference/playbook/api.md) describes `Block`, `ConfigSchema`, and `BlockDims` in full.

## Register the block

A block is listed in a playbook by its registered name, which a library registers together with the block's location but without importing the block,
because a process that reads a playbook (e.g. Manta's backend) often lacks the block's dependencies.
Write `src/my_library/__init__.py`:

```python
from playbook.blocks import register_lazy

register_lazy("scale_marginal_cost", "my_library.scale:ScaleMarginalCost")
```

Importing `my_library` makes `scale_marginal_cost` known, whereas the module `my_library.scale` is imported only where the block runs.
A process imports a library when you name it with `--source` or with `load_block_sources(["my_library"])`.

## Get a small data record

Download `HRV-SVN-aggregated` (a model of Croatia and Slovenia with three investment periods of 730 [snapshots](../user-guide/concepts.md#snapshot) each) from the public test data:

```bash
pixi run --manifest-path ../manta/playbook-library/pixi.toml -e full python -c "
from pathlib import Path
from playbook_library.public_data import download_public_store
download_public_store('HRV-SVN-aggregated', Path('HRV-SVN-aggregated'))
"
```

The command writes the data record to `HRV-SVN-aggregated/`, 3.4 MB on disk.
Its `base` revision (the model before any block ran) is `73b66d48-cdda-4822-b2e8-94da05279654`, which `HRV-SVN-aggregated/store.json` lists under `references`.

## Run the block

`run_one` runs one registered block on one revision, in the current process:

```bash
PYTHONPATH=src pixi run --manifest-path ../manta/playbook-library/pixi.toml -e pypsa \
    python -m playbook.blocks.run_one scale_marginal_cost --source my_library \
    --config '{"factor": 1.5}' \
    --revision '{"store": "HRV-SVN-aggregated", "id": "73b66d48-cdda-4822-b2e8-94da05279654"}'
```

It prints any log output, then one last line that starts with `PLAYBOOK_BLOCK_RESULT` and gives the new revision as JSON:

```text
PLAYBOOK_BLOCK_RESULT {"store": "/path/to/my-library/HRV-SVN-aggregated", "id": "016f7f03-6b0e-4ba4-a2cc-6275bda967d9"}
```

The new revision is a child of `base` in the same data record, with every marginal cost 1.5 times as high.
`run_one` exits with 0 when the block succeeded, so a program that drives a block through `run_one` (e.g. a shell script or a CI job) needs only the `PLAYBOOK_BLOCK_RESULT` line and the exit code.
Manta's runner runs a block through the same function as `run_one`: `run_block_on` from `playbook.blocks.run`, which the runner calls inside a Prefect flow.

`playbook` refuses a setting that is not defined in the block, so a misspelt name is an error rather than a silent default.
With `--config '{"factr": 1.5}'`, the command exits with code 1 before the block runs and ends with:

```text
pydantic_core._pydantic_core.ValidationError: 1 validation error for ScaleMarginalCostConfig
factr
  Extra inputs are not permitted [type=extra_forbidden, input_value=1.5, input_type=float]
```

## Test the block

Test each block on a model that the test builds itself, small enough to solve in a second.
Write `tests/test_scale.py`:

```python
from contextlib import closing

import pandas as pd
import pypsa
from datarecord import Workspace
from datarecord.tools.pypsa import PyPSA
from playbook.blocks import RevisionRef
from playbook.blocks.run import open_revision, run_block_on

from my_library.scale import ScaleMarginalCost


def test_scale_marginal_cost_multiplies_every_cost(tmp_path):
    n = pypsa.Network()
    n.set_snapshots(pd.date_range("2030-01-01", periods=2, freq="h"))
    n.add("Bus", "bus")
    n.add("Generator", "gen", bus="bus", p_nom=100, marginal_cost=10.0)
    with closing(Workspace()) as ws:
        store = ws.store(str(tmp_path / "record"))
        base = store.commit(PyPSA.to_datarecord(n, ws.con), parent=None)
        ref = RevisionRef.from_revision(base)

    result = run_block_on(ScaleMarginalCost, {"factor": 2}, ref)

    with closing(Workspace()) as ws:
        cost = open_revision(ws, result).record.attributes["marginal_cost"]
        assert cost.aggregate("sum(value)").fetchall() == [(20.0,)]
```

The test converts a PyPSA network with one generator to a data record, runs the block with a `factor` of 2, and reads the marginal cost back as 20.
`run_block_on` runs the block on the revision that `ref` points at, as `run_one` does.
Run the test in the `full` environment, which has pytest:

```bash
PYTHONPATH=src pixi run --manifest-path ../manta/playbook-library/pixi.toml -e full \
    python -m pytest tests
```

pytest reports `1 passed`.
For a block in `playbook-library` itself, [add a case to `tests/test_library.py`](../contributing/playbook.md#test-playbook-library).

## Declare the dimensions

Manta follows the dimensions of the data record along a playbook and refuses a playbook in which a block receives data without a dimension it requires.
Set each field of `BlockDims` that applies:

| Field | Set it to |
| --- | --- |
| `requires` | The dimensions the block reads, such as `entity`. |
| `adds` | The dimensions the block writes that were not in the data before. |
| `removes` | The dimensions the block takes out of the data. |
| `excludes` | The dimensions the block cannot run on. A step that runs the block has to `select` one member of each. |
| `selectable` | `False` if the block cannot run under a `select`. |

A step can run a block on one member of a dimension, such as the period 2050 alone, with [`select`](../reference/playbook/syntax.md#select).
`run` then receives the revision without the selected dimension.
What it commits lands at the selected member.
If the block commits every member of the selected dimension instead, such as a whole network, the commit is written as it is, so leave the other members unchanged.
Set `selectable` to `False` in two cases:

- The block wraps `base.record` in a `WorkingRecord`, as `ScaleMarginalCost` does.
  Under a `select`, `base.record` is a `Selection` from `datarecord` rather than a `Record`, which a `WorkingRecord` cannot wrap.
- The block writes dimensions or properties, because only attribute values can be written back at the selected member.

## Let a setting name a property or coordinate

A block's configuration setting can reference part of the data record (e.g. the property of `bus` that a block merges buses by).
A marker on its type checks the name against the record and tells a form which names to offer.
Write the type as `typing.Annotated` with one of three markers from `playbook.blocks`:

| Marker | The setting names |
| --- | --- |
| `RecordProperty("bus")` | A property of `bus` that the record has, such as `country`. |
| `RecordDimCoord("carrier")` | One member (a coordinate) of `carrier` that the record has, such as `H2`. |
| `CreatesProperty("snapshot")` | A new property that the block adds to `snapshot`, such as the `name` of `time_partition`. |

The marker checks the setting against the names in a `RecordContents`, which you pass as validation context:

```python
from typing import Annotated

from playbook.blocks import ConfigSchema, RecordContents, RecordProperty


class MergeBusesConfig(ConfigSchema):
    by: Annotated[str, RecordProperty("bus")]
    """Bus property to merge buses by."""


record = RecordContents(properties={"bus": frozenset({"country", "x", "y"})})
MergeBusesConfig.model_validate({"by": "zone"}, context={"record": record})
```

The last line raises:

```text
1 validation error for MergeBusesConfig
by
  Value error, 'zone' is not a property of 'bus' in the record; choose from ['country', 'x', 'y'] [type=value_error, input_value='zone', input_type=str]
```

`playbook.blocks.record_contents` builds a `RecordContents` from a revision.
Without a record in the context, the marker accepts any text.
Currently, Manta's backend checks a playbook without the contents of the record, so a setting that names a missing property is found only when the block runs.

For a form, the marker adds `"x-record": {"dim": "bus", "kind": "property"}` to the setting in the block's JSON schema.
`record_schema` turns that entry into a list of the names that a given record has, which the form can offer.

## Write the result to the data record

Each block writes its result as a new revision, a child of the revision it received.
Follow these rules for what goes into that revision:

- Commit a `WorkingRecord`, which writes only the rows you staged with `set` and leaves the rest to the parent revision.
- Keep the block deterministic, because Manta [will reuse its output](../design/platform/run-lifecycle.md#reusing-an-earlier-output) if run again with the same settings, input revision, and image.
  For instance, if the block draws random numbers, add the seed as a configuration setting.

Two more rules apply to a block that solves a model:

- Write every result of the solve, including values equal to those of the parent revision, so that the new revision holds the whole result of that solve.
  The solving blocks of `playbook-library` do this through `write_network(..., results_only=True)` in `playbook_library/pypsa_helpers.py`.
- If the block groups buses, assets, or snapshots before the solve, make sure it writes its results back at **full resolution**.
  Record the grouping in the revision's meta, under `playbook.aggregation`.
  Commit with `meta={"playbook": {"aggregation": {"snapshot": "seg_730", "bus": "country", "entity": "technology_group"}}}`.
  Each key is a dimension that the block grouped, one of `bus`, `entity`, or `snapshot`, with the property it grouped by as its value.
  Leave out a dimension the block did not group.
  The web app labels results of such a revision as **Aggregated**.

## Report failures and log progress

If the block fails for a reason the user can act on, raise a subclass of `BlockRunError` from `playbook.blocks`:

- `SolveError` when a model the block built could not be solved to optimality.
- `DataRecordError` when the block could not read a model from a revision or write one to it.

The class names the reason, so whoever started the run can report it without reading the message.
Any other exception means a fault in the block itself, but in both cases Manta fails the step and shows the traceback in [the step's log](start-and-follow-a-run.md#read-the-log-of-a-run).

Log with a logger named after your module, `logging.getLogger(__name__)` (as our example `scale.py` does).
In Manta, a block container sends to the step's log only the loggers listed in the `MANTA_BLOCK_LOGGERS` environment variable, which `backend/.env` sets to `playbook_library,pypsa,linopy`.
Once [your blocks are in `playbook-library`](add-a-playbook-library.md#ship-the-library-in-this-repository), they log under `playbook_library`, which is on that list.
Locally, Python prints only warnings and errors unless you configure logging, so the `info` line of `scale.py` does not show by default.

## Describe the block in a catalogue

The catalogue describes every block, with its name, its settings as JSON schema, and its dimensions, so a process that cannot import the blocks as Python can still check a playbook against them.
Write the catalogue of your library in the environment its blocks run in:

```bash
PYTHONPATH=src pixi run --manifest-path ../manta/playbook-library/pixi.toml -e pypsa \
    python -m playbook.blocks my_library > catalogue.json
```

The entry for `scale_marginal_cost` has the first line of its docstring, its environment, its dimensions, and its configuration:

```json
"scale_marginal_cost": {
  "name": "scale_marginal_cost",
  "env": "pypsa",
  "manifest": null,
  "module": "my_library.scale:ScaleMarginalCost",
  "doc": "Multiply the marginal cost of every asset by one factor.",
  "dims": {"requires": ["entity"], "adds": [], "removes": [], "excludes": [], "selectable": false},
  "config_schema": {
    "additionalProperties": false,
    "properties": {
      "factor": {"default": 1.0, "description": "Number to multiply every marginal cost by.", "exclusiveMinimum": 0, "title": "Factor", "type": "number"}
    },
    "title": "ScaleMarginalCostConfig",
    "type": "object"
  }
}
```

The command leaves out every block it cannot import, so if your blocks use several environments, write one catalogue in each,
then combine them with `merge_catalogues` from `playbook.blocks`.
For a block in `playbook-library` itself, run `pixi run -e pypsa catalogue` from `playbook-library/` instead, which overwrites the committed `src/playbook_library/catalogue.json`.

## Check the result

Your block is ready to go into a playbook when all four checks pass:

1. `run_one` ends with a `PLAYBOOK_BLOCK_RESULT` line and exit code 0 on a small data record.
2. The revision it names holds the result you expect, as a child of the revision you gave.
3. The block's tests pass.
4. `catalogue.json` describes the block with the settings, dimensions, and environment you declared.

To chain the block with others, follow [Write and run a playbook](write-and-run-a-playbook.md).
To run it in Manta, follow [Add a playbook library to Manta](add-a-playbook-library.md).
