<!--
SPDX-FileCopyrightText: Manta contributors

SPDX-License-Identifier: Apache-2.0
-->

# Manta Backend

The Manta backend is the [FastAPI](https://fastapi.tiangolo.com/) web service that serves Manta's REST API, with [uv](https://docs.astral.sh/uv/) for dependency management.
It needs the services in [docker/README.md](../docker/README.md) running before it starts.
See the repo-level [CONTRIBUTING.md](../CONTRIBUTING.md) for the architecture and coding standards this package follows.

<!-- --8<-- [start:docs-setup] -->
## Setup

```bash
uv sync
```

## Running

```bash
uv run manta
```

The backend is served at `http://127.0.0.1:8000`, as `APP_HOST` and `APP_PORT` set in `backend/.env`.
<!-- --8<-- [end:docs-setup] -->

<!-- --8<-- [start:docs-dev] -->
## Database migrations

We use [Alembic](https://alembic.sqlalchemy.org/) for Postgres migrations.
The revisions are in `backend/src/manta/migrations/`.

The backend applies pending migrations each time it starts (see `backend/src/manta/migrations/runner.py`), so `uv run manta` always runs against an up-to-date schema.
For normal development you only need Postgres running (see [docker/README.md](https://github.com/manta-plan/manta/blob/main/docker/README.md)).

After changing an entity, generate a migration:

```bash
uv run alembic revision --autogenerate -m "describe the change"
```

Review the generated revision before you commit it, because autogenerate does not detect every change.

Other useful commands:

```bash
uv run alembic upgrade head   # apply migrations without starting the app
uv run alembic downgrade -1   # roll back one revision
uv run alembic current        # show the currently applied revision
```

The chat's docs index (`doc_chunks`, an entity on `VectorBase`) is in a separate pgvector database, with its own revisions in `backend/src/manta/migrations_vector/`.
Startup migrates only the app database, so the backend starts while the vector database is down.
`manta-ingest-docs` migrates the vector database before it reads or writes the docs index.
To run the commands above against the vector database, add `--name vector`, for example `uv run alembic --name vector revision --autogenerate -m "describe the change"`.

## File storage

The backend stores files in S3-compatible object storage through [`S3FileStorageService`](https://github.com/manta-plan/manta/blob/main/backend/src/manta/services/s3_file_storage_service.py), which uses boto3.
Locally the object storage is [SeaweedFS](https://github.com/seaweedfs/seaweedfs) (see [docker/README.md](https://github.com/manta-plan/manta/blob/main/docker/README.md#services)).
[`backend/src/manta/config/s3_config.py`](https://github.com/manta-plan/manta/blob/main/backend/src/manta/config/s3_config.py) reads the `S3_*` settings from `backend/.env`.
The backend creates the bucket each time it starts, if it is missing, so you only need SeaweedFS running.

### Example data

With `EXAMPLE_DATA_SEED=true`, as `backend/.env` sets it, startup also does the following:

1. It downloads the example `datarecord` stores listed in `EXAMPLE_DATA_STORES` (all of them when empty) from the `2026-12-16` folder of the public `manta-public-test-data` bucket into `s3://manta/example-data/<store>`.
   That folder belongs to no project, so no run writes to it.
   The backend skips a store that is already there, so only a clean SeaweedFS volume needs the download.
   Without internet access, the backend logs a warning and starts without the stores.
2. It creates the `manta-admin` user and its project "Croatia & Slovenia future energy plan" (`33b9abe3-2f25-4824-89e2-5a3d93671b6c`), unless they exist.
   The user's Keycloak id is pinned in [manta-realm.json](https://github.com/manta-plan/manta/blob/main/docker/conf/manta-realm.json) (`0b7b2a6e-4c55-4b1e-9d0e-6f3c2a8e5d41`).
3. It copies every downloaded store into that project, under `s3://manta/33b9abe3-2f25-4824-89e2-5a3d93671b6c/<store>`, within S3 itself.

With `EXAMPLE_PROJECT_FOR_NEW_USERS=true` (the default), every newly registered user also gets their own example project with the same name and stores.
A failed copy only logs a warning: the backend still creates the project, without the data.

Each project gets its own copies, so its runs can write new revisions without changing another project's data.
The table shows each store, its size, and its `base` revision:

| Store | Size | `base` revision |
| --- | --- | --- |
| `ac-dc-meshed` | 0.1 MB | `747e1fe5-2f22-487b-a2df-7ea04436b701` |
| `model-energy` | 0.3 MB | `de7784bd-9423-4754-acf4-7abfcd7cf091` |
| `HRV-SVN-aggregated` | 1.9 MB | `73b66d48-cdda-4822-b2e8-94da05279654` |
| `HRV-SVN-full-res` | 12.9 MB | `9e9ee96a-8af7-466f-9252-aae4646eb664` |
| `HRV-SVN-full-res-incl-results` | 50.0 MB | `9e9ee96a-8af7-466f-9252-aae4646eb664` |
| `HRV-SVN-beta` | 58.8 MB | `9e9ee96a-8af7-466f-9252-aae4646eb664` |
| `HRV-SVN-full-res-weather-years` | 106.7 MB | `6cb02d4f-8b62-40df-932f-33382b1cc7e4` |

Each store's `store.json` names its revisions under `references`.
A run starts from the revision named `base`.
A download or copy is complete once the store has its `store.json`, which the backend writes last.
`backend/.env` lists only `HRV-SVN-beta` in `EXAMPLE_DATA_STORES`, because the backend copies each store into every new account's project and the app lists every store a project has.
The tests download the other stores they need from the bucket themselves.

Keycloak only imports the realm into a fresh database.
If `manta-admin` does not own its example project, your Keycloak database was created before the id was pinned.
Recreate it with `docker compose --env-file ../backend/.env -f compose-dev-services.yaml down -v` (from `docker/`), which deletes every volume of the dev services, including the Postgres and SeaweedFS data.

#### The example runs

`HRV-SVN-beta` contains the inputs of `HRV-SVN-full-res`, the scenario `low-cost-offshore-wind`, and the results of two `capacity-expansion-plus-dispatch` runs: one on the base case and one on the scenario.
`backend/src/manta/config/example_runs.json` contains a snapshot of both runs.
The backend adds the runs to the example project of each new account, so the Run tab lists them without Prefect.
To replace the runs, on a deployment where they ran:

1. Export their store with `scripts/example-data/export_store.py`, passing the revisions the runs start from and those of the steps you want to show.
   The script stops if `store.json` names a revision it would leave out.
2. In each result revision's `manifest.json`, set `meta` to `manta.kind: result`, and add the revision to `references` in `store.json`.
3. Upload the store to a new dated folder of the public bucket.
   Set `PUBLIC_DATA_VERSION` to that folder in both `backend/src/manta/services/example_data_service.py` and `playbook-library/src/playbook_library/public_data.py`.
   A store under a new name can go into the current folder instead, which changes no store that is already there.
4. Export each run with `scripts/example-data/export_run.py <run uuid> <store>`, where `<store>` is the name of the uploaded store.
   Save the outputs, as a list, as `backend/src/manta/config/example_runs.json`.
   At each signup, the backend checks that the copied store has every revision that a run names and leaves out a run that misses one.

A deployment that has already downloaded a store keeps its copy, because the backend skips a store whose `store.json` exists.
So after you replace a store's revisions, delete `s3://manta/example-data/<store>` on each deployment, or deploy with its data reset, so that the next start downloads the store again.

Accounts that already exist keep their own copies and get no example runs, because the backend only copies stores and adds the runs when it creates an account.
To give every account the new stores and the example runs, deploy with `--reset-data`, which deletes all projects and runs.
The accounts stay in Keycloak, so the backend sets each one up again at its next sign-in.

## Linting & formatting

We use [Ruff](https://docs.astral.sh/ruff/) for both linting and formatting.

```bash
uv run ruff check .     # lint
uv run ruff format .    # format
```

### Pre-commit hooks

A [pre-commit](https://pre-commit.com/) hook runs Ruff before each commit and fixes what it can.
For the one-time setup, see [Pre-commit hooks](https://github.com/manta-plan/manta/blob/main/CONTRIBUTING.md#pre-commit-hooks) in `CONTRIBUTING.md`.

### Fake secrets in tests

A test contains no value that looks like a secret, even a fake one.
The [Betterleaks](https://github.com/betterleaks/betterleaks) secret scan cannot tell a fake secret from a real one, so a fake one fails the scan on every commit that touches it.
Never add a line to [`.betterleaksignore`](https://github.com/manta-plan/manta/blob/main/.betterleaksignore) for a new finding; remove the secret instead.

The chat's Gemini API key is a real secret.
Keep it in 1Password and never in git: [docker/README.md](https://github.com/manta-plan/manta/blob/main/docker/README.md#ai-chat) shows how `op run` passes it to the backend.

## Testing

We use [pytest](https://docs.pytest.org/), with [pytest-cov](https://pytest-cov.readthedocs.io/) to measure coverage.

```bash
uv run pytest                     # everything
uv run pytest tests/unit          # unit tests only
uv run pytest tests/integration   # integration tests only
```

### Coverage

```bash
uv run pytest --cov=manta --cov-report=term-missing
```

CI combines the coverage of the unit and integration suites and reports the coverage of the lines a PR changes.
CI does not enforce a threshold currently (`--fail-under=0`); we plan to raise it over time.
Run the command above locally, on `tests/unit`, `tests/integration`, or both, to check before you push.

### Integration tests

Integration tests need a running [Docker](https://docs.docker.com/) daemon and nothing else started by hand.
`tests/integration/conftest.py` starts the service containers with [testcontainers](https://testcontainers-python.readthedocs.io/), from [`docker/compose-test-services.yaml`](https://github.com/manta-plan/manta/blob/main/docker/compose-test-services.yaml), and runs the backend as a subprocess.
Everything is on random ports under its own Compose project, so a test run does not affect a dev stack that is already running.
The containers and the backend are stopped when the test session ends.
See [docker/README.md](https://github.com/manta-plan/manta/blob/main/docker/README.md#testing) for how the isolation works.

pytest captures the logs of the backend subprocess, including its request log, and shows them for a failing test.
Pass `-s` to see them as they are written:

```bash
uv run pytest tests/integration -s
```

The logs of the Docker services are printed once at the end of the session, whether or not a test failed.

## Authentication

The backend proxies Keycloak's token calls.
`manta-client` is a confidential client, so clients can't call Keycloak directly.

### Refresh tokens

- `POST /v1/auth/login` returns `access_token`, `token_type`, `expires_in`, `refresh_token`, and `refresh_expires_in`.
  Lifetimes are in seconds; in the dev realm, 3600 (1 hour) and 604800 (7 days).
- `POST /v1/auth/refresh` with `{"refresh_token": ...}` returns the same fields.
  It takes no `Authorization` header.
- Every refresh issues a new refresh token.
  Replace the stored one, as per the [OAuth2 spec](https://datatracker.ietf.org/doc/html/rfc6749#section-6): the old one keeps its original expiry and stops working once the realm's "Revoke Refresh Token" setting is on.
- An invalid, expired, or revoked refresh token returns `401`.
  Log in again.

### Logout

- `POST /v1/auth/logout` with `{"refresh_token": ...}` ends the Keycloak session and returns `204`.
  It takes no `Authorization` header.
- The session's refresh tokens stop working, and so do its access tokens, because the backend asks Keycloak whether a token's session is still active.
  A token the backend accepted in the last 30 seconds can keep working for up to 30 seconds after logout.
  A query to a `datarecord` session can keep working for 10 seconds more, because the backend reuses its answer to the Quack check for that long.
- Logging out an already-ended session returns `204`.
  An invalid refresh token returns `401`.

### Updating an existing Keycloak

Keycloak only imports `docker/conf/manta-realm.json` into a fresh database, so a Keycloak that already has the realm keeps its old settings.
The backend needs two of them:

- Token lifetimes: access token 1 hour, session idle and max 7 days.
- An audience mapper on the client, so Keycloak reports whether a token's session is still active.
  Without it, every authenticated request returns `401`.

The `keycloak` service in `docker/compose-dev-services.yaml` applies both each time its container starts.
If your Keycloak container was created before the service applied them, run `docker compose up` again, which recreates the container with the new settings.
Deployed servers get them on their next deploy, because `scripts/deploy/vm-deploy.sh` stops and restarts the whole stack.

Users who are already signed in keep their old session limits until they sign in again.

## Feedback

`POST /v1/feedback` takes feedback from signed-in users and forwards it to an Apps Script web app, which appends it to a Google Sheet (source and setup: `tools/feedback-apps-script`).
The backend adds the username.
It gives an optional screenshot (a base64 PNG) a random UUID, which the script uses as the file name and records in the row.

The backend can only add feedback, never read or delete it, so the feedback survives a compromised or wiped app.
A deployed instance gets `FEEDBACK_SCRIPT_URL` and `FEEDBACK_SCRIPT_SECRET` from GitHub, as [Instance settings](https://github.com/manta-plan/manta/blob/main/docs/contributing/test-deployment.md#instance-settings) describes.
For local work, set them in `backend/.env` and do not commit them.
Without a URL the endpoint returns `503`.

<!-- --8<-- [end:docs-dev] -->

## Manually testing a run

To run a playbook on real model data through the REST API, follow [Run a playbook through the REST API](../docs/howto/run-a-playbook-through-the-rest-api.md).
