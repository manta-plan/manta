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
It assumes you have read [The parts of Manta](../parts.md).

!!! warning "Work in progress: diagram"

    A diagram is planned here: Inside a block container.
    It answers what is in a block's image and what it calls, for modelling tool developers.

## Environments

A block names the environment it needs, such as `pypsa`.
That one name ties together the parts that make up an environment:

| Part                     | Where the name appears                                                      |
| ------------------------ | --------------------------------------------------------------------------- |
| The block                | Its `ENV` class attribute, `ENV = "pypsa"`                                   |
| The pixi environment     | `[environments]` in `playbook-library/pixi.toml`                            |
| The block image          | The `ENV_NAME` build argument of `docker/block-image.Dockerfile` and, in a local build, the image tag, `block-prefect-runtime:pypsa` |
| The image mapping        | An entry of `MANTA_ENV_IMAGES`, `pypsa=block-prefect-runtime:pypsa` in a local build |

Only `runner.config.exec_image` turns an environment name into an image, by looking the name up in `MANTA_ENV_IMAGES`.
`PrefectBlockRunner` passes that image with each `run-block` flow run, so one docker work pool serves every environment.

The number of environments changes rarely, because each one is a set of dependencies such as a modelling framework.
Playbooks are user content and change all the time.
So Manta scales its infrastructure with the number of environments, never with the number of playbooks or users.
With one pool for all environments, a new environment needs a new image and an entry in the mapping, but no new pool or worker.

The provisioning step reads the mapping, pins each image to its digest, and gives the pinned mapping to the `run-playbook` deployment.
The playbook worker gets the mapping from that deployment with each run, so a new entry or a rebuilt image takes effect when the provisioning step runs again.
[Before any run](../platform/run-lifecycle.md#before-any-run) describes the provisioning step.

## Two images

A block image is built in two stages, in one Dockerfile.
The `bare` stage contains `playbook`, `playbook-library`, and the dependencies of one environment, but no Prefect.
It is the environment a block author tests against.
The `block-prefect-runtime` stage adds `runner`, which brings Prefect with it, and is the image a step runs in.

A block image needs Prefect because a Prefect worker never marks a flow run as completed itself.
The Prefect engine inside the container reports the final state and the result.
Without Prefect, a container would run its block, exit cleanly, and leave the flow run `PENDING`.
The [runner README](https://github.com/manta-plan/manta/blob/main/runner/README.md#why-block-containers-hold-prefect-and-why-the-bare-image-still-exists) gives the detail.

The `runner` image, built from `docker/runner-image.Dockerfile`, runs the provisioning step and both workers.
It contains `runner` and `playbook` but no playbook library.

## How a playbook library reaches Manta

!!! warning "Work in progress"

    This section is an outline.
    The points below show its planned content.
    The text is still to write.

- A playbook library is a Python package of blocks and playbooks, with the dependencies of each environment that its blocks use.
  Today the only playbook library is `playbook-library`, in the Manta repository.
- The backend reads the playbooks and the catalogue of each library that `MANTA_BLOCK_SOURCES` names, as files, without importing the library.
  The backend depends on `playbook-library` by path.
  The backend image contains a copy of the library.
  So a new or changed playbook reaches a running system with a new backend.
- `docker/block-image.Dockerfile` copies `playbook` and `playbook-library` into the block image and installs the pixi environment that its `ENV_NAME` build argument names.
- On a laptop, the `block-image-builder-pypsa` service of `docker/compose-dev-services.yaml` builds the block image.
  `MANTA_ENV_IMAGES` in `backend/.env` maps `pypsa` to that image.
- For the hosted instance, `.github/workflows/publish-images.yml` builds the same image and pushes it to GitHub Container Registry as `manta-block-pypsa`, tagged with the commit SHA.
  `docker/compose-deploy.yaml` then sets `MANTA_ENV_IMAGES` to that image, for the backend and the provisioning step.
- For what adding a playbook library takes today, see [Add a playbook library to Manta](../../howto/add-a-playbook-library.md).

## Playbook libraries outside this repository

!!! warning "Planned"

    This section describes work that is not built yet.
    [What Manta will become](../../roadmap/what-manta-will-become.md#playbook-libraries-outside-this-repository) lists the work it needs.

- We plan for a playbook library to live in a repository of its own and to build and publish the image of its blocks there.
- Its catalogue and its playbooks then reach a running backend without a change to the Manta repository, which [issue #188](https://github.com/manta-plan/manta/issues/188) tracks.
