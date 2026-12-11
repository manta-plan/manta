---
tags:
  - Modelling tool developers
description: Run one block, or write the catalogue of a playbook library, from a terminal, and run a playbook from a Python script.
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Run a block or a playbook from a terminal

This guide shows how to run one block, describe the blocks of a playbook library, and run a playbook, from a terminal and without the rest of Manta.

!!! warning "Work in progress"

    This guide is not written yet.
    The points below describe what it will contain.

The reader starts with a playbook library, a data record in a local directory or an `s3://` store, and the environment that their blocks need.
They finish with the revision that a block or a playbook wrote, and know where to find it.

The guide will have these sections:

- Run one block with `python -m playbook.blocks.run_one <block> --source <library> --revision '{"store": "<store>", "id": "<revision>"}'`, inside the environment that the block needs.
- Pass the settings of the block as JSON with `--config`.
- Name the library with `--source`, once for each library, or with `MANTA_BLOCK_SOURCES` as a comma-separated list of modules.
- Read the result from the `MANTA_BLOCK_RESULT` line on standard output, which contains the store and the id of the new revision, and from the exit code.
- Describe the blocks of one environment with `python -m playbook.blocks <library> > catalogue.json`, and combine the files of several environments with `merge_catalogues`.
- Run a playbook from a Python script that calls `Playbook.run`, as `python -m playbook_library.examples [directory]` does for the example playbook.

Today the [playbook README](https://github.com/manta-plan/manta/blob/main/playbook/README.md) describes the first two commands, under Running one block and Describing every block at once.

## Run a whole playbook with one command

!!! warning "Planned"

    This section describes work that is not built yet.
    [What Manta will become](../explanation/roadmap/what-manta-will-become.md#a-command-that-runs-a-playbook) lists the work it needs.

Currently, no command runs a whole playbook, so a playbook runs from Python.
We plan to add one, which [issue #122](https://github.com/manta-plan/manta/issues/122) tracks, and this guide then describes it.
