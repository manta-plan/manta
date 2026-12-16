<!--
SPDX-FileCopyrightText: Manta contributors

SPDX-License-Identifier: CC-BY-4.0
-->

# Manta Frontend

<!-- --8<-- [start:docs-setup] -->

The Manta frontend is a [React](https://react.dev/) app built with [Vite](https://vite.dev/), [TypeScript](https://www.typescriptlang.org/), and [Tailwind CSS](https://tailwindcss.com/).
UI primitives come from [Base UI](https://base-ui.com/), and icons come from [React Icons](https://react-icons.github.io/react-icons/).

## Requirements

- Node.js.
  CI and the `Dockerfile` use Node.js 24.
- pnpm.
  `package.json` pins pnpm `11.10.0` in its `packageManager` field.

If you use Corepack, enable its pnpm shim, which then runs the pinned version inside `frontend`:

```bash
corepack enable pnpm
```

## First-time Setup

Move into the `frontend` folder, then install the dependencies:

```bash
cd frontend
pnpm install
```

## Datarecord session

The app reads a project's data from the project's datarecord session, which the backend starts (see [datarecord-session](https://github.com/manta-plan/manta/blob/main/datarecord-session/README.md)).
The browser sends its SQL to `/quack` on the app's own origin.
The Caddy of the frontend container receives the request, checks it with the backend, and forwards it to the session container.
The dev server proxies `/quack` to that Caddy on `localhost:80`, so start the full stack first (`docker/compose-dev-fullstack.yaml`).
Set `QUACK_PROXY_URL` if the frontend container is published on another port.
No `.env.local` or `VITE_*` variables are needed, unless the backend's `S3_BUCKET` is not `manta`.
In that case, set `VITE_S3_BUCKET` to the same bucket, because the frontend builds the S3 path of a run's data record itself.

## Running

Start the Vite dev server:

```bash
pnpm dev
```

Vite prints the local URL, usually `http://localhost:5173`.
The dev server proxies every request under `/v1` to the backend on `http://127.0.0.1:8000`.
<!-- --8<-- [end:docs-setup] -->

## Project tabs

A project has four tabs, switched from the header or with the keys `1` to `4` (`?` lists the shortcuts):

| Tab     | Route                              | Shows                                                                         |
| ------- | ---------------------------------- | ----------------------------------------------------------------------------- |
| Build   | `/project/:id/build[/:pageId]`     | The record and its scenarios: the level pages, plus drafting scenario changes |
| Run     | `/project/:id/run[/:runId]`        | Runs and playbooks                                                            |
| Inspect | `/project/:id/inspect[/:pageId]`   | The same level pages over a run result                                        |
| Analyse | `/project/:id/analyse[/:reportId]` | Dashboards of elements over the record and its run results                    |

`/project/:id` opens Build.
On Build and Inspect, the sidebar holds the Scenarios panel over the Record tree, and the main area is a **level page** (`src/features/level/`): the page head (breadcrumb, title, period switch, time window), stat tiles, a split of Table and Map & graph, and the chart drawer.
Clicking a row of the Record tree, a tile, or a table cell opens the page of that level.
The table, the Map & graph, and the chart drawer each open full screen.
Every read of the record goes through `src/features/project/lib/record-server/` (`RecordHandle.name()` names the relations) and the SQL modules next to each part of the level page (`level-sql.ts`, `tiles/tile-sql.ts`, `table/table-queries.ts`, `chart/chart-sql.ts`, `map-graph/map/map-shading.ts`, `scenarios/change-sql.ts`).

<!-- --8<-- [start:docs-dev] -->

## Design Tokens

Tailwind theme tokens live in `src/index.css` using Tailwind v4's CSS-first `@theme` configuration.
Prefer semantic utilities such as `bg-primary`, `text-text-secondary`, `border-border`, and `bg-accent` over raw palette values.

## Quality Checks

Format:

```bash
pnpm fmt
```

Check formatting without writing changes:

```bash
pnpm fmt:check
```

Lint:

```bash
pnpm lint
```

Run the unit tests:

```bash
pnpm test
```

Type-check and build:

```bash
pnpm build
```

## Production Preview

Serve the output of `pnpm build` locally:

```bash
pnpm preview
```

## Before running a playbook

To run a playbook from the dev server, you need the full stack and a copy of the data records in the project's S3 path.

1. Start the full stack, as [Running Manta locally](https://github.com/manta-plan/manta/blob/main/README.md#running-manta-locally) shows.
   The frontend container must run even when you use the dev server, because its Caddy checks and forwards `/quack` to the datarecord session.
   The backend starts the session containers itself, from the image that the `datarecord-session-image-builder` service builds.

2. Check that the project has data records.
   A run reads its data record from `s3://manta/<project_uuid>/<store>`.
   - With `EXAMPLE_DATA_SEED=true` (the default in `backend/.env`), the backend creates the `manta-admin` user and its project "Croatia & Slovenia future energy plan" at startup, with a copy of every example data record that `EXAMPLE_DATA_STORES` lists.
     [Example data](https://github.com/manta-plan/manta/blob/main/backend/README.md#example-data) has the detail.
   - With `EXAMPLE_PROJECT_FOR_NEW_USERS=true` (the default), every newly registered user gets their own copy of the example project.
   - For any other project, copy the data records into `s3://manta/<project_uuid>/`, in the same layout.
     For example, `s3://manta/example-data/HRV-SVN-aggregated` goes to `s3://manta/<project_uuid>/HRV-SVN-aggregated`.
     You can browse and upload in the SeaweedFS admin UI at <http://localhost:23646> (`SEAWEEDFS_ADMIN_PORT`).

3. Open the project in the app.
   The **Data Catalogue** lists the project's data records.
   The project opens the data record it names, else `HRV-SVN-beta`, else its first.
   Create a run, pick a playbook, and run it.
   The run uses the data record that the project opens.
   If the app shows a data error, the datarecord session did not start or `/quack` does not reach the Caddy of the frontend container.
   [Datarecord session](https://github.com/manta-plan/manta/blob/main/frontend/README.md#datarecord-session) describes that path.
<!-- --8<-- [end:docs-dev] -->
