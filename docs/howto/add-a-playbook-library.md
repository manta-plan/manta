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

This guide shows how to make the blocks and playbooks of a playbook library of your own run in Manta.
Before you start, make sure you can [Write and run a block](write-and-run-a-block.md) and [Write and run a playbook](write-and-run-a-playbook.md), and that you can [install the full Manta stack](../installation/full-stack.md).

The backend offers the blocks and playbooks of every playbook library that `MANTA_BLOCK_SOURCES` names, which it reads as files from each installed package without importing it, so your library can stay in a repository of its own.
You still need to install it with the backend.
In Manta, blocks run in Docker images containing the dependencies they need; [Environments and playbook libraries](../design/playbooks/environments.md) explains how an environment becomes the image that a step runs in.
Currently, Manta builds its block images from `playbook-library` alone, so the backend lists and checks the playbooks of your library, but a block of your library runs only once its environment has an image of its own (e.g. [one you build](#build-an-image-for-your-blocks)).
We plan to have each playbook library build and publish the image of its blocks, which [What Manta will become](../roadmap/what-manta-will-become.md#playbook-libraries-outside-this-repository) tracks.
Until then, you can also [move your blocks into `playbook-library`](#ship-the-library-in-this-repository), whose images Manta builds.

## Add the library to the backend

The backend finds a library through its installed package, so the package folder of your library (e.g. `my-library/src/my_library/`) needs two things:

- `catalogue.json`, [the catalogue of every block of your library](write-and-run-a-block.md#describe-the-block-in-a-catalogue), which you commit and write again after every change to a block.
  Write it to `src/my_library/catalogue.json` rather than to the root of your library.
- A `playbooks/` folder with one YAML file for each playbook.
  Note that the stem of the filename is the playbook's id (e.g. `long-term-expansion` for `long-term-expansion.yaml`).

To add the library, from `backend/` in your Manta clone:

1. Make the package of your library visible to the backend's Python, either by installing it in the backend's environment (e.g. with `uv add --editable`, which needs a `pyproject.toml` in your library) or by putting its `src` folder on `PYTHONPATH`, as the backend's integration tests do for their test block library.
2. Add the package name of your library to the comma-separated `MANTA_BLOCK_SOURCES` in `backend/.env`, and the name of its logger to `MANTA_BLOCK_LOGGERS`, so that the log messages of your blocks reach the log of each step:

    ```text
    MANTA_BLOCK_SOURCES=playbook_library,my_library
    MANTA_BLOCK_LOGGERS=playbook_library,pypsa,linopy,my_library
    ```

3. Restart the backend, because it reads the libraries once, at start-up.
    With your library on `PYTHONPATH`, the command is:

    ```bash
    PYTHONPATH=../../my-library/src uv run manta
    ```

    Run it on the host, as here, because the backend image that `backend/Dockerfile` builds contains `playbook-library` but no library outside the repository.

The backend refuses to start if a library is not installed, has no `catalogue.json`, describes a block name differently from another library, or ships a playbook with the same file stem as another library, so give your blocks and playbooks names that `playbook-library` does not use.
Provisioning reads `MANTA_BLOCK_LOGGERS`, so bring the stack up again after you change it, as described in step 6 of [Add an environment](#add-an-environment).

## Build an image for your blocks

`run-block` imports each block from the `module:Class` that the run's catalogue gives for it, in the image that `MANTA_ENV_IMAGES` maps the block's `ENV` to.
That image needs your library and its dependencies, `playbook` with its `run` extra, `runner`, and Prefect, which reports the state of each step from inside the container.
`docker/test-block-image.Dockerfile` builds such an image for the test block library of the backend's integration tests, with no pixi environment, so it is the shortest example to start from.
To give your blocks an image:

1. Set `ENV` on each block to a name of your own (e.g. `ENV = "my_env"`) and write the catalogue again.
2. Build an image for `my_env` that starts from the Prefect image of the stack (e.g. `prefecthq/prefect:3.8.3-python3.12`), installs `playbook[run]`, `runner`, and the dependencies of your library, puts your library on `PYTHONPATH`, and sets `PLAYBOOK_ENV=my_env`, as `test-block-image.Dockerfile` does for its library.
3. Map the environment to the image in `MANTA_ENV_IMAGES` and bring the stack up again, as described in steps 5 and 6 of [Add an environment](#add-an-environment).

## Ship the library in this repository

The block images that Manta builds contain `playbook-library`, whose package `playbook_library` is already listed in the `MANTA_BLOCK_SOURCES` environment variable.
So, to run your blocks in those images, move your library's code into `playbook-library`.
Run the steps below from the `playbook-library/` folder of your Manta clone:

1. Put each block in a module of its own under `src/playbook_library/` and register it in `src/playbook_library/__init__.py` with `register_lazy("your_block", "playbook_library.your_module:YourBlock")`.
2. Write the catalogue again, in the environment the blocks run in:

    ```bash
    pixi run -e pypsa catalogue
    ```

    The task overwrites `src/playbook_library/catalogue.json`, which the backend reads.

3. Put each playbook in `src/playbook_library/playbooks/`, as described in [Add the playbook to Manta](write-and-run-a-playbook.md#add-the-playbook-to-manta).
4. Add a test for each block to `src/playbook_library/tests/test_library.py`, as described in [Test playbook-library](../contributing/playbook.md#test-playbook-library).
5. If your blocks call a modelling framework other than PyPSA, add the name of its logger to `MANTA_BLOCK_LOGGERS` in `backend/.env`, so its log messages reach the log of each step:

    ```text
    MANTA_BLOCK_LOGGERS=playbook_library,pypsa,linopy,your_framework
    ```

    Your blocks log under `playbook_library` already.

If your blocks need dependencies that the `pypsa` environment lacks, add an environment for them before you go on.

## Add an environment

An [environment](../design/playbooks/environments.md#environments) is a set of dependencies that blocks run in (e.g. a modelling framework and its solver).
Its name ties together the block's `ENV`, a pixi environment, a block image, and an entry of `MANTA_ENV_IMAGES`.
To add one, called `your_env` here:

1. In `playbook-library/pixi.toml`, declare its dependencies in a feature and add an environment for it:

    ```toml
    [feature.your_env.dependencies]
    your-framework = ">=1,<2"

    [environments]
    your_env = ["your_env"]
    ```

    Run `pixi install -e your_env` from `playbook-library/` and commit the new `pixi.lock`, because the block image installs the environment from the lock file alone.

2. Set `ENV = "your_env"` on each block that runs in it.
3. Write a catalogue in each environment with `python -m playbook.blocks playbook_library` and combine them with `merge_catalogues` into `src/playbook_library/catalogue.json`,
    because the `catalogue` task of `pixi.toml` writes the catalogue of one environment only.

4. In `docker/compose-dev-services.yaml`, copy the `block-image-builder-pypsa` service as `block-image-builder-your_env`.
    Set its `ENV_NAME` build argument to `your_env` and its `image` to `${MANTA_BLOCK_PREFECT_RUNTIME_IMAGE_YOUR_ENV}`.
    Add the new service to the `depends_on` of `playbooks-provision`, so provisioning waits for its image.

5. In `backend/.env`, name the image and map the environment to it in `MANTA_ENV_IMAGES`:

    ```text
    MANTA_BLOCK_PREFECT_RUNTIME_IMAGE_YOUR_ENV=block-prefect-runtime:your_env
    MANTA_ENV_IMAGES=pypsa=block-prefect-runtime:pypsa,your_env=block-prefect-runtime:your_env
    ```

6. Bring the stack up again from `docker/`, which builds the new image and runs `playbooks-provision`:

    ```bash
    docker compose --env-file ../backend/.env -f compose-dev-services.yaml up --build
    ```

    Provisioning pins each image in `MANTA_ENV_IMAGES` to its digest, so run it again after every rebuild of a block image.

The hosted instance needs the image in `.github/workflows/publish-images.yml` and in `docker/compose-deploy.yaml` as well.
See [Changing a running system](../design/deployment/deployment.md#changing-a-running-system) for more information.

## Check the result

Run one of your playbooks [through the REST API](run-a-playbook-through-the-rest-api.md), with the id of your playbook (the stem of its filename).
Your library runs in Manta when:

1. `GET /v1/playbooks` lists your playbook.
2. The run's `status` ends as `COMPLETED`, with an `output` revision for each of your steps.
3. The log of each of your steps, from `/v1/runs/RUN_UUID/logs?step=<step id>`, shows the log messages of your blocks.
