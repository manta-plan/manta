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

This guide shows how to write a block, register it in a playbook library, and run it on a data record from a terminal, without the rest of Manta.

!!! warning "Work in progress"

    This guide is not written yet.
    The points below describe what it will contain.

The reader starts with a script for one part of their workflow and a data record in a local directory or an `s3://` store.
They finish with a block in a playbook library of their own, a catalogue that describes it, and the revision it wrote.

The guide will cover:

- Install `playbook` with its `run` extra.
- Write a subclass of `MantaBlock` with `ENV`, `CONFIG`, `DIMS`, and a `run` method.
- Register the block with `register_lazy` in the `__init__.py` of the library.
- Write the catalogue with `python -m playbook.blocks <library> > catalogue.json`, and combine the catalogues of several environments with `merge_catalogues`.
- Run the block with `python -m playbook.blocks.run_one`, passing its settings with `--config` and its library with `--source` or `MANTA_BLOCK_SOURCES`.
- Read the new revision from the `MANTA_BLOCK_RESULT` line and the exit code.

Until then, the [playbook README](https://github.com/manta-plan/manta/blob/main/playbook/README.md) covers these steps under Writing a block, Running one block, and Describing every block at once.
