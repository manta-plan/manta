<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Manta

<!-- --8<-- [start:docs-preamble] -->
[![Backend tests](https://github.com/manta-plan/manta/actions/workflows/backend-test.yml/badge.svg?branch=main)](https://github.com/manta-plan/manta/actions/workflows/backend-test.yml?query=branch%3Amain) [![Playbook tests](https://github.com/manta-plan/manta/actions/workflows/playbook-test.yml/badge.svg?branch=main)](https://github.com/manta-plan/manta/actions/workflows/playbook-test.yml?query=branch%3Amain) [![Runner tests](https://github.com/manta-plan/manta/actions/workflows/runner-test.yml/badge.svg?branch=main)](https://github.com/manta-plan/manta/actions/workflows/runner-test.yml?query=branch%3Amain) [![Documentation](https://readthedocs.org/projects/manta-plan/badge/?version=latest)](https://manta-plan.readthedocs.io/en/latest/) [![Licence](https://img.shields.io/github/license/manta-plan/manta)](https://github.com/manta-plan/manta/blob/main/LICENSE) [![REUSE status](https://api.reuse.software/badge/github.com/manta-plan/manta)](https://api.reuse.software/info/github.com/manta-plan/manta) [![pre-commit.ci status](https://results.pre-commit.ci/badge/github/manta-plan/manta/main.svg)](https://results.pre-commit.ci/latest/github/manta-plan/manta/main) [![Ruff](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/astral-sh/ruff/main/assets/badge/v2.json)](https://github.com/astral-sh/ruff) [![Conventional Commits](https://img.shields.io/badge/Conventional%20Commits-1.0.0-fe5196)](https://www.conventionalcommits.org/en/v1.0.0/)

Manta is an open-source platform, designed to make open-source energy modelling tools accessible to all.

For more details on the vision and roadmap, see our website: [https://manta-plan.org/](https://manta-plan.org/), and join the conversation on the [Manta community](https://community.manta-plan.org/).
<!-- --8<-- [end:docs-preamble] -->

> [!NOTE]
> This repository and the instructions below are for **developers**.
> If you want to use Manta or join as a beta tester, please wait for the MVP, which will be available at a public URL in the near future.

The [documentation](https://manta-plan.readthedocs.io/en/latest/) explains what Manta is, how it works, and what we plan to add.

<!-- --8<-- [start:docs-install] -->
## Running Manta locally

The quickest way to try Manta is to run the whole stack (frontend, backend, and all supporting services) in Docker.
If you want to work on the backend or frontend, see [Development setup](#development-setup) below instead.

### Prerequisites

- [Docker](https://docs.docker.com/get-docker/) with Docker Compose (Docker Desktop includes it; on Linux, add the [Compose plugin](https://docs.docker.com/compose/install/linux/))

### 1. Clone the repository

```bash
git clone https://github.com/manta-plan/manta.git
cd manta
```

### 2. Start Manta

From the repo root:

```bash
docker compose -f docker/compose-dev-fullstack.yaml --env-file backend/.env up --build
```

This command builds the images of the backend, the frontend, the datarecord session, the runner, and the blocks.
It then starts the backend and frontend along with Postgres, SeaweedFS (S3 storage), Prefect, Keycloak, and the playbook workers.
The backend starts a datarecord session container for each user and project when the project's page needs its data: the network, scenarios, and values the Build, Inspect, and Analyse tabs read.

All configuration comes from [`backend/.env`](https://github.com/manta-plan/manta/blob/main/backend/.env), which has working local defaults, so you fill in nothing.

The first run takes a while, because Docker builds the images and the backend downloads the example data on its first boot and puts it in SeaweedFS.
Wait until the `frontend` container has started.
Once the download has finished, each new account gets a project named **Croatia & Slovenia future energy plan** with a copy of the example data records.

### 3. Open Manta

Go to `http://localhost` (port 80) and log in as `manta-admin`, password `manta-admin`.
The app needs no other address: the frontend's Caddy serves the app and forwards `/v1` to the backend.
Caddy also checks each `/quack` request with the backend, then forwards it to the user's datarecord session.
To use another host port, set `FRONTEND_PORT` in [`backend/.env`](https://github.com/manta-plan/manta/blob/main/backend/.env).

The services also have their own UIs, which show what each service is doing:

| Service       | URL             | Notes                          |
| ------------- | --------------- | ------------------------------ |
| Backend API   | localhost:8000  | the API the app calls under `/v1` |
| Prefect       | localhost:4200  | playbook runs and their steps, login `prefect`/`prefect` |
| SeaweedFS     | localhost:23646 | buckets and stored files       |
| Keycloak      | localhost:8080  | admin console, `admin`/`admin` |

### Stopping

To stop the containers, press `Ctrl+C` in their terminal, or run from the repo root:

```bash
docker compose -f docker/compose-dev-fullstack.yaml --env-file backend/.env \
  down
```

This keeps your local data (database, stored files, Keycloak state), so the next `up` continues from it.

To delete the data volumes too and start from scratch next time, add `-v`:

```bash
docker compose -f docker/compose-dev-fullstack.yaml --env-file backend/.env \
  down -v
```

See [docker/README.md](https://github.com/manta-plan/manta/blob/main/docker/README.md) for details on each service.

### Development setup

When working on Manta, run the backend and frontend from source so changes reload on save, and keep only the supporting services in Docker.
Currently, a backend on the host cannot open a datarecord session, so the app shows a project's data only with the backend in Docker.
If you only work on the frontend, start `compose-dev-fullstack.yaml` in step 1 in place of `compose-dev-services.yaml` (same flags) and skip step 2.
That file runs the backend and the frontend's Caddy in Docker too.

> [!NOTE]
> The backend container from the setup above uses the same port (8000) as the backend dev server.
> Stop it first (see [Stopping](#stopping)), because Docker Desktop reports no error when both run.
> The frontend container is on port 80, so the Vite dev server (5173) can run beside it.

#### Prerequisites

In addition to Docker:

- [uv](https://docs.astral.sh/uv/getting-started/installation/) (it installs the right Python for you)
- [Node.js](https://nodejs.org/en/download) and pnpm (run `corepack enable pnpm` to get the version pinned in [`frontend/package.json`](https://github.com/manta-plan/manta/blob/main/frontend/package.json), or see the [pnpm docs](https://pnpm.io/installation))

#### 1. Start the services

From the repo root:

```bash
docker compose -f docker/compose-dev-services.yaml --env-file backend/.env up
```

This starts everything except the backend and frontend.
Leave it running and wait until the logs settle.
Stop it the same way as above, using `compose-dev-services.yaml` in place of `compose-dev-fullstack.yaml`.

#### 2. Start the backend

In a second terminal:

```bash
cd backend
uv sync
uv run uvicorn manta.main:app --reload --host 0.0.0.0 --port 8000
```

On startup the backend applies database migrations, creates the storage bucket, and checks that Prefect is reachable, then serves the API on `localhost:8000`.
`--reload` restarts it whenever you save a file under `backend/`.
This command runs one process, whatever `APP_WORKERS` sets.
To serve the backend from several workers, as a deployed instance does, run `uv run manta` instead.

When this backend opens a datarecord session, it starts the session's container but cannot reach it, because the container's name only resolves inside the Docker network.
Step 1 doesn't build the session's image either.
Without it the backend answers `The backend failed to continue the stream`.
The command of [2. Start Manta](#2-start-manta) builds that image.

#### 3. Start the frontend

In a third terminal:

```bash
cd frontend
pnpm install
pnpm dev
```

The dev server proxies `/v1` requests to the backend on `localhost:8000`.
It proxies `/quack` to the Caddy of the compose stack's frontend on `localhost:80`, which checks the request with the backend and forwards it to the user's datarecord session.
That Caddy is the `frontend` service of `compose-dev-fullstack.yaml`, which runs only with the backend container.
Set `QUACK_PROXY_URL` if that service is published on another port.
Open `localhost:5173` and log in as above.
With the backend of step 2 you can log in, but a project's page gets no data.
For more on each part, see [backend/README.md](https://github.com/manta-plan/manta/blob/main/backend/README.md) and [frontend/README.md](https://github.com/manta-plan/manta/blob/main/frontend/README.md).
<!-- --8<-- [end:docs-install] -->

## Testing a pull request

Use this walk-through to check a change end to end in the browser, whether it is your own or someone else's.
It takes about fifteen minutes once the stack is up.

### 1. Start the PR's stack

Check out the PR's branch (`gh pr checkout <number>`), then follow [Running Manta locally](#running-manta-locally) with `up --build`, so the images are built from that branch.

The volumes keep the database, Keycloak, and the example data between runs.
When the PR touches the database, the realm, or the example data, start from clean volumes (`down -v`, see [Stopping](#stopping)) so you test what a new user gets.

### 2. Know what the app talks to

The frontend asks the backend (`/v1`) for login, the Projects page, the Run tab (playbooks and runs), a project's data records, and its datarecord session.
The Build, Inspect, and Analyse tabs send SQL to `/quack`, which reaches the user's datarecord session.

This explains what you see in the app:

- A project opens the data record it names, else `HRV-SVN-beta`, else its first.
  The backend copied the example data records into the project when it created the project.
  `HRV-SVN-beta` holds the results of two `capacity-expansion-plus-dispatch` runs, one on the base case and one on the scenario `low-cost-offshore-wind`, made on a deployed instance, as references that Inspect and Analyse show.
- The Example project of every new account, guests included, lists both runs on the Run tab, finished, with their steps and logs.
  The backend serves them from snapshots in its database, so they have no flow run in Prefect.
  `manta-admin`'s project has no example run, because the backend creates that project at startup, not at first login.
- The Run tab offers the two library playbooks, **Long-term planning** (`capacity-expansion`) and **Long term + short term planning** (`capacity-expansion-plus-dispatch`).
  Both set their aggregation in the `with` of each step: the number of segments that the `time_segments` input gives, 730 by default, buses merged by `country` and assets by `technology_group`.
  The run form shows these values greyed out, because a run cannot change a value that the `with` of a step sets.
- A run executes on a copy of the data record the project shows, in the backend's own storage.
  You do not pick the data record when you create a run.
  When the run completes, the frontend asks the backend to publish its results as references of that data record, and Inspect and Analyse list them after the next refresh.
- A run starts from the current revision of the scenario you pick, or from the record's root scenario, the base case, by default.
  The run list and the run page show the scenario and the short form of the run's ID, such as `1a2b3c4d`.
  Inspect and the Analyse run pickers name the results of the run by the same scenario and short ID, with the time you started the run.
- A scenario you draft on Build is kept in your browser's local storage until you save it to the project.
  A saved scenario is a scenario of the project's data record, with the changes of the draft committed to it, and it is listed like any other.
  A draft with a new entity cannot be saved yet, because the datarecord session has no operation that adds an entity.
  Creating entities is switched off for the MVP, so the toolbar's **Add an entity** button is disabled.
- The feedback dialog posts to the backend, which forwards it to a Google Apps Script web app.
  Without `FEEDBACK_SCRIPT_URL` and `FEEDBACK_SCRIPT_SECRET` (in `backend/.env` locally, from GitHub on a deployed instance), the backend answers `503` and nothing is sent.

### 3. Walk through the app

1. **Log in** at `http://localhost` as `manta-admin` with password `manta-admin`, or choose **Continue as guest**.
2. Open **Croatia & Slovenia future energy plan** from the Projects page.
   Older accounts may still see **Example project**.
3. **Explore Build.** Click through the Record tree, a tile, or a table cell to open level pages, and open the table, the map, and the chart full screen.
   Everything here only reads.
4. **Draft a scenario.** In the Scenarios panel, click **+** to create a scenario, and on a level page click **Change…** in the toolbar to add a change to it.
   On an entity's page, the pencil beside an attribute in the Attributes table opens the same dialog for that entity and attribute, with its current value filled in.
   The same pencil shows in the cells of a component or carrier table, whose editable columns carry a small pencil in their header.
   The scenario appears as a draft.
   Hover the draft and click **Save to the project** to make it a scenario of the project.
   The scenario then shows in the Scenarios panel, and the draft is removed.
   An entity that has no value to change for a **multiply** or **add** is left out, and the panel says how many.
   A multiply or add on many entities that hold a time series is large, so the panel first says how long the save takes, over 2 MB, and refuses one over 25 MB.
5. **Create a run** on the Run tab, with **New run**:
   - Scenario: any
   - Playbook: **Long term + short term planning**
   - Expansion mode: `overnight`
   - Dispatch period: `2050`

   Then click **Create Run**.
   This opens a draft run with its steps (blocks).
   With the overnight mode, the myopic and perfect foresight expansion steps do not run.

   On the example project, merging the buses by `country` gives two regions, Croatia and Slovenia.
   The capacity expansion solves by the 730 segments, and the rolling horizon dispatch solves every hour of 2050.
   Leave the steps at their defaults.
   Click a step to open its settings below the flow diagram.
   Select another step to switch settings, or drag the top edge of the drawer to resize it.
   Use the chevron at the top right to collapse the run details and give the diagram more space.
   As a guest or a new account, you can compare the steps and settings of the finished example run with those of your run.
   It ran with the same defaults as a new run, so its dispatch solved windows of 336 hours that overlap by 168.
6. **Start the run** (**Start run**) and watch the steps go through to completed.
   Logs appear once the run starts.
   Close the settings drawer to see them, or select an earlier run in the sidebar to see its logs.
   The page can lag behind the run, so use **Refresh** in the logs panel if it still shows a step as running.
   The Prefect UI at `localhost:4200` shows each step's flow run and logs, and asks for the login in `PREFECT_API_AUTH_STRING` (`prefect:prefect` in `backend/.env`).
7. **Open Inspect.**
   Before you select a run, check that the page asks you to choose one and the record tree shows "No run selected".
   In the **Scenarios** panel, expand the example run under **Base case** by selecting its date and time.
   If a run shows an ID in place of the date and time, select the ID to expand it.
   Select **Overnight capacity expansion** or **Rolling horizon dispatch** beneath the run.
   Check that the page names the selected result and shows its record tree and charts.
   If the project has no results yet, check that Inspect directs you to the **Run** tab.
   Once your own run has completed, its results appear here too, after the frontend refreshes the list.
   Inspect lists them under the run, which it names by the time you started it, its playbook, and the short form of its ID, such as `1a2b3c4d`.
8. **Open Analyse**, open a built-in dashboard from the Dashboards panel, and add charts to it from the Elements panel.
   The charts show the same results.
9. **Open the feedback dialog** and check it opens, takes a message, and closes.

### What works today

| What | Works | Not yet |
| --- | --- | --- |
| Playbooks | `capacity-expansion` and `capacity-expansion-plus-dispatch` are offered, and `capacity-expansion-plus-dispatch` has run from the app on a deployed instance with its default settings | Other inputs and settings. `capacity-expansion` on `HRV-SVN-aggregated` is covered through the API, see [Run a playbook through the REST API](docs/howto/run-a-playbook-through-the-rest-api.md) |
| Data records | `HRV-SVN-beta` is the only one listed, and opens by default | Any other record |
| Data shown in Build, Inspect, and Analyse | `HRV-SVN-beta`, and the results of your own finished run in Inspect and Analyse, after the frontend refreshes | Any other record, which has no results |
| Scenarios | Viewing the scenario, drafting, editing, and removing scenarios and changes in the browser, saving a draft of value changes to the project, and running a playbook from a saved scenario | Creating entities and saving a draft with a new entity |
| Login | Username and password, and guest | |
| Privacy policy | A static page at `/privacy`, linked from the login card, the Help menu, and the home sidebar. Its text is `frontend/src/features/legal/privacy-policy.md` | Editing the text from the app: change that file in a PR |

If you check another playbook, record, or mode, add what you found to this table in your PR.

### Latest playbook test

Last run on 2026-12-08, from 12:11 to 13:40 UTC, then a rerun of #6 from 13:53 UTC.
Each playbook ran once per expansion mode, one run at a time, on the local Docker stack (Docker VM limit 7.6 GiB).
All runs used the data record `HRV-SVN-full-res-incl-results` with default settings.
Every validate call returned `valid: true`, and every run was created.

| # | Playbook | Mode | Result | Duration | Started (UTC) |
| --- | --- | --- | --- | --- | --- |
| 1 | `capacity-expansion` | overnight | Ready | 15 min 42 s | 12:12 |
| 2 | `capacity-expansion` | myopic | Fails: model error | 14 min 2 s | 12:28 |
| 3 | `capacity-expansion` | perfect | Ready | 13 min 52 s | 12:42 |
| 4 | `capacity-expansion-plus-dispatch` | overnight | Ready | 18 min 40 s | 12:56 |
| 5 | `capacity-expansion-plus-dispatch` | myopic | Fails: model error | 5 min 40 s | 13:15 |
| 6 | `capacity-expansion-plus-dispatch` | perfect | Fails: out of memory | 18 min 39 s | 13:21 |
| 6 (rerun) | `capacity-expansion-plus-dispatch` | perfect | No result: the stack froze | at least 10 min 19 s | 13:53 |

Durations run from run creation to the final status.

**Ready:** the overnight mode of both playbooks, and the perfect mode of `capacity-expansion`.

**Errors:**

- **Myopic mode (#2, #5)** fails in the `expansion_myopic` step, during spatial aggregation and before the solver starts, see [#661](https://github.com/manta-plan/manta/issues/661):

  ```text
  ValueError: Lines merge with `s_nom_min` above `s_nom_max` into ['merged_way/105899469-220+1']
  ```

  Overnight and perfect aggregate the same record without this error.
- **`capacity-expansion-plus-dispatch` with perfect mode (#6)** fails in the `dispatch` step, after `expansion_perfect` has completed.
  On the first attempt, a Prefect API request timed out during `dispatch` and returned `500 Internal Server Error`.
  The runner does not retry it, so the whole run failed and `dispatch` was cancelled.
  On the rerun, the Docker VM reached its memory limit about 10 minutes in, and the backend, Prefect and Docker stopped answering.
  Both point to memory, not to the model.
  Whether it passes with more memory is not known yet. To find out, rerun it with a larger Docker/WSL memory limit, or on `HRV-SVN-aggregated`.

Running two full-resolution runs at the same time also ran the Docker VM out of memory, so run them one at a time.

### If something breaks

Say which PR or commit you tested, the step, and what you expected against what you saw, with a screenshot.
To see what the backend logged:

```bash
docker compose -f docker/compose-dev-fullstack.yaml --env-file backend/.env \
  logs --tail 100 backend
```

The same works for `frontend` (Caddy) and the workers.
A datarecord session container is named `datarecord-session-<uuid>`.
To tell a frontend fault from a backend one, drive a run without the web app, as [Run a playbook through the REST API](docs/howto/run-a-playbook-through-the-rest-api.md) shows.

## Repository structure

This repository holds the backend, the frontend, the playbook packages, and the deployment tooling:

| Folder | Contents |
| --- | --- |
| [`backend/`](backend/README.md) | The Python and FastAPI backend. |
| [`frontend/`](frontend/README.md) | The React and Vite frontend. |
| [`runner/`](runner/README.md) | The Prefect runtime that executes playbooks. |
| [`playbook/`](playbook/README.md) | The framework that defines what a block and a playbook are. |
| [`playbook-library/`](playbook-library/README.md) | The blocks and playbooks Manta ships, built on PyPSA. |
| [`datarecord-session/`](datarecord-session/README.md) | The service that runs read-only SQL on a project's data records, one container per user and project. |
| [`docker/`](docker/README.md) | The Compose files of the stack (Postgres, SeaweedFS, Prefect, Keycloak), local and deployed. |
| `docs/` | The documentation site, built with Zensical from `mkdocs.yml`. |
| `scripts/deploy/` | The scripts the Deploy workflow runs to set up a VM. |
| `tools/docs/` | The scripts that generate parts of the docs site. |
| `tools/feedback-apps-script/` | The Google Apps Script that receives the feedback dialog's messages. |
| [`tools/user-sync/`](tools/user-sync/README.md) | The scripts that create user accounts from a Google Sheet. |

Each linked README has the setup instructions of its folder.
`playbook/` and `playbook-library/` are standalone Python packages that know nothing about the Manta app.
They live here for now, but are written to move to their own repositories.

See [CONTRIBUTING.md](CONTRIBUTING.md) for coding standards and architecture.
To deploy the core team's internal test instance, see [Test deployment](docs/contributing/test-deployment.md).
