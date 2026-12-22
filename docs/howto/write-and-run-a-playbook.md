---
tags:
  - Modelling tool developers
description: Chain the blocks of a playbook library into a playbook and run it on a data record from Python, without the rest of Manta.
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Write and run a playbook

This guide shows how to write a playbook, check it against its inputs, and run it on a data record from Python, without the rest of Manta.
It then shows how to add the playbook to `playbook-library`, so the web app offers it.
You need the `my_library` library, the `HRV-SVN-aggregated` data record, and the pixi environments that [Write and run a block](write-and-run-a-block.md) sets up.

You start with blocks that run on their own and finish with a playbook that chains them, together with the chain of revisions it wrote to the data record.

## Write the playbook

A playbook is a YAML file of blocks chained together into something you can run.
[Playbook syntax](../reference/playbook/syntax.md) describes every key it accepts.
The playbook below raises every marginal cost with the `scale_marginal_cost` block from [Write and run a block](write-and-run-a-block.md), then decides what to build for one investment period with `overnight_capacity_expansion` from `playbook-library`.
Write it to `my-library/playbooks/dearer-expansion.yaml`:

```yaml
# yaml-language-server: $schema=../../manta/playbook/src/playbook/playbooks/playbook.schema.json

name: Expansion with dearer running costs
description: Raise every marginal cost by one factor, then decide what to build for one investment period.

initial_data:
  dims: [bus, carrier, connection, entity, period, port, snapshot, timestep]

inputs:
  factor:
    type: number
    default: 1
    minimum: 1
    description: Number, at least 1, to multiply every marginal cost by.
  period:
    type: coordinate
    dim: period
    default: 2050
    description: The investment period to decide what to build for.

steps:
  - id: dearer
    block: scale_marginal_cost
    if: ${{ inputs.factor != 1 }}
    with:
      factor: ${{ inputs.factor }}

  - id: expansion
    block: overnight_capacity_expansion
    select:
      period: ${{ inputs.period }}
    with:
      aggregation:
        bus: country
        entity: technology_group
```

The first line points your editor's YAML language server at the JSON schema of a playbook, for completion and checks as you type.
Each key does one thing:

- [`initial_data`](../reference/playbook/syntax.md#initial_data) lists the dimensions the data record has before the first step, here those of `HRV-SVN-aggregated`.
- [`inputs`](../reference/playbook/syntax.md#inputs) declares the values a run can set.
  Each input here has a default, so a run can leave it out, and `minimum` refuses a `factor` below 1, which would make the running costs cheaper rather than dearer.
- [`steps`](../reference/playbook/syntax.md#steps) run in order, each on the revision that the previous step returned.
  A skipped step passes on the revision it received.
- [`if`](../reference/playbook/syntax.md#if) skips `dearer` when `factor` is 1, so that the expansion runs on the revision the playbook started from.
- [`select`](../reference/playbook/syntax.md#select) runs `expansion` on one member of `period`,
  which the step has to select because `period` is among the dimensions that `overnight_capacity_expansion` cannot run on (its `excludes`).
- [`with`](../reference/playbook/syntax.md#with) gives the block its settings, written in place or read from an input with an [expression](../reference/playbook/syntax.md#expressions).
  The `aggregation` of `expansion` groups buses by `country` and assets by `technology_group` before the solve.
  Every setting that `with` leaves out takes its default from the block's configuration.

## Check the playbook

`find_issues` checks a playbook against the inputs of a run and returns every issue at once, before any step runs.
Write `my-library/check_playbook.py`:

```python
from playbook.blocks import load_block_sources
from playbook.playbooks import Playbook

load_block_sources(["playbook_library", "my_library"])
playbook = Playbook.from_yaml("playbooks/dearer-expansion.yaml")

for inputs in ({"factor": 1.5}, {"factor": 1.5, "perod": 2040}, {"factor": "1.5"}, {"factor": 0.5}):
    print(inputs)
    for issue in playbook.find_issues(inputs):
        print(f"  {issue}")
```

`load_block_sources` imports both libraries, which lets `from_yaml` find each block by its name.
Run it from `my-library/`:

```bash
PYTHONPATH=src pixi run --manifest-path ../manta/playbook-library/pixi.toml -e pypsa \
    python check_playbook.py
```

It prints each set of inputs, then the issues that `find_issues` returned for it:

```text
{'factor': 1.5}
{'factor': 1.5, 'perod': 2040}
  [inputs] playbook, input 'perod': is not an input
{'factor': '1.5'}
  [inputs] playbook, input 'factor': '1.5' is not a number
{'factor': 0.5}
  [inputs] playbook, input 'factor': 0.5 is less than the minimum 1
```

The first set of inputs has no issue, whereas the second misspells `period`, the third gives `factor` as text, and the fourth gives a `factor` below its `minimum`.
[Checking a playbook](../reference/playbook/syntax.md#checking-a-playbook) lists every kind of issue.

## Run the playbook on a data record

`Playbook.run` checks the playbook again, then runs each step in turn in the current process, starting from the revision that a `RevisionRef` names.
Write `my-library/run_playbook.py`:

```python
import sys
from uuid import UUID

from playbook.blocks import RevisionRef, load_block_sources
from playbook.playbooks import Playbook

load_block_sources(["playbook_library", "my_library"])
playbook = Playbook.from_yaml("playbooks/dearer-expansion.yaml")

start = RevisionRef(store=sys.argv[1], id=UUID(sys.argv[2]))
result = playbook.run(start, {"factor": 1.5})
print(f"Final revision {result.id}")
```

Run it on the `base` revision of `HRV-SVN-aggregated`:

```bash
PYTHONPATH=src pixi run --manifest-path ../manta/playbook-library/pixi.toml -e pypsa \
    python run_playbook.py HRV-SVN-aggregated 73b66d48-cdda-4822-b2e8-94da05279654
```

The script prints the solver's log, then the revision that the last step wrote:

```text
Final revision 4321048f-1ce5-40cf-938d-61eaa701329b
```

With `factor` at 1.5, both steps ran and each wrote one revision to the data record.
If `run` finds an issue, it raises `PlaybookHasIssuesError` with every issue before any step runs.

In Manta, a run can give a step settings other than those in `with`.
To do the same here, pass the playbook and the settings of each step to `apply_settings` from `playbook.playbooks`, then run the copy it returns.
[Settings of a run](../reference/playbook/syntax.md#settings-of-a-run) describes which settings a run can replace.

Currently, a whole playbook runs from Python only.
We plan to add a command that runs a playbook from a terminal, which [What Manta will become](../roadmap/what-manta-will-become.md#a-command-that-runs-a-playbook) tracks.

## Find the revisions the run wrote

Each step wrote a child of the revision it received, so the revisions of a run form one chain in the data record.
Use `datarecord` to print the chain that ends at the final revision.
Write `my-library/chain.py`:

```python
import sys
from contextlib import closing
from uuid import UUID

from datarecord import Workspace

with closing(Workspace()) as ws:
    print(ws.store(sys.argv[1]).revision(UUID(sys.argv[2])).ancestry())
```

Run it with the data record and the final revision:

```bash
pixi run --manifest-path ../manta/playbook-library/pixi.toml -e pypsa \
    python chain.py HRV-SVN-aggregated 4321048f-1ce5-40cf-938d-61eaa701329b
```

It prints three revisions:

```text
[UUID('73b66d48-cdda-4822-b2e8-94da05279654'), UUID('f6da53ce-16f9-4399-994a-5037b055cf1b'), UUID('4321048f-1ce5-40cf-938d-61eaa701329b')]
```

The first is `base`, the second is the revision of `dearer`, and the third is the revision of `expansion`.

## Add the playbook to Manta

Manta offers the playbooks of every library listed in the backend's `MANTA_BLOCK_SOURCES` environment variable, so you can [keep this playbook in `my_library`](add-a-playbook-library.md#add-the-library-to-the-backend).
Currently, Manta builds its block images from `playbook-library` alone, so a run of the playbook needs an image for `scale_marginal_cost` (e.g. [one you build](add-a-playbook-library.md#build-an-image-for-your-blocks)).
We plan to have each playbook library build and publish the image of its blocks, which [What Manta will become](../roadmap/what-manta-will-become.md#playbook-libraries-outside-this-repository) tracks.
Until then, you can also [move `scale_marginal_cost` into `playbook-library`](add-a-playbook-library.md#ship-the-library-in-this-repository) and add the playbook there.
Run the steps below from the `playbook-library/` folder of your Manta clone:

1. Save the playbook in `src/playbook_library/playbooks/`.
   Note that the stem of its filename becomes its id (e.g. `capacity-expansion` for `capacity-expansion.yaml`).
   The web app shows its `name` and `description`.
2. Write in `with` every setting that the playbook fixes, such as the aggregation of each solve.
   Declare an input for a value that decides which steps run or that several steps share, such as the solver.
   Give an input a default only if the default suits any model and leave it out of an input that depends on the model.
3. Run the tests of the library's playbooks, which check every playbook in that folder with its default inputs against the catalogue, without PyPSA:

   ```bash
   pixi run -e dev pytest src/playbook_library/tests/test_playbooks.py
   ```

The backend lists every playbook in that folder, so the web app offers yours once the backend runs with your change.

## Check the result

Your playbook is ready when all three checks pass:

1. `find_issues` returns no issue for the inputs you plan to run it with.
2. `Playbook.run` ends with a final revision, whose chain holds one revision for each step that ran.
3. For a playbook in `playbook-library`, `test_playbooks.py` passes.

To check a playbook in the whole stack, through the backend and the runner, follow [Run a playbook through the REST API](run-a-playbook-through-the-rest-api.md).
