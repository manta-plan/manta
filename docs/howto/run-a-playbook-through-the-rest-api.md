---
tags:
  - Manta developers
description: Check a change to the backend, the runner, or a block from start to end, without the web app.
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Run a playbook through the REST API

This guide shows how to run a playbook on real model data on your own computer, through the REST API.
Use these steps to check a change to the backend, the runner, or a block from start to end, without the web app.
You need the [local stack](../installation/full-stack.md) set up.

## Start a run and follow it

You need three terminals: one for the Docker stack, one for the backend, and one for the requests.

1. In the first terminal, bring up the stack (from `docker/`) and leave it running so you can see the container logs:

    ```bash
    docker compose --env-file ../backend/.env -f compose-dev-services.yaml up
    ```

    Wait until the logs settle before going on.
    Two dashboards are then up, for following along in later steps:

    - Prefect, at [localhost:4200](http://localhost:4200): each run and the flow run of each of its steps, with their logs.
      It asks for the login in `PREFECT_API_AUTH_STRING` (`prefect:prefect` in `backend/.env`).
    - SeaweedFS, at [localhost:23646](http://localhost:23646): the `manta` bucket's files, such as the example data and the revisions runs write.

2. In the second terminal, start the backend (from `backend/`) and leave it running:

    ```bash
    uv run manta
    ```

3. In the third terminal, log in as the dev user and keep the token:

    ```bash
    export TOKEN=$(curl -s http://localhost:8000/v1/auth/login \
      -H 'Content-Type: application/json' \
      -d '{"username": "manta-admin", "password": "manta-admin"}' \
      | python3 -c 'import json, sys; print(json.load(sys.stdin)["access_token"])')
    ```

    The token expires after an hour.
    Repeat this step when a request returns `401`.

4. List the playbooks you can run, then look at one in detail.
    Each playbook has an `id` (the stem of its filename), such as `capacity-expansion`.
    The requests below take that id.
    Its [`name`](../reference/playbook/syntax.md#name) is the text the app shows.
    Its [`description`](../reference/playbook/syntax.md#description) is an empty string when the playbook has none.
    The detail has the playbook's inputs, its steps as written under `doc`, and the settings schema of each block under `blocks`:

    ```bash
    curl -s http://localhost:8000/v1/playbooks -H "Authorization: Bearer $TOKEN"
    curl -s http://localhost:8000/v1/playbooks/capacity-expansion -H "Authorization: Bearer $TOKEN"
    ```

    The steps are as their author wrote them, except for the settings that the installation sets.
    Under a [CPU limit on the block containers](../design/platform/orchestration.md#how-much-memory-and-cpu-a-block-may-use), these are the solver threads.

5. Check the inputs and settings of a run before you start it.
    The answer lists every issue, each naming its step and, where there is one, the input or the setting at fault.
    This request sets `expansion_mode` to `monthly`, which is not one of the playbook's expansion modes.
    The answer has `"valid": false` and one `inputs` issue on `expansion_mode`, which lists the modes it accepts:

    ```bash
    curl -s -X POST http://localhost:8000/v1/playbooks/capacity-expansion/validate \
      -H "Authorization: Bearer $TOKEN" \
      -H "Content-Type: application/json" \
      -d '{"inputs": {"expansion_mode": "monthly"}}'
    ```

    Sending `{}` instead checks the playbook with the default of each input, which has no issues.
    An answer without issues also has the plan of the run.
    `skipped_steps` lists the steps that the inputs leave out.
    `resolved_select` lists the dimension members selected for each step by path, including selections inherited from a parent step.
    Steps without a selection have no entry.
    `resolved_settings` has the settings that each remaining block step receives, including the values that the playbook sets from an input.
    The backend refuses a run that sets one of those, so do not send `resolved_settings` back as the `settings` of a run.

6. Create a run in manta-admin's [example project](../contributing/backend.md#example-data) (`33b9abe3-2f25-4824-89e2-5a3d93671b6c`), from the `base` revision of its `HRV-SVN-aggregated` data record.
    The committed `backend/.env` seeds only `HRV-SVN-beta`, so set `EXAMPLE_DATA_STORES=HRV-SVN-beta,HRV-SVN-aggregated` in `backend/.env` before you start the backend in step 2.
    By default, `capacity-expansion` groups each investment period into 730 segments and merges the buses by `country` and the assets by `technology_group`, so it needs a data record with those properties.
    `HRV-SVN-aggregated` has them and is already aggregated that way, so the run solves a small model.
    Each step writes its output as a new revision into that same data record.
    Leaving out `playbook.inputs` and `playbook.settings` runs the playbook with the default of each input, and each step with its `with`.
    `playbook.settings` has the settings of a step under its step path, such as `expansion_overnight`, which are merged into the step's `with`.
    Inputs or settings with issues are refused with a `422` listing the same issues the check above returns:

    ```bash
    curl -s -X POST http://localhost:8000/v1/runs \
      -H "Authorization: Bearer $TOKEN" \
      -H "Content-Type: application/json" \
      -d '{"project_uuid": "33b9abe3-2f25-4824-89e2-5a3d93671b6c", "playbook": {"id": "capacity-expansion"}, "data_record": {"store_url": "s3://manta/33b9abe3-2f25-4824-89e2-5a3d93671b6c/HRV-SVN-aggregated", "revision_uuid": "73b66d48-cdda-4822-b2e8-94da05279654"}}'
    ```

    Copy the returned `uuid` as `RUN_UUID`.

7. Follow the run.
    The first request returns the run's overall `status`, the `inputs`, `settings`, and `data_record` it was started with, and its `scenario`.
    The `scenario` is the one the request gave in `data_record`, or for a request without one, the scenario that points to the run's revision.
    The `inputs` and `settings` are as the request gave them, so you can post them again to start the same run.
    The second returns each step's `status`: `SKIPPED` when the run's inputs turn the step off, `NOT_STARTED` before it begins, `UNKNOWN` for a step that runs a nested playbook, and Prefect's own state from then on.
    A step that reused the output of an earlier run is `COMPLETED` with `cached` set to `true`.
    The response also has the step's `output` once the step has completed, or the `message` with its error if it failed.
    The third returns the playbook's own logs.
    The fourth returns those of one step, such as its solver log:

    ```bash
    curl -s http://localhost:8000/v1/runs/RUN_UUID -H "Authorization: Bearer $TOKEN"
    curl -s http://localhost:8000/v1/runs/RUN_UUID/steps -H "Authorization: Bearer $TOKEN"
    curl -s http://localhost:8000/v1/runs/RUN_UUID/logs -H "Authorization: Bearer $TOKEN"
    curl -s "http://localhost:8000/v1/runs/RUN_UUID/logs?step=expansion_overnight" -H "Authorization: Bearer $TOKEN"
    ```

    Repeat them until the run's `status` is `COMPLETED`.
    The Prefect dashboard shows the same run as it goes, as a `run-playbook` flow run with a `run-block` flow run for each step.

8. Each step that ran wrote a new revision into the project's data record, under `33b9abe3-2f25-4824-89e2-5a3d93671b6c/HRV-SVN-aggregated/layers/`, which you can browse in the SeaweedFS dashboard.
    The steps response names it as the step's `output` (`store_url` and `revision_uuid`).
    The revision of the last step that ran is the run's final result.

9. Tear down (from `docker/`, in the third terminal).
    This also stops the stack in the first terminal.
    Stop the backend in the second terminal with `Ctrl+C`:

    ```bash
    docker compose --env-file ../backend/.env -f compose-dev-services.yaml down
    ```

    The stack's volumes keep the database, the stored files, and the revisions this run wrote, so the next `up` starts where this one ended.

!!! warning "Reset the stack"
    To start again from empty volumes, add `-v`.
    This deletes every project, user, run, and stored file of the local stack.
    The backend downloads the example data again at its next start.

    ```bash
    docker compose --env-file ../backend/.env -f compose-dev-services.yaml down -v
    ```
