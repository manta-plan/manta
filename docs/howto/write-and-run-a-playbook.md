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

This guide shows how to write a playbook, check it, and run it on a data record from Python, without the rest of Manta.

!!! warning "Work in progress"

    This guide is not written yet.
    The points below describe what it will contain.

The reader starts with a playbook library whose blocks run, as [Write and run a block](write-and-run-a-block.md) shows.
They finish with the chain of revisions that the playbook left in the store.

The guide will cover:

- Write a playbook as a YAML document with `name` and `steps`, and read it with `Playbook.from_yaml`.
- Check it against its inputs with `find_playbook_issues`.
- Run it with `Playbook.run`, which runs each block in the current process, as `python -m playbook_library.examples` does.
- Find the chain of revisions it wrote.

Until then, the [playbook README](https://github.com/manta-plan/manta/blob/main/playbook/README.md) covers these steps under Writing a playbook, Checking a playbook, and Running a playbook.

## Run a playbook with one command

!!! warning "Planned"

    This section describes work that is not built yet.
    [What Manta will become](../roadmap/what-manta-will-become.md#a-command-that-runs-a-playbook) lists the work it needs.

Currently, no command runs a whole playbook, so a playbook runs from Python.
We plan to add one, which [issue #122](https://github.com/manta-plan/manta/issues/122) tracks, and to describe it in this guide.
