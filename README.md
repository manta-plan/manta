<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Manta

<!-- --8<-- [start:docs-preamble] -->
[![Backend tests](https://github.com/manta-plan/manta/actions/workflows/backend-test.yml/badge.svg?branch=main)](https://github.com/manta-plan/manta/actions/workflows/backend-test.yml?query=branch%3Amain) [![Playbook tests](https://github.com/manta-plan/manta/actions/workflows/playbook-test.yml/badge.svg?branch=main)](https://github.com/manta-plan/manta/actions/workflows/playbook-test.yml?query=branch%3Amain) [![Runner tests](https://github.com/manta-plan/manta/actions/workflows/runner-test.yml/badge.svg?branch=main)](https://github.com/manta-plan/manta/actions/workflows/runner-test.yml?query=branch%3Amain) [![Documentation](https://readthedocs.org/projects/manta-plan/badge/?version=latest)](https://manta-plan.readthedocs.io/en/latest/) [![Licence](https://img.shields.io/github/license/manta-plan/manta)](https://github.com/manta-plan/manta/blob/main/LICENSE) [![REUSE status](https://api.reuse.software/badge/github.com/manta-plan/manta)](https://api.reuse.software/info/github.com/manta-plan/manta) [![pre-commit.ci status](https://results.pre-commit.ci/badge/github/manta-plan/manta/main.svg)](https://results.pre-commit.ci/latest/github/manta-plan/manta/main) [![Ruff](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/astral-sh/ruff/main/assets/badge/v2.json)](https://github.com/astral-sh/ruff) [![Conventional Commits](https://img.shields.io/badge/Conventional%20Commits-1.0.0-fe5196)](https://www.conventionalcommits.org/en/v1.0.0/)

Manta is an open-source energy modeling tool, designed to make cutting-edge energy models accessible to all.

For more details on the vision and roadmap, see our website: [https://manta-plan.org/](https://manta-plan.org/)
<!-- --8<-- [end:docs-preamble] -->

> [!NOTE]
> This repository and the instructions below are for **developers**.
> If you want to use Manta or join as a beta tester, please wait for the MVP, which will be available at a public URL in the near future.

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

This builds the backend, frontend, and datarecord session images, as well as the runner and block images, and starts the backend and frontend along with Postgres, SeaweedFS (S3 storage), Prefect, Keycloak, and the playbook workers.
The backend starts a datarecord session container for each user and project when the project's page needs its data: the network, scenarios, and values the Build, Inspect, and Analyse tabs read.

All configuration comes from [`backend/.env`](backend/.env), which already has working local defaults.
Nothing needs to be filled in.

The first run takes a while: besides building the images, the backend downloads the example data on its first boot and puts it in SeaweedFS.
Wait until the `frontend` container has started.
Each new account gets an Example project with a copy of the example data records, once the download has finished.

### 3. Open Manta

Go to `localhost` (port 80) and log in as `manta-admin`, password `manta-admin`.
Everything goes through this one address: the frontend's Caddy serves the app and forwards `/v1` to the backend and checks `/quack` with the backend before it forwards it to the user's datarecord session, so there is nothing else to configure.
To use another host port, set `FRONTEND_PORT` in [`backend/.env`](backend/.env).

The services also have their own UIs, which help when you want to see what is happening under the hood:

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

This does not delete your local data (database, stored files, Keycloak state), so the next `up` picks up where you left off.

To wipe everything and start from scratch next time, add `-v` to also delete the data volumes:

```bash
docker compose -f docker/compose-dev-fullstack.yaml --env-file backend/.env \
  down -v
```

See [docker/README.md](docker/README.md) for details on each service.

### Development setup

When working on Manta, run the backend and frontend from source so changes reload on save, and keep only the supporting services in Docker.

> [!NOTE]
> The backend container from the setup above uses the same port (8000) as the backend dev server.
> Stop it first (see [Stopping](#stopping)).
> The frontend container is on port 80, so the Vite dev server (5173) can run beside it.

#### Prerequisites

In addition to Docker:

- [uv](https://docs.astral.sh/uv/getting-started/installation/) (it installs the right Python for you)
- [Node.js](https://nodejs.org/en/download) and pnpm (run `corepack enable pnpm` to get the version pinned in [`frontend/package.json`](frontend/package.json), or see the [pnpm docs](https://pnpm.io/installation))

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

#### 3. Start the frontend

In a third terminal:

```bash
cd frontend
pnpm install
pnpm dev
```

The dev server proxies `/v1` requests to the backend on `localhost:8000`, and `/quack` to the Caddy of the compose stack's frontend on `localhost:80`, which checks the request with the backend and forwards it to the user's datarecord session.
So the `frontend` service of `compose-dev-fullstack.yaml` has to run too; set `QUACK_PROXY_URL` if it is published on another port.
Open `localhost:5173` and log in as above.

If you only work on the frontend, you can skip step 2 and start the services with `compose-dev-fullstack.yaml` instead (same flags), which runs the backend and the frontend's Caddy in Docker too.
For more on each part, see [backend/README.md](backend/README.md) and [frontend/README.md](frontend/README.md).

## Testing a pull request

Use this walk-through to check a change end to end in the browser, whether it is your own or someone else's.
It takes about fifteen minutes once the stack is up.

### 1. Start the PR's stack

Check out the PR's branch (`gh pr checkout <number>`), then follow [Running Manta locally](#running-manta-locally) with `up --build`, so the images are built from that branch.

The volumes keep the database, Keycloak, and the example data between runs.
When the PR touches the database, the realm, or the example data, start from clean volumes (`down -v`, see [Stopping](#stopping)) so you test what a new user gets.

### 2. Know what the app talks to

The frontend talks to the main backend (`/v1`) for everything: login, the Projects page, the Run tab (playbooks and runs), a project's data stores, and its datarecord session.
The Build, Inspect, and Analyse tabs send SQL to `/quack`, which reaches the user's datarecord session.

That has consequences for what you see:

- A project shows `HRV-SVN-full-res-incl-results` when it names no store, else its first, which the backend copied into the project when it was created.
  That store holds the results of one `capacity-expansion-plus-dispatch` run, made on a deployed instance, as two references Inspect and Analyse show.
- The Example project of every new account, guests included, lists that run on the Run tab, finished, with its steps and logs.
  The backend serves it from a snapshot in its database, so it has no flow run in Prefect.
- The Run tab offers the two library playbooks, `capacity-expansion` and `capacity-expansion-plus-dispatch`.
  Both set their aggregation in the `with` of each step: the number of segments that the `time_segments` input gives, 730 by default, buses merged by `country`, and assets by `technology_group`.
  The run form shows these values greyed out, because a run cannot change a value that the `with` of a step sets.
- A run executes on a copy of the data record the project shows, in the backend's own storage.
  You do not pick the data record when you create a run.
  When the run completes, the frontend asks the backend to publish its results as references of that store, and Inspect and Analyse list them after the next refresh.
- A run starts from the current revision of the scenario you pick, or from the record's root scenario, the base case, by default. The run list and the run page name the scenario and the number of the run among that scenario's runs, and the Analyse run pickers list the same runs.
- A scenario you draft on Build is kept in your browser's local storage until you save it to the project.
  A saved scenario is a scenario of the project's store, with the changes of the draft committed to it, and it is listed like any other.
  A draft with a new entity cannot be saved yet, because the datarecord session has no operation that adds an entity.
  Creating entities is switched off for the MVP: the toolbar's **Add an entity** button is disabled.
- The feedback dialog posts to the backend, which forwards it to a Google Apps Script web app.
  Without `FEEDBACK_SCRIPT_URL` and `FEEDBACK_SCRIPT_SECRET` (in `backend/.env` locally, from GitHub on a deployed instance), the backend answers `503` and nothing is sent.

### 3. Walk through the app

1. **Log in** at `localhost` as `manta-admin` with password `manta-admin`, or choose **Continue as guest**.
2. **Open the existing project**, "Example project", from the Projects page.
3. **Explore Build.** Click through the Record tree, a tile, or a table cell to open level pages, and open the table, the map, and the chart full screen.
   Everything here only reads.
4. **Draft a scenario.** In the Scenarios panel, click **+** to create a scenario, and on a level page click **Change…** in the toolbar to add a change to it. On an entity's page, the pencil beside an attribute in the Attributes table opens the same dialog for that entity and attribute, with its current value filled in. The same pencil shows in the cells of a component or carrier table, whose editable columns carry a small pencil in their header.
   It appears as a draft, kept in your browser until you save it.
   Hover the draft and click **Save to the project** to make it a scenario of the project.
   The scenario then shows in the Scenarios panel, and the draft is removed.
   An entity that has no value to change for a **multiply** or **add** is left out, and the panel says how many.
   A multiply or add on many entities that hold a time series is large, so the panel first says how long the save takes, over 2 MB, and refuses one over 25 MB.
   The toolbar's **Add an entity** button is disabled.
5. **Create a run** on the Run tab, with **New run**:
   - Scenario: any
   - Playbook: `capacity-expansion-plus-dispatch`
   - Expansion mode: `overnight`
   - Dispatch period: `2050`

   The form has no data record field.
   The run uses the data record the project shows, `HRV-SVN-full-res-incl-results` on the Example project.
   Then click **Create Run**.
   This opens a draft run with its steps (blocks).
   With the overnight mode, the myopic and perfect foresight expansion steps do not run.

   With the default time segments, the `cluster` step splits each investment period into 730 segments, and every solve merges the buses by `country` and the assets by `technology_group`.
   That gives two regions, Croatia and Slovenia.
   The capacity expansion solves by the 730 segments, and the rolling horizon dispatch solves every hour of 2050.
   Leave the steps at their defaults.
   Click a step to open its settings below the flow diagram.
   Select another step to switch settings, or drag the top edge of the drawer to resize it.
   Use the chevron at the top right to collapse the run details and give the diagram more space.
   As a guest or a new account, the list already holds the finished example run, so you can compare its steps and their settings with those of your run.
   Its dispatch solved windows of 168 hours that overlap by 24 hours, where a new run defaults to 336 hours that overlap by 168.
   `manta-admin`'s project has no example run, because the backend creates that project at startup, not at first login.
6. **Start the run** (**Start run**) and watch the steps go through to completed.
   Logs appear once the run starts.
   Close the settings drawer to see them, or select an earlier run in the sidebar to see its logs.
   The page can lag behind the run, so use **Refresh** in the logs panel if it still shows a step as running.
   The Prefect UI at `localhost:4200` shows each step's flow run and logs, and asks for the login in `PREFECT_API_AUTH_STRING` (`prefect:prefect` in `backend/.env`).
7. **Open Inspect.** It shows the two results of the example run, "Base case: Overnight capacity expansion" and "Base case: Rolling horizon dispatch 2050".
   Once your own run has completed, its results appear here too, after the frontend refreshes the list, under labels like "Base case: Overnight capacity expansion (run 1a2b3c4d)".
8. **Open Analyse**, open a built-in dashboard from the Dashboards panel, and add charts to it from the Elements panel.
   The charts show the same results.
9. **Open the feedback dialog** and check it opens, takes a message, and closes.

### What works today

| What | Works | Not yet |
| --- | --- | --- |
| Playbooks | `capacity-expansion` and `capacity-expansion-plus-dispatch` are offered, and `capacity-expansion-plus-dispatch` has run from the app on a deployed instance with its default settings | Other inputs and settings. `capacity-expansion` on `HRV-SVN-aggregated` is covered through the API, see [Run a playbook through the REST API](docs/howto/run-a-playbook-through-the-rest-api.md) |
| Data records | `HRV-SVN-full-res-incl-results` opens by default | The other example records are listed (`ac-dc-meshed`, `model-energy`, `HRV-SVN-full-res`, and `HRV-SVN-aggregated`) but not checked with a run from the app |
| Data shown in Build, Inspect, and Analyse | `HRV-SVN-full-res-incl-results`, and the results of your own finished run in Inspect and Analyse, after the frontend refreshes | Any other record, which has no results |
| Scenarios | Viewing the scenario, drafting, editing and removing scenarios and changes in the browser, saving a draft of value changes to the project, and running a playbook from a saved scenario | Creating entities and saving a draft with a new entity |
| Login | Username and password, and guest | |
| Privacy policy | A static page at `/privacy`, linked from the login card, the Help menu, and the home sidebar. Its text is `frontend/src/features/legal/privacy-policy.md` | Editing the text from the app: change that file in a PR |

If you check another playbook, record, or mode, add what you found to this table in your PR.

### If something breaks

Say which PR or commit you tested, the step, and what you expected against what you saw, with a screenshot.
For the stack's side of it:

```bash
docker compose -f docker/compose-dev-fullstack.yaml --env-file backend/.env \
  logs --tail 100 backend
```

The same works for `frontend` (Caddy) and the workers; a datarecord session container is named `datarecord-session-<uuid>`.
To drive a run without the web app, which separates a frontend fault from a backend one, use [Run a playbook through the REST API](docs/howto/run-a-playbook-through-the-rest-api.md).

## Repository Structure

This is a monorepo containing the backend, frontend, and local deployment tooling:

```
manta/
├── backend/           # Python/FastAPI backend — see backend/README.md
├── frontend/          # React/Vite frontend — see frontend/README.md
├── runner/            # the Prefect runtime that executes playbooks — see runner/README.md
├── playbook/          # blocks and playbooks: the modelling framework
├── playbook-library/  # the blocks and playbooks Manta ships, built on PyPSA
├── datarecord-session/ # read-only SQL on a project's datarecord stores, one container per user and project
├── docker/            # the Compose stack (Postgres, SeaweedFS, Prefect, Keycloak), local and deployed — see docker/README.md
├── docs/              # the documentation site, built with MkDocs
├── scripts/deploy/    # scripts the Deploy workflow runs to set up a VM
├── tools/docs/        # helpers that generate parts of the docs site
├── tools/feedback-apps-script/ # the Google Apps Script that receives the feedback dialog's messages
└── tools/user-sync/   # creates user accounts from a Google Sheet — see tools/user-sync/README.md
```

`playbook/` and `playbook-library/` are standalone Python packages that know nothing about the Manta app: the first defines what a block and a playbook are, the second is the modelling content built on them.
They live here for now, but are written to move to their own repositories.

See [CONTRIBUTING.md](CONTRIBUTING.md) for coding standards and architecture, and the package-level READMEs for setup instructions:

- [backend/README.md](backend/README.md) for the FastAPI backend.
- [frontend/README.md](frontend/README.md) for the React frontend.
- [runner/README.md](runner/README.md) for the Prefect runtime that executes playbooks.
- [playbook/README.md](playbook/README.md) for writing blocks and playbooks.
- [playbook-library/README.md](playbook-library/README.md) for the blocks and playbooks Manta ships.
- [datarecord-session/README.md](datarecord-session/README.md) for the datarecord session service.
- [docker/README.md](docker/README.md) for local services and Docker notes.

To deploy the core team's internal test instance, see [Test deployment](docs/contributing/test-deployment.md).
