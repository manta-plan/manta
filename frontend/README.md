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
- pnpm.
  This package is pinned to pnpm `11.10.0` in `package.json`.

If you use Corepack, prepare the pinned pnpm version from the repo root:

```bash
corepack pnpm@11.10.0 --version
corepack enable pnpm
```

## First-time Setup

Move into the `frontend` folder, then install the dependencies:

```bash
cd frontend
pnpm install
```

## Datarecord session

The project's data comes from its datarecord session, which the backend starts (see [datarecord-session](https://github.com/manta-plan/manta/blob/main/datarecord-session/README.md)).
The browser sends its SQL to `/quack`, where the Caddy of the compose stack's frontend asks the backend and forwards it to the session container.
The dev server proxies `/quack` to that Caddy on `localhost:80`, so start the full stack first (`docker/compose-dev-fullstack.yaml`).
Set `QUACK_PROXY_URL` if the frontend container is published on another port.
No `.env.local` or `VITE_*` variables are needed.

## Running

Start the Vite dev server:

```bash
pnpm dev
```

Vite prints the local URL, usually `http://localhost:5173`.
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
On Inspect, the page head and a prompt appear until you select a run in the Scenarios panel.
The Record tree shows "No run selected" while it waits for your choice.
On Build and on Inspect with a run selected, the sidebar holds the Scenarios panel above the Record tree.
The main area is a **level page** (`src/features/level/`) with the page head (breadcrumb, title, period switch, time window), stat tiles, a split of Table and Map & graph, and the chart drawer.
Clicking a row of the Record tree, a tile or a table cell opens the page of that level; each of the table, the Map & graph and the chart drawer opens full screen.
Every read of the record goes through `src/features/project/lib/record-server/` (`RecordHandle.name()` names the relations) and the SQL modules next to each block (`level-sql.ts`, `tiles/tile-sql.ts`, `table/table-queries.ts`, `chart/chart-sql.ts`, `map-graph/map/map-shading.ts`, `scenarios/change-sql.ts`).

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

Test:

```bash
pnpm test
```

Put a test in a `__tests__/` folder next to the code it tests, so `src/foo/bar.ts` is tested by `src/foo/__tests__/bar.test.ts` and imports `../bar`.

Type-check and build:

```bash
pnpm build
```

## Production Preview

Build and serve the production output locally:

```bash
pnpm build
pnpm preview
```

## Before running a playbook

The frontend needs more than `pnpm dev`.
Set these up first, in order.

1. **Backend stack.** Start SeaweedFS, Postgres, Keycloak, Prefect and the backend (see [backend/README.md](../backend/README.md) and [docker/README.md](../docker/README.md)).
   With `EXAMPLE_DATA_SEED=true` (the default in `backend/.env`), startup downloads the example data records into `s3://manta/example-data/<store>`.
   It also creates the `manta-admin` user and its project "Croatia & Slovenia future energy plan" (`33b9abe3-2f25-4824-89e2-5a3d93671b6c`), then copies every record into `s3://manta/33b9abe3-2f25-4824-89e2-5a3d93671b6c/<store>`.
   See [Example data](../backend/README.md#example-data).

2. **Frontend container.** It serves the app and its Caddy checks and forwards `/quack` to the user's datarecord session.
   From `docker/`:

   ```bash
   docker compose --env-file ../backend/.env -f compose-dev-fullstack.yaml up --build frontend
   ```

   The backend starts the session containers itself, from the image the `datarecord-session-image-builder` service builds.

3. **Data records in every project's S3 path.** A run reads its data record from `s3://manta/<project_uuid>/<store>`.
   - The example project already has copies of every record (step 1).
   - Every newly registered user also gets their own copy of the example project when `EXAMPLE_PROJECT_FOR_NEW_USERS=true` (the default).
   - For any other project, create the path `s3://manta/<project_uuid>/` and copy the records into it, following the same layout as the backend.
     For example, `s3://manta/example-data/HRV-SVN-aggregated` goes to `s3://manta/<project_uuid>/HRV-SVN-aggregated`.
     You can browse and upload in the SeaweedFS dashboard at <http://localhost:23646>.

4. **Check in the app.** With the records in the project's S3 path, the data catalogue lists the project's stores.
   The project opens the store it names, else `HRV-SVN-beta`, else its first.
   Create a run, pick a playbook, and run it.
   The run uses the data record the project opens.
   If the app shows a data error, the datarecord session did not start, or `/quack` does not reach the frontend's Caddy.
   See [Datarecord session](#datarecord-session).

## Datarecord session

The data of a project (the Data Catalogue, the data record of a run and the network views) comes from its datarecord session.
The dev server proxies `/quack` to the Caddy of the compose stack's frontend, as the deployed frontend does itself, so the app reaches the session on its own origin.
Set `QUACK_PROXY_URL` if that container is not on `localhost:80`.
<!-- --8<-- [end:docs-dev] -->
