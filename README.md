<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Manta

<!-- --8<-- [start:docs-preamble] -->
[![Backend tests](https://github.com/manta-plan/manta/actions/workflows/backend-test.yml/badge.svg?branch=main)](https://github.com/manta-plan/manta/actions/workflows/backend-test.yml?query=branch%3Amain) [![Playbook tests](https://github.com/manta-plan/manta/actions/workflows/playbook-test.yml/badge.svg?branch=main)](https://github.com/manta-plan/manta/actions/workflows/playbook-test.yml?query=branch%3Amain) [![Runner tests](https://github.com/manta-plan/manta/actions/workflows/runner-test.yml/badge.svg?branch=main)](https://github.com/manta-plan/manta/actions/workflows/runner-test.yml?query=branch%3Amain) [![Documentation](https://readthedocs.org/projects/manta-plan/badge/?version=latest)](https://manta-plan.readthedocs.io/en/latest/) [![Licence](https://img.shields.io/github/license/manta-plan/manta)](https://github.com/manta-plan/manta/blob/main/LICENSE) [![REUSE status](https://api.reuse.software/badge/github.com/manta-plan/manta)](https://api.reuse.software/info/github.com/manta-plan/manta) [![pre-commit.ci status](https://results.pre-commit.ci/badge/github/manta-plan/manta/main.svg)](https://results.pre-commit.ci/latest/github/manta-plan/manta/main) [![Ruff](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/astral-sh/ruff/main/assets/badge/v2.json)](https://github.com/astral-sh/ruff) [![Conventional Commits](https://img.shields.io/badge/Conventional%20Commits-1.0.0-fe5196)](https://www.conventionalcommits.org/en/v1.0.0/)

Manta is an open-source energy modeling tool, designed to make cutting-edge energy models accessible to all.

For more details on the vision and roadmap, see our website: https://manta-plan.org/
<!-- --8<-- [end:docs-preamble] -->

> [!NOTE]
> This repository and the instructions below are for **developers**.
> If you want to use Manta or join as a beta tester, please wait for the MVP, which will be available at a public URL in the near future.

<!-- --8<-- [start:docs-install] -->
## Running Manta locally

The quickest way to try Manta is to run the whole stack (frontend, backend and all supporting services) in Docker.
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

This builds the backend and frontend images and starts them along with Postgres, SeaweedFS (S3 storage), Prefect, Keycloak, and the playbook workers.
The backend starts a datarecord session container for each user and project when the project's page needs its data: the network, scenarios and values the Build, Inspect and Analyse tabs read.

All configuration comes from [`backend/.env`](backend/.env), which already has working local defaults.
Nothing needs to be filled in.

The first run takes a while: besides building the images, the backend downloads the example data on its first boot and puts it in SeaweedFS.
Wait until the `frontend` container has started.
A new project gets a copy of the example data records once the download has finished.

### 3. Open Manta

Go to `localhost` (port 80) and log in as `manta-admin`, password `manta-admin`.
Everything goes through this one address: the frontend's Caddy serves the app and forwards `/v1` to the backend and checks `/quack` with the backend before it forwards it to the user's datarecord session, so there is nothing else to configure.
To use another host port, set `FRONTEND_PORT` in [`backend/.env`](backend/.env).

The services also have their own UIs, which help when you want to see what is happening under the hood:

| Service       | URL             | Notes                          |
| ------------- | --------------- | ------------------------------ |
| Backend API   | localhost:8000  | the API the app calls under `/v1` |
| Prefect       | localhost:4200  | playbook runs and their steps  |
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

On startup the backend applies database migrations, creates the storage bucket and checks that Prefect is reachable, then serves the API on `localhost:8000`.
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

If you only work on the frontend, you can skip step 2 and start the services with `compose-dev-backend.yaml` instead (same flags), which runs the backend in Docker too.
For more on each part, see [backend/README.md](backend/README.md) and [frontend/README.md](frontend/README.md).

## Testing a pull request

Use this walk-through to check a change end to end in the browser, whether it is your own or someone else's.
It takes about fifteen minutes once the stack is up.

### 1. Start the PR's stack

Check out the PR's branch (`gh pr checkout <number>`), then follow [Running Manta locally](#running-manta-locally) with `up --build`, so the images are built from that branch.

The volumes keep the database, Keycloak and the example data between runs.
When the PR touches the database, the realm or the example data, start from clean volumes (`down -v`, see [Stopping](#stopping)) so you test what a new user gets.

### 2. Know what the app talks to

The frontend talks to the main backend (`/v1`) for everything: login, the Projects page, the Run tab (playbooks and runs), a project's data stores and its datarecord session.
The Build, Inspect and Analyse tabs send SQL to `/quack`, which reaches the user's datarecord session.

That has consequences for what you see:

- A project shows `HRV-SVN-full-res-incl-results` when it names no store, else its first, which the backend copied into the project when it was created.
  That store holds the results of one `capacity-expansion-plus-dispatch` run, made on a deployed instance, as two references Inspect and Analyse show.
- The Example project of every new account, guests included, lists that run on the Run tab, finished, with its steps and logs.
  The backend serves it from a snapshot in its database, so it has no flow run in Prefect.
- The Run tab offers the two library playbooks, `capacity-expansion` and `capacity-expansion-plus-dispatch`.
  Both set their aggregation in the `with` of each step: the number of segments that the `time_segments` input gives, 730 by default, buses merged by `country` and assets by `technology_group`.
  The run form shows these values greyed out, because a run cannot change a value that the `with` of a step sets.
- A run executes on a copy of the data record the project shows, in the backend's own storage.
  You do not pick the data record when you create a run.
  When the run completes, the frontend asks the backend to publish its results as references of that store, and Inspect and Analyse list them after the next refresh.
- A run does not take a scenario yet: the scenario you pick is only a label.
- A scenario you draft on Build is kept in your browser's local storage until you save it to the project.
  A saved scenario is a scenario of the project's store, with the changes of the draft committed to it, and it is listed like any other.
  A draft with a new entity cannot be saved yet, because the datarecord session has no operation that adds an entity.
  Creating entities is switched off for the MVP: the toolbar's **Add an entity** button is disabled.
- The feedback dialog posts to the backend, which forwards it to a Google Apps Script web app.
  Without `FEEDBACK_SCRIPT_URL` and `FEEDBACK_SCRIPT_SECRET` (in `backend/.env` locally, from GitHub on a deployed instance), the backend answers `503` and nothing is sent.

### 3. Walk through the app

1. **Log in** at `localhost` as `manta-admin` with password `manta-admin`, or choose **Continue as guest**.
2. **Open the existing project**, "Example project", from the Projects page.
3. **Explore Build.** Click through the Record tree, a tile or a table cell to open level pages, and open the table, the map and the chart full screen.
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
   Click a step to see its configuration in the right sidebar.
   As a guest or a new account, the list already holds the finished example run, so you can compare its steps and their settings with those of your run.
   Its dispatch solved windows of 168 hours that overlap by 24 hours, where a new run defaults to 336 hours that overlap by 168.
   `manta-admin`'s project has no example run, because the backend creates that project at startup, not at first login.
6. **Start the run** (**Start run**) and watch the steps go through to completed.
   The page can lag behind the run, so use **Refresh** in the logs panel if it still shows a step as running.
   The Prefect UI at `localhost:4200` shows each step's flow run and logs.
7. **Open Inspect.** It shows the two results of the example run, "Base case: Overnight capacity expansion" and "Base case: Rolling horizon dispatch 2050".
   Once your own run has completed, its results appear here too, after the frontend refreshes the list, under labels like "Base case: Overnight capacity expansion (run 1a2b3c4d)".
8. **Open Analyse**, open a built-in dashboard from the Dashboards panel, and add charts to it from the Elements panel.
   The charts show the same results.
9. **Open the feedback dialog** and check it opens, takes a message and closes.

### What works today

| What | Works | Not yet |
| --- | --- | --- |
| Playbooks | `capacity-expansion` and `capacity-expansion-plus-dispatch` are offered, and `capacity-expansion-plus-dispatch` has run from the app on a deployed instance with its default settings | Other inputs and settings. `capacity-expansion` on `HRV-SVN-aggregated` is covered through the API, see [Run a playbook through the REST API](docs/howto/run-a-playbook-through-the-rest-api.md) |
| Data records | `HRV-SVN-full-res-incl-results` opens by default | The other example records are listed (`ac-dc-meshed`, `model-energy`, `HRV-SVN-full-res` and `HRV-SVN-aggregated`) but not checked with a run from the app |
| Data shown in Build, Inspect and Analyse | `HRV-SVN-full-res-incl-results`, and the results of your own finished run in Inspect and Analyse, after the frontend refreshes | Any other record, which has no results |
| Scenarios | Viewing the scenario, drafting, editing and removing scenarios and changes in the browser, and saving a draft of value changes to the project | Creating entities, saving a draft with a new entity, and running on a scenario |
| Login | Username and password, and guest | |

If you check another playbook, record or mode, add what you found to this table in your PR.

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
├── docker/            # the local stack (Postgres, SeaweedFS, Prefect, Keycloak) — see docker/README.md
├── docs/              # the documentation site, built with MkDocs
├── scripts/deploy/    # scripts the Deploy workflow runs to set up a VM
├── tools/docs/        # helpers that generate parts of the docs site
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
- [docker/README.md](docker/README.md) for local services and Docker notes.

<!-- --8<-- [start:docs-test-deployment] -->
## Internal test deployment

> [!IMPORTANT]
> This section is for the Manta core team.
> It documents an ad-hoc prototype instance on our own GCP project and is not a supported way to deploy Manta.
> To try Manta yourself, see [Running Manta locally](https://github.com/manta-plan/manta/blob/main/README.md#running-manta-locally).

Currently a test instance is deployed for internal purposes on a GCP VM, at `https://<vm_name>.manta-plan.org`.
It runs the same stack as [Running Manta locally](#running-manta-locally): `compose-dev-fullstack.yaml`, so the frontend's Caddy serves the app on ports 80 and 443.

### Deploying

Deployments are manual and run from GitHub: **Actions > Deploy > Run workflow** ([`deploy.yml`](.github/workflows/deploy.yml)).
The inputs are:

| Input          | Meaning                                                                             |
| -------------- | ----------------------------------------------------------------------------------- |
| `vm_name`      | VM name, also the subdomain (`<vm_name>.manta-plan.org`)                            |
| `gcp_project`  | GCP project that hosts the VM                                                       |
| `machine_type` | GCP machine type of a new VM (default: the repository variable `GCP_MACHINE_TYPE`)  |
| `disk_size_gb` | boot disk size of a new VM, in GB (default 100)                                     |
| `ref`          | branch, tag or SHA to deploy (default `main`)                                       |
| `reset_data`   | delete the instance's data (database, files, users) first                           |
| `dry_run`      | only check the configuration, authentication and permissions                        |

`machine_type` applies only when the workflow creates the VM.
If the VM already exists, it keeps its machine type, and the workflow warns when you enter a different one.
To resize an existing VM, stop it and edit its machine type in GCP.
The workflow chooses the boot disk type from the machine series.
The older series that accept Persistent Disk, such as E2 and N2, get `pd-balanced`.
Every later series, such as C4 and N4, accepts only Hyperdisk and gets `hyperdisk-balanced`.
So does a bare metal machine type of any series, such as `c3-standard-192-metal`.

`disk_size_gb` also applies only when the workflow creates the VM.
If the VM already exists, it keeps its boot disk, and the workflow warns when you enter a different size.
To give an existing VM more disk, resize the disk in GCP.

The workflow creates a VM in the zone of the repository variable `GCP_ZONE`.
To put one VM in another zone, set `GCP_ZONE` on that VM's environment (**Settings > Environments**) before its first deployment.
The workflow looks for a VM only in that zone, so if you change the zone of an existing VM, the next deployment creates a second VM there.
The [user sync](tools/user-sync/README.md) takes the zone from the VM's entry in `USER_SYNC_INSTANCES`, so set `zone` there too.

Below `dry_run`, the form has one optional input for each limit of the instance, and one for the number of backend workers.
The table below shows them.

| Input                                | Setting it overrides                                             |
| ------------------------------------ | ---------------------------------------------------------------- |
| `manta_block_memory_limit_mb`        | memory limit of a block container, in MiB (`0` is no limit)      |
| `manta_block_cpu_limit`              | CPU limit of a block container, such as `4` or `2.5` (`0` is no limit) |
| `datarecord_session_memory_limit_mb` | memory limit of a datarecord session container, in MiB (`0` is no limit) |
| `datarecord_session_cpu_limit`       | CPU limit of a datarecord session container (`0` is no limit)    |
| `manta_max_concurrent_playbook_runs` | runs that go at once on the instance                             |
| `manta_max_concurrent_runs_per_user` | active runs one user may have                                    |
| `guest_logins_per_client_per_hour`   | guest sign-ins per hour from one address                         |
| `guest_logins_per_hour`              | guest sign-ins per hour in total                                 |
| `manta_block_timeout_seconds`        | longest time one block may run, in seconds                       |
| `manta_playbook_timeout_seconds`     | longest time a playbook run may take, in seconds                 |
| `datarecord_session_max_idle_minutes` | minutes an unused datarecord session is kept                    |
| `app_workers`                        | processes that serve the backend                                 |

Each input has the name of its setting in [`backend/.env`](backend/.env), in lower case.
If you leave an input empty, the instance uses its [instance setting](#instance-settings) of that name, or the default in `backend/.env`.
An input applies to that deployment only: the next deployment that leaves it empty goes back to the instance setting or the default.
So use an input to try a value, and an instance setting to keep it.
The workflow checks that each input is a number before it builds anything, and lists the inputs you filled in on the run's summary page.

The defaults in `backend/.env` are for a `c4-highmem-4` VM, which has 4 virtual cores and 31 GB of memory.
If you deploy to another machine type, consider other values for the settings that depend on the machine.
The table below shows those settings, with the values for two larger machine types.
It also has the memory limit of a session, which is the same on every machine.

| Setting                              | `c4-highmem-4`, the default | `c4-highmem-48` | `c4-highmem-96` |
| ------------------------------------ | --------------------------- | --------------- | --------------- |
| Virtual cores and memory             | 4 and 31 GB                 | 48 and 372 GB   | 96 and 744 GB   |
| `MANTA_MAX_CONCURRENT_PLAYBOOK_RUNS` | 2                           | 24              | 48              |
| `MANTA_MAX_CONCURRENT_RUNS_PER_USER` | 1                           | 2               | 2               |
| `MANTA_BLOCK_MEMORY_LIMIT_MB`        | 10240                       | 12288           | 12288           |
| `MANTA_BLOCK_CPU_LIMIT`              | 1                           | 1               | 1               |
| `DATARECORD_SESSION_MEMORY_LIMIT_MB` | 1536                        | 1536            | 1536            |
| `DATARECORD_SESSION_CPU_LIMIT`       | 1                           | 2               | 2               |
| `GUEST_LOGINS_PER_HOUR`              | 60                          | 300             | 600             |
| `APP_WORKERS`                        | 2                           | 4               | 4               |

Only the values for the `c4-highmem-48` are measured: in the stress tests of [#328](https://github.com/manta-plan/manta/issues/328), that VM held 100 active users with them.
The values for the other two machine types are scaled from those measurements, and are not measured on those machines.
As a rule, allow one run at once for each physical core of the machine, which is half of its virtual cores.
On the `c4-highmem-48`, eight backend workers were no faster than four, so the `c4-highmem-96` keeps four.
The workflow adds a notice to a run that names another machine type and leaves one of these inputs empty.

The workflow builds the images in CI and pushes them to GitHub Container Registry as `ghcr.io/manta-plan/manta-<name>`, tagged with the commit SHA.
It skips any image that already exists for the commit.
It then creates the VM and its firewall rules if they don't exist, points a Cloud DNS record at it, and runs [`scripts/deploy/vm-deploy.sh`](scripts/deploy/vm-deploy.sh) on the VM.
The VM builds nothing: it checks out `ref` for the compose files, pulls the images and starts the stack ([`docker/compose-deploy.yaml`](docker/compose-deploy.yaml) points the services at them and adds restart policies).
The frontend's Caddy gets and renews a Let's Encrypt certificate for the hostname by itself, so nothing else needs to be installed or configured by hand.
The certificate lives in the `caddy-data` volume and survives redeployments, including `reset_data`.
For how HTTPS is configured, see [docker/README.md](docker/README.md#https-on-a-domain).

The VM pulls the images without logging in, so the six packages must be public.
GitHub creates them private on the first publish: in the organisation's **Packages**, open each `manta-*` package, then **Package settings > Change visibility > Public**.
This is needed once.

On the VM only the frontend's Caddy publishes ports, 80 and 443: the compose
override drops every other service's published port. By default they are
published on every interface. To bind them to one address (for example
`127.0.0.1`, or a private address behind a load balancer), set the repository
variable `BIND_IP`, or the same variable on the VM's environment to override it
for that VM. The next deployment applies it, with no change to the scripts.

### Instance settings

Some settings differ per instance and must stay out of the repository, such as the address and secret of the feedback script.
A deployment injects them into the backend from GitHub:

1. Add the name of the setting to [`scripts/deploy/instance-env.list`](scripts/deploy/instance-env.list).
   `FEEDBACK_SCRIPT_URL`, `FEEDBACK_SCRIPT_SECRET`, `GUEST_LOGIN_ENABLED`, `MANTA_ADMIN_USERNAME` and `MANTA_ADMIN_PASSWORD` are listed already.
   So are the settings that the [Deploy form](#deploying) has an input for.
2. Set it under **Settings > Secrets and variables > Actions**, as a secret if its value is sensitive and as a variable if not.
   A setting on the repository applies to every VM.
   The same setting on a VM's environment (**Settings > Environments**) overrides it for that VM.
   When a secret and a variable have the same name, the secret wins.
3. Deploy.
   The workflow writes the settings that are set to `/etc/manta/instance.env` on the VM, readable by root only, and the backend reads that file after `backend/.env`.
   Compose reads it too, so a setting that a compose file substitutes as `${NAME:-default}`, such as `GUEST_LOGIN_ENABLED`, takes its value from it.

A setting that is set nowhere is left out, and the backend uses its default.
Removing a setting in GitHub removes it from the VM at the next deployment.
An input of the Deploy form that is filled in wins over the secret or variable of the same name, for that deployment.
A value must not contain a single quote or a line break.
A deployment that does not run the workflow, such as a manual one, does not write the file: create it on the VM with mode 600, one `NAME='value'` per line.

### Replacing the default admin login

Every instance starts with the user `manta-admin`, password `manta-admin`.
On an instance that others can reach, such as `pentest`, replace that login with a random one, set as secrets on the VM's environment:

```bash
username="admin-$(openssl rand -hex 4)"
password="$(openssl rand -base64 24)"
echo "$username $password"
gh secret set MANTA_ADMIN_USERNAME --env pentest --body "$username"
printf %s "$password" | gh secret set MANTA_ADMIN_PASSWORD --env pentest
```

The commands print the login once, so store it in a password manager: GitHub does not show a secret again.
The environment must exist, which it does after the first deployment to the VM, or after you create it under **Settings > Environments**.

Then deploy with `reset_data` ticked.
Keycloak creates the user only when it starts on an empty database, so the new login needs a deployment that deletes the instance's data first.
Without `reset_data` the deployment succeeds and `manta-admin` can still sign in.
To rotate the login, set both secrets again and deploy with `reset_data` again.

### Deploying the `app` branch

[`deploy-app.yml`](.github/workflows/deploy-app.yml) calls the same workflow on every push to the `app` branch and deploys it to `app.manta-plan.org`.
Guest login is off on that instance, so only existing users can sign in: set the variable `GUEST_LOGIN_ENABLED` to `false` on the `app` environment (see Instance settings).
Without it, guests can sign in.
To release, fast-forward `app` to the commit you want to ship:

```bash
git push origin main:app
```

It stays off until you set one repository variable (**Settings > Secrets and variables > Actions > Variables**): `AUTO_DEPLOY_GCP_PROJECT`, the GCP project that hosts the VM.
Delete it to turn the automatic deploy off again.
A push runs the workflow file of the pushed branch, so create `app` from a `main` that already has `deploy-app.yml`.
Deployments to one VM queue rather than overlap.

Pushing to `app` releases to the live instance, so restrict who can push to it in the branch settings.

### Monitoring

A new VM sends its logs and metrics to Google Cloud, where you read them in **Logs Explorer** and **Metrics Explorer** of the hosting project.
The deployment sets this up on the VM, so a new instance needs no further step.
The table below shows what a VM sends and where to find it.

| What                                               | Collected by                                         | Where to find it                                           |
| -------------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------- |
| CPU, memory, disk, and processes of the VM         | the Ops Agent                                        | the VM's **Observability** tab, and Metrics Explorer       |
| Memory and CPU of each container                   | cAdvisor, which the Ops Agent reads every 10 seconds | Metrics Explorer, as PromQL                                |
| The output of each container, and the VM's journal | Docker's `journald` log driver, and the Ops Agent    | Logs Explorer, and `journalctl` or `docker logs` on the VM |

Each service of the stack is a container, and so is each user's datarecord session and each block of a playbook run.
A playbook run has no container of its own: the process that runs its steps one after the other is part of `playbook-worker`.

#### Prepare a project

A VM sends logs and metrics as a service account of its hosting project, `manta-vm-monitoring`, which may write logs and metrics and nothing else.
Every project that hosts a VM needs that service account once, before the first deployment that creates a VM there.
The Deploy workflow may not create service accounts or grant roles, so someone who administers IAM in the project runs these commands, with their own `gcloud` login:

```bash
project=<project>
deployer=<deploy identity>
account="manta-vm-monitoring@$project.iam.gserviceaccount.com"

gcloud iam service-accounts create manta-vm-monitoring --project "$project" \
  --display-name "Manta VM logs and metrics"
gcloud projects add-iam-policy-binding "$project" --condition=None \
  --member "serviceAccount:$account" --role roles/logging.logWriter
gcloud projects add-iam-policy-binding "$project" --condition=None \
  --member "serviceAccount:$account" --role roles/monitoring.metricWriter
gcloud iam service-accounts add-iam-policy-binding "$account" --project "$project" \
  --member "serviceAccount:$deployer" --role roles/iam.serviceAccountUser
```

`<project>` is the ID of the hosting project, the `gcp_project` of a deployment.
`<deploy identity>` is the service account the workflow runs as, the value of the repository variable `GCP_SERVICE_ACCOUNT`.
It can belong to another project than the one it deploys to.

The first command creates the service account.
The next two let it write logs and metrics in the project.
The last one lets the deploy identity create VMs that run as it, and gives the deploy identity no other right.
If a grant answers that the service account does not exist, Google Cloud has not finished creating it: run the grant again after a few seconds.
The three grants are safe to repeat, and the first command only reports that the service account already exists.

Until a project is prepared, the preflight of a deployment that creates a VM there fails with a message that points to this section.

#### Open the logs and metrics

The three pages below are in the Google Cloud console, at these addresses with `<project>`, `<zone>`, and `<vm_name>` replaced:

- Logs Explorer contains the logs of every VM in the project: `https://console.cloud.google.com/logs/query?project=<project>`
- Metrics Explorer contains the metrics of every VM and of every container: `https://console.cloud.google.com/monitoring/metrics-explorer?project=<project>`
- The **Observability** tab of a VM has charts of its CPU, memory, and disk: `https://console.cloud.google.com/compute/instancesDetail/zones/<zone>/instances/<vm_name>?project=<project>&tab=monitoring`

Your Google account needs the roles `roles/logging.viewer` and `roles/monitoring.viewer` in the project, or a role that includes them.

On the VM itself, the journal has the same logs, also when Google Cloud is out of reach:

```bash
journalctl CONTAINER_NAME=manta-backend-1 --since "10 minutes ago"
```

#### Find a container

A container is identified by its name and its labels, in metrics and in logs alike.
The table below shows them for each kind of container.

| Container            | Name                                | Labels of a metric                                                            | Fields of a log entry                                                     |
| -------------------- | ----------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| A service            | `manta-<service>-1`                 | `container_label_com_docker_compose_service`                                  | `jsonPayload.COM_DOCKER_COMPOSE_SERVICE`                                  |
| A datarecord session | `datarecord-session-<uuid>`         | `container_label_manta_datarecord_session_user`, `…_project`, and `…_session` | `jsonPayload.MANTA_DATARECORD_SESSION_USER`, `…_PROJECT`, and `…_SESSION` |
| A block              | the name of its flow run in Prefect | `container_label_io_prefect_flow_run_id` and `…_name`                         | `jsonPayload.IO_PREFECT_FLOW_RUN_ID` and `…_NAME`                         |

In Metrics Explorer, switch to PromQL.
This query gives the highest memory each datarecord session used in the last hour:

```promql
max by (name) (max_over_time(container_memory_working_set_bytes{name=~"datarecord-session-.+"}[1h]))
```

Replace the filter with `container_label_io_prefect_flow_run_id!=""` for the blocks, or with `container_label_com_docker_compose_service!=""` for the services.
`container_memory_working_set_bytes` is a container's memory use minus the file cache it has not read recently, which the kernel frees first.
It is the best estimate of the memory a container needs, and the number to compare with a memory limit.
The other metrics are `container_memory_rss`, `container_memory_cache`, `container_memory_max_usage_bytes`, `container_spec_memory_limit_bytes`, `container_cpu_usage_seconds_total`, `container_oom_events_total`, `container_start_time_seconds`, and `container_last_seen`.
The last two bracket how long a block's container lived; the duration of the playbook run itself is in Prefect.

In Logs Explorer, a container's entries have its name in `jsonPayload.CONTAINER_NAME` and the line it printed in `jsonPayload.MESSAGE`:

```text
jsonPayload.CONTAINER_NAME="manta-backend-1"
```

The logs of a block outlive its container, which Docker removes when the block ends.
Do not filter a container's entries by severity: Docker marks every line a container prints to stderr as an error, and the Python services print their whole log there.
The kernel reports a container it killed for running out of memory in the same journal, under `jsonPayload._TRANSPORT="kernel"`.

Anyone who may read logs in the project can read the output of every container, which includes the backend's and Keycloak's.

#### Add monitoring to an existing VM

A VM created before the monitoring setup has no service account, so a deployment sets up no monitoring on it, and the workflow shows a warning.
To add it, stop the VM, give it the service account, start it, and deploy again:

```bash
gcloud compute instances stop <vm_name> --zone <zone> --project <project>
gcloud compute instances set-service-account <vm_name> --zone <zone> --project <project> \
  --service-account manta-vm-monitoring@<project>.iam.gserviceaccount.com \
  --scopes logging-write,monitoring-write
gcloud compute instances start <vm_name> --zone <zone> --project <project>
```

The instance is down while the VM is stopped, and its address and data stay as they are.

### Summary

This is still a prototype: one VM, no backups and development credentials.
A proper deployment with Terraform and the like is on the way.
<!-- --8<-- [end:docs-test-deployment] -->
