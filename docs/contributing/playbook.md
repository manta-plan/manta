<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# playbook and playbook-library

This page states the boundaries which the two modelling packages, `playbook` and `playbook-library`, keep.
It also shows how to change the format of a playbook document and how to test a change to each package, both alone and in the whole stack.
[Installation: Blocks and playbooks](../installation/blocks-and-playbooks.md) shows how to set both up and run the example playbook.
To add a block to `playbook-library`, follow [Write and run a block](../howto/write-and-run-a-block.md), then [Ship the library in this repository](../howto/add-a-playbook-library.md#ship-the-library-in-this-repository).
To add a playbook to `playbook-library`, follow [Write and run a playbook](../howto/write-and-run-a-playbook.md#add-the-playbook-to-manta).
[Playbook syntax](../reference/playbook/syntax.md) describes every key of a playbook document.

## Keep the package boundaries

--8<-- "CONTRIBUTING.md:docs-playbooks"

## Write a block that uses PyPSA

--8<-- "playbook-library/README.md:docs-pypsa-blocks"

## Change the playbook document format

The models in `playbook/src/playbook/playbooks/syntax.py` define the format of a playbook document.
After you change them, write the JSON schema again.
Run this from the `playbook/` folder of your Manta clone:

```bash
uv run python -m playbook.playbooks.schema
```

While the committed `playbook.schema.json` differs from the models, `test_committed_schema_matches_playbook_doc` fails.
`pixi run docs-build` generates the [playbook schema](../reference/playbook/schema.md) page from that file.

## Test playbook

Run these commands from the `playbook/` folder of your Manta clone.

--8<-- "playbook/README.md:docs-testing"

## Test playbook-library

Run these commands from the `playbook-library/` folder of your Manta clone.
From `playbook` or the repository root, pixi uses the workspace at the root instead, which has no `dev` or `full` environment.

--8<-- "playbook-library/README.md:docs-testing"

## Check a change in the whole stack

A change to a block reaches Manta through the block image, so rebuild the image and run provisioning again before you run a playbook through the stack.
Bring the stack up from `docker/` with `docker compose --env-file ../backend/.env -f compose-dev-services.yaml up --build`, which rebuilds the image in `block-image-builder-pypsa` and runs `playbooks-provision`.
Then follow [Run a playbook through the REST API](../howto/run-a-playbook-through-the-rest-api.md).
