---
tags:
  - Modelling tool developers
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Environments and playbook libraries

A block brings its own dependencies through an environment.
Manta runs the block in a container built from that environment.
This page explains how an environment becomes an image that a step runs in and how a playbook library reaches Manta.
It is for modelling tool developers who know Python.
It requires [The parts of Manta](../parts.md).

!!! warning "Work in progress: diagram"

    A diagram is planned here: Inside a block container.
    It answers what is in a block's image and what it calls, for modelling tool developers.

## Environments

The environment a block needs is defined in the block by name, such as `pypsa`.
That one name ties together the parts that make up an environment:

| Part                     | Where the name appears                                                      |
| ------------------------ | --------------------------------------------------------------------------- |
| The block                | Its `ENV` class attribute, `ENV = "pypsa"`                                   |
| The pixi environment     | `[environments]` in `playbook-library/pixi.toml`                            |
| The block image          | The `ENV_NAME` build argument of `docker/block-image.Dockerfile` and, in a local build, the image tag, `block-prefect-runtime:pypsa` |
| The image mapping        | An entry of `MANTA_ENV_IMAGES`, `pypsa=block-prefect-runtime:pypsa` in a local build |

Only `runner.config.exec_image` turns an environment name into an image, by looking the name up in `MANTA_ENV_IMAGES`.
`PrefectBlockRunner` passes that image with each `run-block` flow run, so one Docker work pool serves every environment.

The number of environments changes rarely, because each one is a set of dependencies such as a modelling framework.
Playbooks are user content and change all the time.
Manta therefore scales its infrastructure with the number of environments, never with the number of playbooks or users.
With one pool for all environments, a new environment needs a new image and an entry in the mapping, but no new pool or worker.

The [provisioning step](../platform/run-lifecycle.md#before-any-run) reads the mapping, pins each image to its digest, and gives the pinned mapping to the `run-playbook` deployment.
The playbook worker gets the mapping from that deployment with each run, so a new entry or a rebuilt image takes effect when the provisioning step runs again.

## The block image and the runner image

A block image is built in two stages of one Dockerfile, each of which is an image of its own.
The `bare` stage contains `playbook`, `playbook-library`, and the dependencies of one environment, but no Prefect.
It is the environment a block author tests against.
The `block-prefect-runtime` stage, the image that a step runs in, adds `runner`, which brings Prefect with it.

A block image needs Prefect because a Prefect worker never marks a flow run as completed itself.
The Prefect engine inside the container reports the final state and the result.
Without Prefect, a container would run its block, exit cleanly, and leave the flow run `PENDING`.
The [runner README](https://github.com/manta-plan/manta/blob/main/runner/README.md#why-block-containers-hold-prefect-and-why-the-bare-image-still-exists) gives the detail.

The `runner` image, built from `docker/runner-image.Dockerfile`, runs the provisioning step and both workers.
It contains `runner` and `playbook` but no playbook library.

## How a playbook library reaches Manta

A playbook library is a Python package of blocks and playbooks, with the dependencies of each environment that its blocks use.
Manta includes one, [`playbook-library`](../../reference/playbook/library.md), in the Manta repository.
A library reaches Manta in two parts: files that describe its blocks and playbooks, which the backend reads, and an image for each environment, which the runner starts.

The backend reads the catalogue and the playbooks of each library that the `MANTA_BLOCK_SOURCES` environment variable names.
It reads them as files and never imports the library, so it needs none of the dependencies of a block.
Each library still has to be installed with the backend, because the backend finds the files through the installed package.
The backend image contains a copy of `playbook-library`, so a new or changed playbook reaches a running system with a new backend.

The images are separate from the backend, so the code of a block reaches a running system with a new block image.
`docker/block-image.Dockerfile` copies `playbook` and `playbook-library` into each image that Manta builds.
A block of another library therefore runs only in an image that you build for its environment.
Because the two parts travel separately, a catalogue can describe a block that has no image yet: the backend lists and checks its playbooks, but cannot run them.

[Add a playbook library to Manta](../../howto/add-a-playbook-library.md) gives the steps for both parts.
[Deployment](../deployment/deployment.md) describes how the images reach the hosted instance.

With this in view, you can judge whether a new block fits an environment that exists or needs an environment, an image, and an entry in `MANTA_ENV_IMAGES` of its own.

## Playbook libraries outside this repository

!!! warning "Planned"

    We plan for a playbook library to build and publish the image of its blocks from a repository of its own and to reach a running backend without being installed there.
    [What Manta will become](../../roadmap/what-manta-will-become.md#playbook-libraries-outside-this-repository) lists the work it needs.
