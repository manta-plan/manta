<!--
SPDX-FileCopyrightText: Manta contributors

SPDX-License-Identifier: Apache-2.0
-->

# Manta Backend

The Manta backend is built with [Python](https://www.python.org/) and [FastAPI](https://fastapi.tiangolo.com/), using [uv](https://docs.astral.sh/uv/) for dependency management.
See the repo-level [CONTRIBUTING.md](../CONTRIBUTING.md) for the architecture and coding standards this package follows.

<!-- --8<-- [start:docs-setup] -->
## Setup

```bash
uv sync
```

## Running

The backend is served at `localhost:8000`, set by `APP_HOST` and `APP_PORT` in `backend/.env`.

```bash
uv run manta
```
<!-- --8<-- [end:docs-setup] -->

<!-- --8<-- [start:docs-dev] -->
## Database migrations

We use [Alembic](https://alembic.sqlalchemy.org/) for Postgres DB migrations.
Scripts live in `src/manta/migrations/`

The app runs pending migrations automatically on startup (see `src/manta/migrations/runner.py`), so `uv run manta` always starts against an up-to-date schema — nothing to run by hand for normal development, beyond having Postgres up (see [docker/README.md](https://github.com/manta-plan/manta/blob/main/docker/README.md)).

After changing an entity, generate a migration and review it before committing — autogenerate is a starting point, not the final word:

```bash
uv run alembic revision --autogenerate -m "describe the change"
```

Other useful commands:

```bash
uv run alembic upgrade head   # apply migrations without starting the app
uv run alembic downgrade -1   # roll back one revision
uv run alembic current        # show the currently applied revision
```

The chat's docs index (`doc_chunks`, an entity on `VectorBase`) lives in a separate pgvector database, with its own revisions in `src/manta/migrations_vector/`.
Startup migrates only the app database, so the app starts while the vector database is down.
`manta-ingest-docs` migrates the vector database before it reads or writes the docs index.
Run the commands above against the vector database with `--name vector`, for example `uv run alembic --name vector revision --autogenerate -m "describe the change"`.

## File storage

Files are stored in S3-compatible object storage — [SeaweedFS](https://github.com/seaweedfs/seaweedfs) locally (see [docker/README.md](https://github.com/manta-plan/manta/blob/main/docker/README.md#services)), via [`S3FileStorageService`](https://github.com/manta-plan/manta/blob/main/backend/src/manta/services/s3_file_storage_service.py) (boto3 under the hood).
Config lives in `backend/.env`, read by [`src/manta/config/s3_config.py`](https://github.com/manta-plan/manta/blob/main/backend/src/manta/config/s3_config.py).
Like migrations, the target bucket is provisioned automatically on startup (see `ensure_bucket_exists()` in `main.py`) — nothing to run by hand, beyond having SeaweedFS up.

### Example data

With `EXAMPLE_DATA_SEED=true` (the default in `backend/.env`), startup also:

1. Downloads the example datarecord stores listed in `EXAMPLE_DATA_STORES` (all of them when empty) from the `2026-12-08` folder of the public `manta-public-test-data` bucket, into `s3://manta/example-data/<store>`.
   That belongs to no project, so no run ever writes to it.
   Stores already there are skipped, so only a clean SeaweedFS volume pays for the download.
   Without internet access, the app logs a warning and starts without them.
2. Creates the `manta-admin` user, with its Keycloak id pinned in [manta-realm.json](https://github.com/manta-plan/manta/blob/main/docker/conf/manta-realm.json) (`0b7b2a6e-4c55-4b1e-9d0e-6f3c2a8e5d41`), and its "Example project" `33b9abe3-2f25-4824-89e2-5a3d93671b6c`, unless they exist.
3. Copies every downloaded store into that project, under `s3://manta/33b9abe3-2f25-4824-89e2-5a3d93671b6c/<store>`, within S3 itself.

With `EXAMPLE_PROJECT_FOR_NEW_USERS=true` (the default), every newly registered user also gets an "Example project" of their own, with the same copies.
A failed copy only logs a warning: the project is still created, just without the data.

Projects get copies so their runs can write new revisions into them without touching anyone else's.
The stores, sizes and `base` revisions:

| Store | Size | `base` revision |
| --- | --- | --- |
| `ac-dc-meshed` | 0.1 MB | `747e1fe5-2f22-487b-a2df-7ea04436b701` |
| `model-energy` | 0.3 MB | `de7784bd-9423-4754-acf4-7abfcd7cf091` |
| `BEL-pre-aggregated` | 0.5 MB | `34329fae-7b73-47ad-9d75-c272402d9bef` |
| `BEL-pre-aggregated-hourly` | 2.5 MB | `e2644490-52cc-4cb9-8b0a-b61676a3c193` |
| `BEL-pre-aggregated-incl-patches-incl-results` | 13.3 MB | `ae494e77-68a6-4a05-87bd-ca2229eec703` |
| `HRV-SVN-aggregated` | 0.7 MB | `3a8848c2-8c11-42f7-8eb7-3d966dfeb853` |
| `HRV-SVN-full-res` | 16.7 MB | `dbabc742-6cd9-45f3-91ef-53f6d5ebebf0` |
| `BEL-full-res` | 25.9 MB | `71869ed7-15b8-458f-ba56-2f7ce0249e5e` |
| `HRV-SVN-full-res-incl-results` | 53.7 MB | `dbabc742-6cd9-45f3-91ef-53f6d5ebebf0` |
| `HRV-SVN-full-res-weather-years` | 116.4 MB | `7629601e-e454-4986-b857-fe14493144fa` |

Each store's `store.json` names its revisions under `references`, `base` being the one a run starts from.
A download or copy is complete once a store has its `store.json`, which is written last.
`backend/.env` leaves the Belgian stores out of `EXAMPLE_DATA_STORES`, because the app offers the Croatian-Slovenian model and each store is copied into every new account's project.
It also leaves out `HRV-SVN-full-res-weather-years`, for its size.
`HRV-SVN-full-res-incl-results` holds the inputs and results of one `capacity-expansion-plus-dispatch` run, and `config/example_run.json` holds a snapshot of that run.
The backend adds the run to the Example project of each new account, so the Run tab lists it without Prefect.
To replace the run, on a deployment where it ran:

1. Export its store with `scripts/example-data/export_store.py`, passing the revisions of the steps you want to show.
   The script stops if `store.json` names a revision it would leave out.
2. In each result revision's `manifest.json`, set `meta` to `manta.kind: result`, and add the revision to `references` in `store.json`.
3. Upload the store to a new dated folder of the public bucket, and set `PUBLIC_DATA_VERSION` to that folder, both in `services/example_data_service.py` and in `playbook-library/src/playbook_library/public_data.py`.
4. Export the run with `scripts/example-data/export_run.py <run uuid> <store>`, where `<store>` is the name of the uploaded store.
   Save its output as `config/example_run.json`.
   The backend checks at each signup that every revision the file names is in the copied store, and adds no run if one is missing.

A deployment that has already downloaded a store keeps its copy, because the backend skips a store whose `store.json` exists.
So after replacing a store's revisions, delete `s3://manta/example-data/<store>` on each deployment, or start it with its data reset, before the next start downloads the store again.
Accounts that already exist keep their own copies and get no example run, because the backend only copies stores and adds the run when an account is created.
So to give every account the new stores and the example run, deploy with `--reset-data`, which deletes all users, projects and runs.
The integration tests download only `HRV-SVN-aggregated`.

Keycloak only imports the realm into a fresh database.
If your Keycloak volume predates the pinned `manta-admin` id, recreate it once with `docker compose --env-file ../backend/.env -f compose-dev-services.yaml down -v` (from `docker/`), or `manta-admin` won't own its example project.

## Linting & formatting

We use [Ruff](https://docs.astral.sh/ruff/) for both linting and formatting.

```bash
uv run ruff check .     # lint
uv run ruff format .    # format
```

### Pre-commit hooks

A [pre-commit](https://pre-commit.com/) hook runs Ruff automatically before each commit and auto-fixes what it can.
For the one-time setup, see [Pre-commit hooks](https://github.com/manta-plan/manta/blob/main/CONTRIBUTING.md#pre-commit-hooks) in `CONTRIBUTING.md`.

### Fake secrets in tests

Tests hold no value that looks like a secret, not even a fake one.
The [Betterleaks](https://github.com/betterleaks/betterleaks) secret scan cannot tell a fake secret from a real one, so a fake one fails the scan on every commit that touches it.

Three tests on the chat branch held fake secrets, and were removed for now:

| Removed test | What it checked |
| --- | --- |
| `test_get_run_logs_redacts_storage_paths_keys_and_secrets` in `tests/unit/services/test_chat_tool_service.py` | The `get_run_logs` chat tool redacts tokens, passwords and credential URIs in a run's log lines before Claude reads them. |
| `test_get_run_status_sums_up_the_run_from_its_steps` in the same file | The `get_run_status` chat tool leaves the run's config out of what it sends to Claude. |
| `test_the_vector_engine_gives_up_connecting_within_seconds` in `tests/unit/config/test_vector_database_config.py` | The vector database URL is built from the `VECTOR_POSTGRES_*` environment variables, with a connect timeout. |

The chat sends what its tools return to Claude, an outside API, so the first two guarded that a user's secrets never leave Manta that way.
Until they come back, check that behaviour by hand when you change the redaction or a run tool.

The fake values are still in the branch's history, in the commits that added these tests.
[`.betterleaksignore`](https://github.com/manta-plan/manta/blob/main/.betterleaksignore) at the repo root lists those findings so the history scan passes.
Each line is one finding's fingerprint, `<commit>:<path>:<rule>:<line>`: it skips that one place in that one commit, so a real secret anywhere else is still caught.
Never add a line for a new finding; remove the secret instead.

The only real secret the backend needs is the Claude API key for the chat.
It goes in your 1password secret manager, never in git.

## Testing

We use [pytest](https://docs.pytest.org/), with [pytest-cov](https://pytest-cov.readthedocs.io/) for coverage measurement.

```bash
uv run pytest                     # everything
uv run pytest tests/unit          # unit tests only
uv run pytest tests/integration   # integration tests only
```

### Coverage

```bash
uv run pytest --cov=manta --cov-report=term-missing
```

CI combines coverage from the unit and integration suites and reports coverage on lines changed by a PR.
Not enforced yet (threshold is 0%) while the project is still young — expect this to ratchet up over time.
Run the command above locally (against `tests/unit`, `tests/integration`, or both) to check before pushing.

### Integration tests

Integration tests need a running [Docker](https://docs.docker.com/) daemon.
`tests/integration/conftest.py` boots the required service containers itself (via [testcontainers](https://testcontainers-python.readthedocs.io/), reusing [`docker/compose-dev-services.yaml`](https://github.com/manta-plan/manta/blob/main/docker/compose-dev-services.yaml)) and runs the app as a subprocess, all on random ports — so there's nothing to start by hand first, and it won't clash with or affect a dev stack you might already have running.
Everything is torn down again once the test session ends.
See [docker/README.md](https://github.com/manta-plan/manta/blob/main/docker/README.md#testing) for how the isolation works.

The app subprocess's logs (including the request log for the endpoint under test) stream through as they're the app's own stdout/stderr; the Postgres container's logs are dumped separately at the end of the session, since they live inside the container rather than in this process.
Both are subject to pytest's normal output capturing — pass `-s` to see them live, otherwise they're still shown for any failing test:

```bash
uv run pytest tests/integration -s
```

## Authentication

The backend proxies Keycloak's token calls.
`manta-client` is a confidential client, so clients can't call Keycloak directly.

### Refresh tokens

- `POST /v1/auth/login` returns `access_token`, `expires_in`, `refresh_token` and `refresh_expires_in`.
  Lifetimes are in seconds; in the dev realm, 3600 (1 hour) and 604800 (7 days).
- `POST /v1/auth/refresh` with `{"refresh_token": ...}` returns the same fields.
  No `Authorization` header.
- Every refresh issues a new refresh token.
  Replace the stored one, as per the [OAuth2 spec](https://datatracker.ietf.org/doc/html/rfc6749#section-6): the old one keeps its original expiry, and stops working once the realm's "Revoke Refresh Token" setting is on.
- An invalid, expired or revoked refresh token returns `401`.
  Log in again.

### Logout

- `POST /v1/auth/logout` with `{"refresh_token": ...}` ends the Keycloak session and returns `204`.
  No `Authorization` header.
- The session's refresh tokens stop working, and so do its access tokens: the backend asks Keycloak whether a token's session is still active.
  A token the backend accepted in the last 30 seconds can keep working for up to 30 seconds after logout.
- Logging out an already-ended session returns `204`.
  An invalid refresh token returns `401`.

### Updating an existing Keycloak

Keycloak only imports `docker/conf/manta-realm.json` into a fresh database, so a Keycloak that already has the realm keeps its old settings.
The backend needs two of them:

- Token lifetimes: access token 1 hour, session idle and max 7 days.
- An audience mapper on the client, so Keycloak reports whether a token's session is still active.
  Without it, every authenticated request returns `401`.

The `keycloak` service in `docker/compose-dev-services.yaml` applies both each time its container starts.
If Keycloak is already running from before this change, run `docker compose up` again so the container is recreated with the new settings.
Deployed servers get them on their next deploy, because `scripts/deploy/vm-deploy.sh` stops and restarts the whole stack.

Users who are already signed in keep their old session limits until they sign in again.

## Feedback

`POST /v1/feedback` takes feedback from signed-in users and forwards it to an Apps Script web app that appends it to a Google Sheet (source and setup: `tools/feedback-apps-script`).
The backend adds the username and gives an optional screenshot (a base64 PNG) a random UUID, which the script saves the file under and records in the row.

The backend can only add feedback, never read or delete it, so it survives a compromised or wiped app.
A deployed instance gets `FEEDBACK_SCRIPT_URL` and `FEEDBACK_SCRIPT_SECRET` from GitHub, as described in the README under "Internal test deployment".
For local work, set them in `backend/.env` and do not commit them.
Without a URL the endpoint returns `503`.

## User accounts from a Google Sheet

Manta has no sign-up page, so each account is created in Keycloak.
The user sync (`manta.services.user_sync_service`) keeps the accounts of an instance in step with a list of users in a Google Sheet.
It runs as the `user-sync` service, from the backend's image, and asks an Apps Script web app for the users every 15 minutes (source and setup: `tools/user-sync-apps-script`).
A run that finds no difference changes nothing.

A deployed instance gets `USER_SYNC_SCRIPT_URL` and `USER_SYNC_SCRIPT_SECRET` from GitHub, as described in the README under "Internal test deployment".
For local work, set them in `backend/.env` and do not commit them.
Without a URL the service idles, and the instance takes no accounts from a sheet.

### The sheet

The first row of the sheet is a header.
The sync uses the columns `username`, `password`, and `status`, in any order, and the script returns no other column.
Keep personal data such as an email address out of this sheet: a column with a number can link a row to a sign-up list that is kept elsewhere.
Anyone who can open the sheet can read every password, so share it with the people who manage the accounts and no one else.

| Column | Contents |
| --- | --- |
| `username` | 3 to 64 characters from `a-z`, `0-9`, `.`, `_`, and `-`, such as `beta-0042`. It starts with a letter or a digit, and a `.` is neither at the end nor next to another `.`. |
| `password` | The password of the account. A row with the status `disabled` may leave it empty. |
| `status` | `active`, `disabled`, or `reset-password`. |

The table below shows what a run does for each status.

| Status | The account does not exist | The account exists |
| --- | --- | --- |
| `active` | The run creates the account with the password in the row. | The run enables the account if it is disabled, and keeps its password. |
| `disabled` | The run does nothing. | The run disables the account. |
| `reset-password` | The run creates the account with the password in the row. | The run sets the password in the row, on every run, and enables the account. |

A run sets a password only when it creates an account or when the status is `reset-password`.
So an edit to the password of an `active` row changes nothing, which protects an existing account from a typo or a sort that moves the password column.
A new account and an account with the status `reset-password` take whatever password their row has at the time of the run.
To change a password, write the new one, set the status to `reset-password`, wait for a run, and set the status back to `active`.

Keycloak requires an email for every user, so each account gets `<username>@beta.manta.invalid`.
No mail can reach a `.invalid` domain.

### What a run leaves alone

A run never deletes an account.
To turn an account off, set its status to `disabled`.

A run changes only the accounts that the sync created, which are the members of the Keycloak group `sheet-managed`.
The admin user, guests, and accounts made by hand are outside that group.
When a row has the username of such an account, the run logs an error for the row and applies the other rows.

When a managed account has no row, the run logs an error and leaves the account as it is.
Put the row back, with the status `disabled` if the account should be off.

A run that would disable more than 5 accounts and more than a tenth of the enabled managed accounts changes nothing.
A sheet whose status column was sorted or filled with `disabled` by mistake looks like that.
When the sheet is right, apply it once by hand with `--allow-mass-disable` (see below).

A run also changes nothing when a row breaks one of the rules of the sheet.
The error lists every such row by its number in the sheet.
The sync logs usernames and never the contents of the password column.
An error about a row gives its number and never quotes the cell that is wrong.

### Running it by hand

The service runs once when it starts, so every deployment starts a run, including one that deleted the instance's data.
A deployment does not wait for that run or check its result, so read the service's log (`docker logs manta-user-sync-1`) to see what it changed.
To run it at another time, start a single run in the service's container:

```bash
docker exec manta-user-sync-1 uv run --no-sync python -m manta.user_sync --once
```

Add `--dry-run` to log the number of changes without making them, and `--allow-mass-disable` to apply a sheet that disables many accounts.
The service's log has one line per changed account and one summary per run:

```text
INFO Created 'beta-0001'
INFO Disabled 'beta-0002'
INFO 1 accounts were created, 0 enabled, 1 disabled, and 0 given their password again. 0 rows conflict and 0 accounts have no row.
```

<!-- --8<-- [end:docs-dev] -->

## Manually testing a run

To run a playbook on real model data through the REST API, follow [Run a playbook through the REST API](../docs/howto/run-a-playbook-through-the-rest-api.md).
