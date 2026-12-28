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
You need the local stack set up as [Installation: Full stack](../installation/full-stack.md) describes.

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
   Each playbook has an `id`, the stem of its filename, such as `capacity-expansion`.
   The requests below take that id.
   Its [`name`](../reference/playbook/syntax.md#name) is the text the app shows.
   Its [`description`](../reference/playbook/syntax.md#description) is an empty string when the playbook has none.
   The detail has the playbook's inputs, its steps as written under `doc`, the settings schema of each block under `blocks`, and under `expression_inputs` the inputs that each setting written as an expression reads:

   ```bash
   curl -s http://localhost:8000/v1/playbooks -H "Authorization: Bearer $TOKEN"
   curl -s http://localhost:8000/v1/playbooks/capacity-expansion -H "Authorization: Bearer $TOKEN"
   ```

   The steps are as their author wrote them, except for the settings that the installation sets.
   Under a [CPU limit on the block containers](../design/platform/orchestration.md#how-much-memory-and-cpu-a-block-may-use), these are the solver threads.

5. Check the inputs and settings of a run before you start it.
   The request names the project and the revision that the run would start from, because the backend also checks that the revision has the periods and the properties that the run refers to.
   This one is the `base` revision of the `HRV-SVN-aggregated` store in manta-admin's example project (`33b9abe3-2f25-4824-89e2-5a3d93671b6c`, see [Example data](../contributing/backend.md#example-data)).
   The answer lists every issue with a `code`, such as `inputs.invalid_value`, and a `message`.
   Each issue names its step by path, such as `plan/expansion_myopic`, and, where there is one, the input or the setting at fault.
   This request sets `expansion_mode` to `monthly`, which is not one of the playbook's expansion modes, and sets a solver that the playbook writes out:

   ```bash
   curl -s -X POST http://localhost:8000/v1/playbooks/capacity-expansion/validate \
     -H "Authorization: Bearer $TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"project_uuid": "33b9abe3-2f25-4824-89e2-5a3d93671b6c", "data_record": {"store_url": "s3://manta/33b9abe3-2f25-4824-89e2-5a3d93671b6c/HRV-SVN-aggregated", "revision_uuid": "73b66d48-cdda-4822-b2e8-94da05279654"}, "inputs": {"expansion_mode": "monthly"}, "settings": {"expansion_overnight": {"optimize_config": {"solver_options": {"solver": "ipx"}}}}}'
   ```

   The answer has `"valid": false` and two issues.
   The `settings.written_out` issue is on the setting `optimize_config.solver_options.solver` of `expansion_overnight`, because a run cannot change a value that the playbook writes out.
   The `inputs.invalid_value` issue is on `expansion_mode` and lists the modes it accepts.

   Leaving out `inputs` and `settings` checks the playbook with the default of each input, which has no issues.
   A period that the revision does not have, such as `"inputs": {"period": 2045}`, is a `dims.member_missing` issue on the input.
   The answer also has the plan of the run:

   - `skipped_steps` lists the path of each step that the inputs leave out.
   - `skipped_inputs` lists the inputs that the `if` of an input leaves out, such as `period` with `"expansion_mode": "myopic"`.
     A run drops a value that it gives a skipped input.
   - `resolved_select` lists the dimension members selected for each step by path, including selections inherited from a parent step.
     Steps without a selection have no entry.
   - `resolved_settings` has the settings that each remaining block step receives.
   - `available_properties` lists, for each remaining block step, the names that its settings can use for a property of the data record, by dimension.
     They include the properties that earlier steps create.

   An issue with a setting or with a label of the data record leaves the plan in the answer.
   `resolved_settings` leaves out a setting that a run cannot apply, such as one that the playbook writes out, but keeps the other settings of the run.
   An issue with an input value, a reference, or the structure of the playbook leaves `skipped_steps`, `resolved_select`, `resolved_settings`, and `available_properties` as `null`, and an issue that prevents the check of the inputs, such as a reference to an unknown input, leaves `skipped_inputs` as `null` too.
   Do not send `resolved_settings` back as the `settings` of a run.
   It includes the values that the playbook sets, and the backend refuses a run that sets one of those.

6. Create a run from the same revision.
   By default, `capacity-expansion` aggregates the time series into 730 segments in each investment period and merges the buses by `country` and the assets by `technology_group`, so it needs a store with those properties.
   `HRV-SVN-aggregated` has them and is already aggregated that way, so the run solves a small model.
   Each step writes its output as a new revision into that same store.
   Leaving out `playbook.inputs` and `playbook.settings` runs the playbook with the default of each input, and each step with its `with`.
   `playbook.settings` has the settings of a step under its step path, such as `expansion_overnight`, and they are merged into the step's `with`.
   Inputs or settings with issues are refused with a `422` whose `detail` has the code `run.has_issues`, a `message`, and under `issues` the same issues the check above returns:

   ```bash
   curl -s -X POST http://localhost:8000/v1/runs \
     -H "Authorization: Bearer $TOKEN" \
     -H "Content-Type: application/json" \
     -d '{"project_uuid": "33b9abe3-2f25-4824-89e2-5a3d93671b6c", "playbook": {"id": "capacity-expansion"}, "data_record": {"store_url": "s3://manta/33b9abe3-2f25-4824-89e2-5a3d93671b6c/HRV-SVN-aggregated", "revision_uuid": "73b66d48-cdda-4822-b2e8-94da05279654"}}'
   ```

   Copy the returned `uuid` as `RUN_UUID`.

   Every refused request has a `code` and a `message` under `detail`, such as this answer to a user who already has as many active runs as the instance allows:

   ```json
   {"detail": {"code": "run.limit_reached", "message": "Active run limit reached (2). Wait for one of your runs to finish, or stop one, then try again."}}
   ```

   A request body with a misspelt or missing key is refused with a `422` and the code `request.invalid`, with one issue under `issues` for each key at fault and its `path`, such as `["body", "playbook", "config"]`.

7. Follow the run.
   The first request returns the run's overall `status` and the `inputs`, `settings`, and `data_record` it was started with, and its `scenario` when the request gave one in `data_record`.
   The `inputs` and `settings` are as the request gave them, so you can post them again to start the same run.
   The second returns each step's `status`: `SKIPPED` when the run's inputs turn the step off, `NOT_STARTED` before it begins, and Prefect's own state from then on, plus its `output` record once it has completed, or the `message` with its error if it failed.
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

8. Each step that ran wrote a new revision into the project's store, under `33b9abe3-2f25-4824-89e2-5a3d93671b6c/HRV-SVN-aggregated/layers/`, which you can browse in the SeaweedFS dashboard.
   The steps response names it as the step's `output` (`store_url` and `revision_uuid`).
   The last step that ran holds the run's final record.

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
