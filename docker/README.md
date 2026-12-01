<!--
SPDX-FileCopyrightText: Manta contributors

SPDX-License-Identifier: CC-BY-4.0
-->

# Manta Docker

Local development services, run via [Docker Compose](https://docs.docker.com/compose/).

**Not meant for production.** These compose files are for local dev only — no restart policy (crashes should be visible, not silently healed), default credentials, no backups/replication.
Production deployment is a separate, not-yet-addressed concern.

## Usage

```bash
cd docker
docker compose --env-file ../backend/.env -f compose-dev-services.yaml up
```

The [root README](../README.md#running-manta-locally) runs the same commands from the repo root, as `docker compose -f docker/compose-dev-fullstack.yaml --env-file backend/.env ...`.
Both work.

Configuration (credentials, port) lives in [`backend/.env`](../backend/.env) — the same file the backend app reads — not here, so there's one source of truth instead of two.

To run the app itself in containers too, use one of the files layered on top:

- `compose-dev-backend.yaml` — every service above plus the backend.
- `compose-dev-fullstack.yaml` — everything in `compose-dev-backend.yaml` plus the frontend.

```bash
docker compose --env-file ../backend/.env -f compose-dev-fullstack.yaml up --build
```

To run the backend on the host instead (`uv run manta`), stop its container first: they share port 8000.
The frontend container is on port 80 and `pnpm dev` on 5173, so the two can run side by side.

The app is then at <http://localhost> (port 80, `FRONTEND_PORT`).
The frontend's data catalogue reads from the temporary **quack-server** (see below), which only starts with its profile.
Deploys therefore run:

```bash
cd docker

docker compose --env-file ../backend/.env -f compose-dev-fullstack.yaml \
  --profile temporary-quack-setup up --build
```

The frontend container's Caddy proxies `/api/*` and `/quack` to `quack-server:8080`, so the browser reaches it on the frontend's own origin.
A `/quack` request with an `X-Manta-Project` header goes to the user's datarecord session instead, after the backend's check.
Caddy reaches the session containers by name, so the frontend must stay on `${MANTA_DOCKER_NETWORK}` (`manta_default`, the compose project's network).
The record server's settings live in [`backend/.env`](../backend/.env) with the rest: `FRONTEND_PORT`, `QUACK_SERVER_PORT` (`8010`) and `QUACK_TOKEN` (`devtoken`).
The token is also built into the public frontend bundle, so only a dev value belongs there.
The app calls the server on its own origin, over the page's own protocol, so a plain-HTTP deploy (a VM by IP) works as is, and a domain gets HTTPS from Caddy.
No CORS settings are needed.

### Deployed instances

A deployed instance doesn't build anything.
`compose-deploy.yaml` is layered on `compose-dev-fullstack.yaml` by `scripts/deploy/vm-deploy.sh`: it runs the images that CI pushed to GHCR (`MANTA_IMAGE_PREFIX` and `IMAGE_TAG` pick which) and adds restart policies.
See the root README's "Internal test deployment".

On a deployed instance only the frontend's Caddy publishes ports, 80 and 443.
`compose-deploy.yaml` drops the dev files' published ports for Postgres,
SeaweedFS, Prefect, Keycloak, the backend and the record server, which use
default credentials; the services still reach each other over the compose
network. Check it on the VM with `docker ps`: only `frontend` shows `->` port
mappings.

`BIND_IP` sets the host address Caddy publishes on. It defaults to `0.0.0.0`
(every interface), so local runs and deployments behave as before when it is
unset. Set it to `127.0.0.1` to keep the app off the network (this needs Docker
Engine 28.0.0 or later), or to a private
address behind a load balancer. The Deploy workflow reads it from a repository
variable, or from the VM's environment (the environment's value wins), and
passes it on as `--bind-ip`. To reach a Prefect or Keycloak UI on a deployed
instance, use an SSH tunnel to the container's address (`docker inspect` shows
it), as nothing is published.

### HTTPS on a domain

Set `SITE_ADDRESS` in [`backend/.env`](../backend/.env) (or export it before `docker compose`) to the domain name, for example `SITE_ADDRESS=manta.example.org`.
Point the domain's DNS at the host first.
Caddy then obtains and renews a Let's Encrypt certificate itself, which needs ports **80 and 443** reachable from the internet (80 for the challenge and the redirect to HTTPS).
The certificates are kept in the `caddy-data` volume, so recreating the container doesn't request new ones.
`FRONTEND_HTTPS_PORT` (`443`) is the host port for HTTPS.

Leave `SITE_ADDRESS` empty to serve plain HTTP on `FRONTEND_PORT`.
That is also the setup for a load balancer that terminates TLS, such as a Google Cloud HTTPS load balancer with a Google-managed certificate: forward it to port 80, and the VM needs no certificate and no public 443.

The frontend is served on `FRONTEND_PORT` (`80`, in `backend/.env`): <http://localhost>.
`pnpm dev` stays on 5173, and its Vite server proxies the same record server paths to `localhost:${QUACK_SERVER_PORT}` (`8010`, published on the host's loopback only), reading both that port and the token from `backend/.env`.
Set `QUACK_SERVER_PORT` to a free host port if 8010 is taken.

## Services

- **postgres** — the app database.
  Also hosts Keycloak's and Prefect's own databases, each created by the matching script in `conf/postgres-init/` on the volume's **first boot only** — after pulling a change to those scripts, remove the volume to re-initialise (this wipes local dev data): `docker volume rm manta_postgres-data`.
- **seaweedfs** — S3-compatible object storage (see [S3FileStorageService](../backend/src/manta/services/s3_file_storage_service.py)), running via SeaweedFS's own `mini` command (single-container master+volume+filer+S3+Admin UI, purpose-built for dev/small-scale use).
  Once running, the Admin UI (bucket/object browser, cluster status) is at `http://localhost:23646` by default (`SEAWEEDFS_ADMIN_PORT` in [`backend/.env`](../backend/.env)).
- **prefect-server** — workflow orchestration, backed by its own Postgres database (not SQLite).
  UI at [localhost:4200](http://localhost:4200).
- **keycloak** - identity provider, you can access it with bootstrap credentials via [localhost:8080](http://localhost:8080)
- **quack-server** — *temporary*, **opt-in** (compose profile `temporary-quack-setup`: add `--profile temporary-quack-setup` to the `up` command above, or name the service) record server that exposes a datarecord to the browser (DuckDB-Wasm) over the Quack protocol, used to port the Build / Inspect / Analyse tabs before datarecord is integrated into the backend.
  Copied from baby-manta's `server/`; see [quack-server/README.md](quack-server/README.md).
  Listens on `localhost:${QUACK_SERVER_PORT}`, token `${QUACK_TOKEN}` (both in `backend/.env`).
  It reads the example stores the backend seeds into SeaweedFS (`s3://${S3_BUCKET}/example-data`, `EXAMPLE_DATA_SEED=true`), so it serves nothing until the backend has started once; it picks them up within a minute.
  Set `QUACK_RECORDS_ROOT=/srv/data/records` to serve the git-ignored `docker/quack-server/data/records` folder instead.
- **datarecord-session-image-builder** (in `compose-dev-backend.yaml`) builds the image `${DATARECORD_SESSION_IMAGE}` of the [datarecord session](../datarecord-session/README.md) and exits.
  From that image the backend container starts a session per user and project on `${MANTA_DOCKER_NETWORK}`, through the Docker socket.
  A backend on the host cannot reach those containers by name.
  The backend stops a session that has not been used for `${DATARECORD_SESSION_MAX_IDLE_MINUTES}` (`10`) and removes session containers on `${MANTA_DOCKER_NETWORK}` that no active session points to (`DATARECORD_SESSION_SWEEP=false` turns both off).

## Testing

`compose-test-services.yaml` is used only by the backend's integration test suite — see [backend/tests/integration/conftest.py](../backend/tests/integration/conftest.py).
It `include`s `compose-dev-services.yaml` wholesale (every service, as-is) and gives the stack its own Compose project name.
Host ports are randomized via [`.env.test`](.env.test), loaded on top of `backend/.env`, so a test run never clashes with a locally running dev stack.
You don't need to run any of this yourself; `uv run pytest tests/integration` boots and tears it down automatically.
