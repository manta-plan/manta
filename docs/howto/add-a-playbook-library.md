---
tags:
  - Modelling tool developers
description: Make the blocks and playbooks of your own playbook library available to run in Manta.
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Add a playbook library to Manta

This guide shows how to make the blocks and playbooks of a playbook library of your own available in Manta.

!!! warning "Work in progress"

    This guide is not written yet.
    The points below describe what it will contain.

The reader starts with a playbook library whose blocks and playbooks run on their laptop.
They finish with those playbooks listed in the web app and each block running in a container built from its environment.

Currently, Manta runs only `playbook-library`, so a library outside this repository cannot run in Manta.
Adding a library requires a change to this repository in three places:

- `docker/block-image.Dockerfile` copies `playbook-library` and installs one of its pixi environments into the image that a block runs in.
- `MANTA_ENV_IMAGES`, which `runner/src/runner/config.py` reads, maps the name of each environment to its image.
- The backend depends on `playbook-library`, and `MANTA_BLOCK_SOURCES` in its environment names `playbook_library`.
  The backend reads the library's `catalogue.json` and `playbooks` folder as files, without importing the library.

## Add a library from its own repository

!!! warning "Planned"

    This section describes work that is not built yet.
    [What Manta will become](../roadmap/what-manta-will-become.md#playbook-libraries-outside-this-repository) lists the work it needs.

We plan to let a library reach Manta from its own repository, which [issue #188](https://github.com/manta-plan/manta/issues/188) tracks.
Once that work is done, the guide will have these sections:

- Depend on the published `playbook` package and pin its version.
- Build and publish an image of the library's blocks and their dependencies, for Manta to build its runtime layer on.
- Name the environment of each block and map it to the published image.
- Send the catalogue and the playbooks of the library to Manta.
- Run a playbook of the library in Manta and check that each block runs in its own image.

To learn how a block brings its own dependencies to Manta today, see [Environments and playbook libraries](../design/playbooks/environments.md).
