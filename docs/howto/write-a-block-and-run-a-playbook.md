---
tags:
  - Modelling tool developers
description: Write a block in a playbook library of your own, and run a playbook with it in one Python process, without the rest of Manta.
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Write a block and run a playbook on your laptop

This guide shows how to write a block, register it in a playbook library, and run a playbook that uses it, with no part of Manta but the `playbook` package.

!!! warning "Work in progress"

    This guide is not written yet.
    The points below describe what it will contain.

The reader starts with a script for one part of their workflow, Python, and a clone of this repository, and has not installed the rest of Manta.
They finish with a block in a playbook library of their own, a catalogue that describes it, and a playbook that runs it on a data record on their laptop.

The guide will have these sections:

- Install `playbook` with its `run` extra, which a process needs to open `datarecord` stores.
- Write a block as a subclass of `MantaBlock` that sets `ENV`, `CONFIG` (a subclass of `ConfigSchema`), and `DIMS` (a `BlockDims`), with a `run` method that gets a `datarecord` `Revision` and returns the revision it commits.
- Register the block in the `__init__.py` of the library with `register_lazy("<name>", "<module>:<class>")`, so a process finds it by name without importing it.
- Write the catalogue of one environment with `python -m playbook.blocks <library> > catalogue.json`, and run it again after every change to a block.
- Write a playbook as a YAML document with `name` and `steps`, and read it with `Playbook.from_yaml(path)`.
- Check the playbook against its inputs with `find_playbook_issues(playbook, inputs)`.
- Run it with `playbook.run(revision, inputs)`, which runs each block in the current process, and read the chain of revisions it leaves in the store.

Today these parts are in three places:

- The [playbook README](https://github.com/manta-plan/manta/blob/main/playbook/README.md) describes a block, its registration, a playbook, and a run from Python.
- The [playbook-library README](https://github.com/manta-plan/manta/blob/main/playbook-library/README.md) lists the steps to add a block and a playbook to that library, and its `catalogue` pixi task.
- [Blocks and playbooks](../installation/blocks-and-playbooks.md) runs the example playbook with `pixi run -e full python -m playbook_library.examples [directory]`.
