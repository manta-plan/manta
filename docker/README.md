<!--
SPDX-FileCopyrightText: Manta contributors

SPDX-License-Identifier: CC-BY-4.0
-->

# Manta Docker

The Compose files in this folder start the services Manta needs and, if you want, the backend and the frontend, with [Docker Compose](https://docs.docker.com/compose/).

The `compose-dev-*.yaml` files are for local development only: they use default credentials, keep no backups, and set no restart policy, so a crashed service stays visible.
The internal test deployment layers `compose-deploy.yaml` on them (see [Deployed instances](#deployed-instances)), but it is a prototype with no backups and not a production deployment.

[Deployment](../docs/explanation/deployment/deployment.md) describes how the stack runs on a laptop and on the test deployment's VM, and what differs between the two.

## Usage

Each file includes the one above it in this table, so you name one file:

| File | Starts |
| --- | --- |
| `compose-dev-services.yaml` | The supporting services: Postgres, the vector Postgres, SeaweedFS, Prefect, Keycloak, and the services that run playbooks. |
| `compose-dev-backend.yaml` | The supporting services and the backend. |
| `compose-dev-fullstack.yaml` | The supporting services, the backend, and the frontend. |

```bash
cd docker
docker compose --env-file ../backend/.env -f compose-dev-services.yaml up
```

To build and run the whole app in containers:

```bash
docker compose --env-file ../backend/.env -f compose-dev-fullstack.yaml up --build
```

The [root README](../README.md#running-manta-locally) runs the same commands from the repo root, as `docker compose -f docker/compose-dev-fullstack.yaml --env-file backend/.env ...`.
Both work.

Credentials and ports are set in [`backend/.env`](../backend/.env), the file the backend itself reads, so each value is set in one place.

The frontend container serves the app at <http://localhost>, on the host port `FRONTEND_PORT` (`80`).
`pnpm dev` serves on 5173, so the two can run side by side.
A backend on the host (`uv run manta`) shares port 8000 with the backend container, so stop the container first.

The frontend container's Caddy sends every `/quack` request to the user's datarecord session, after the backend has checked the request.
The browser therefore reaches the session on the frontend's own origin and over the page's own protocol, and no CORS settings are needed.
A plain-HTTP deployment, such as a VM reached by its IP address, works as it is, and a domain gets HTTPS from Caddy.
Caddy reaches the session containers by name, so the frontend must stay on `${DATARECORD_SESSION_NETWORK}` (`manta_sessions`, a network of the Compose project).
On that network a session container reaches only the object store, the backend, and the frontend, but not Prefect, Postgres, or Keycloak.
The Vite server of `pnpm dev` proxies `/quack` to that Caddy on `localhost:80`.
Set `QUACK_PROXY_URL` if the frontend container is published on another port.

### Deployed instances

A deployed instance doesn't build anything.
`scripts/deploy/vm-deploy.sh` layers `compose-deploy.yaml` on `compose-dev-fullstack.yaml`.
`compose-deploy.yaml` runs the images that CI pushed to GHCR, which `MANTA_IMAGE_PREFIX` and `IMAGE_TAG` select, and adds a restart policy to every long-lived service.
See [Test deployment](../docs/contributing/test-deployment.md).

On a deployed instance only the frontend's Caddy publishes ports, 80 and 443.
`compose-deploy.yaml` drops the ports that the dev files publish for Postgres, the vector Postgres, SeaweedFS, Prefect, Keycloak, and the backend, because those services use default credentials.
The services still reach each other over the Compose network.
To check it on the VM, run `docker ps`: only `frontend` shows `->` port mappings.
To reach the Prefect or Keycloak UI on a deployed instance, open an SSH tunnel to the container's address, which `docker inspect` shows.

The Prefect API requires the login in `PREFECT_API_AUTH_STRING`.
The default in `backend/.env` is public, so set a deployed instance's own as a GitHub secret of that name (see [Instance settings](../docs/contributing/test-deployment.md#instance-settings)).

`BIND_IP` sets the host address that Caddy publishes on.
It defaults to `0.0.0.0`, which is every interface.
Set it to `127.0.0.1` to keep the app off the network, which needs Docker Engine 28.0.0 or later, or to a private address behind a load balancer.
The Deploy workflow reads it from a repository variable or from a variable of the VM's environment, where the environment's value wins, and passes it to `vm-deploy.sh` as `--bind-ip`.

### HTTPS on a domain

Set `SITE_ADDRESS` in [`backend/.env`](../backend/.env) (or export it before `docker compose`) to the domain name, for example `SITE_ADDRESS=manta.example.org`.
Point the domain's DNS at the host first.
Caddy then obtains and renews a Let's Encrypt certificate itself, which needs ports 80 and 443 reachable from the internet: 80 for the challenge and the redirect to HTTPS.
The certificates are kept in the `caddy-data` volume, so recreating the container doesn't request new ones.
`FRONTEND_HTTPS_PORT` (`443`) is the host port for HTTPS.

Leave `SITE_ADDRESS` empty to serve plain HTTP on `FRONTEND_PORT`.
That is also the setup for a load balancer that terminates TLS, such as a Google Cloud HTTPS load balancer with a Google-managed certificate: forward it to port 80, and the VM needs no certificate and no public 443.

## Services

- **postgres** is the app database, on plain `postgres:17-alpine`.
  It also hosts the databases of Keycloak and Prefect.
  The matching script in `conf/postgres-init/` creates each of them, on the first boot of the volume only.
  After pulling a change to those scripts, remove the volume, which wipes local dev data: `docker volume rm manta_postgres-data`.
- **vector-postgres** is a separate Postgres with pgvector (`pgvector/pgvector:pg17`) that holds only the chat's docs index, the `doc_chunks` table.
  Its content is regenerated from the docs (see [Chat docs index](#chat-docs-index)), so its volume `manta_vector-postgres-data` can be removed at any time.
  Its host port is `VECTOR_POSTGRES_PORT` (`5433`).
- **seaweedfs** is the S3-compatible object storage (see [S3FileStorageService](../backend/src/manta/services/s3_file_storage_service.py)).
  It runs SeaweedFS's `mini` command, which starts the master, volume server, filer, S3 gateway, and Admin UI in one process, for development and small deployments.
  The Admin UI, with a bucket and object browser and the cluster status, is at <http://localhost:23646> (`SEAWEEDFS_ADMIN_PORT` in [`backend/.env`](../backend/.env)).
- **prefect-server** orchestrates the playbook runs and keeps its state in its own database on `postgres`, not in SQLite.
  Its UI is at <http://localhost:4200> and asks for the login in `PREFECT_API_AUTH_STRING` (`prefect:prefect` in [`backend/.env`](../backend/.env)).
- **block-image-builder-pypsa**, **playbooks-provision**, **block-worker**, and **playbook-worker** run playbooks.
  The first builds the image of the `pypsa` block environment and exits, the second creates the Prefect work pools and deployments and exits, and the two workers stay running.
  [Deployment](../docs/explanation/deployment/deployment.md) describes them.
- **keycloak** is the identity provider.
  Its admin console is at <http://localhost:8080>, with the bootstrap login `admin`/`admin`.
- **datarecord-session-image-builder** (in `compose-dev-backend.yaml`) builds the image `${DATARECORD_SESSION_IMAGE}` of the [datarecord session](../datarecord-session/README.md) and exits.
  From that image the backend container starts a session per user and project on `${DATARECORD_SESSION_NETWORK}`, through the Docker socket.
  A backend on the host cannot reach those containers by name.
  The backend stops a session that has not been used for `${DATARECORD_SESSION_MAX_IDLE_MINUTES}` (`10`) and removes session containers on `${DATARECORD_SESSION_NETWORK}` that no active session points to (`DATARECORD_SESSION_SWEEP=false` turns both off).
  Each session container can have a memory limit, `${DATARECORD_SESSION_MEMORY_LIMIT_MB}` in MiB, and a CPU limit, `${DATARECORD_SESSION_CPU_LIMIT}` in CPUs (`0` is no limit).
  `backend/.env` sets 1536 MiB and 1 CPU.
  The backend reads them when it starts, so a changed limit applies to the sessions started after a restart of the backend.
- **docs-ingest** (in `compose-dev-chat.yaml`) brings the docs index in line with `docs/` and with the PyPSA user guide on docs.pypsa.org on every `up`, then exits.
  If the PyPSA download fails, it exits with an error once Manta's own docs are in, as [Chat docs index](#chat-docs-index) describes.
  It is the only service that file adds: Gemini answers the chat and embeds the docs, so the stack runs no model server.

### Upgrading from the single pgvector Postgres

A volume from before `vector-postgres` existed has `doc_chunks` and the `vector` extension in the app database, because `postgres` then ran on the pgvector image.
Remove that volume once, which wipes local dev data: `docker volume rm manta_postgres-data`.
Otherwise the backend fails on startup, because the app database's migration history names a revision that has moved to the vector database.

### Upgrading from the Ollama embeddings

A docs index from before the chat used Gemini was embedded with `bge-m3` on an `ollama` service.
The next `up` replaces that index by itself, page by page, because the embedding model has changed (see [Chat docs index](#chat-docs-index)).
The table, its 1024-dimension vector column, and its index stay as they are, so no migration runs.
The model volume is left behind, and you can remove it by hand: `docker volume rm manta_ollama-models`.

## AI chat

The chat runs on Google Gemini, through Gemini's OpenAI-compatible API at `https://generativelanguage.googleapis.com/v1beta/openai`.
The chat routes are off unless `CHAT_ENABLED` is `true`, and [`backend/.env`](../backend/.env) sets it to `false`.
The same file sets the two models:

| Job | Model | Settings |
| --- | --- | --- |
| Answers the chat | `gemini-3.5-flash-lite` | `CHAT_BASE_URL`, `CHAT_MODEL` |
| Embeds the docs and the questions, at 1024 dimensions | `gemini-embedding-2` | `CHAT_EMBED_BASE_URL`, `CHAT_EMBED_MODEL` |

Both jobs need an API key, in `CHAT_API_KEY` and `CHAT_EMBED_API_KEY`.
The key is never written to a file in plain text.
[`backend/chat.op.env`](../backend/chat.op.env) contains only 1Password references, one per variable, and both point to the same Gemini key.
`op run` reads the key from 1Password and sets both variables for the one command it starts.
This needs the [1Password CLI](https://developer.1password.com/docs/cli/) signed in (`op signin`).
Without `CHAT_API_KEY` the chat answers `model_unavailable`.
Without `CHAT_EMBED_API_KEY`, `manta-ingest-docs` and the docs search send their embedding requests with no key.

`compose-dev-chat.yaml` is layered on `compose-dev-backend.yaml`, so start the stack with:

```bash
cd docker
op run --env-file=../backend/chat.op.env -- docker compose --env-file ../backend/.env -f compose-dev-backend.yaml -f compose-dev-chat.yaml up --build
```

For a backend on the host, start it the same way:

```bash
cd backend
op run --env-file=chat.op.env -- uv run manta
```

`load_dotenv()` does not override a variable that is already set, so the keys from `op run` win over the empty `CHAT_API_KEY=` and `CHAT_EMBED_API_KEY=` in `backend/.env`.

### Without a key, on Vertex AI

`CHAT_AUTH_MODE` chooses how the backend and `manta-ingest-docs` authenticate:

| `CHAT_AUTH_MODE` | Credential | Where |
| --- | --- | --- |
| `api_key` (default) | the key in `CHAT_API_KEY` and `CHAT_EMBED_API_KEY`, sent in the header `CHAT_AUTH_HEADER` names | local development |
| `gcp_service_account` | a short-lived token from Application Default Credentials, and both keys are ignored | a deployed instance on a GCP VM |

With `gcp_service_account` the chat model's base URL points to Vertex AI's OpenAI-compatible API, `https://aiplatform.googleapis.com/v1/projects/<project>/locations/global/endpoints/openapi`, and its model name takes the prefix `google/`.

Vertex AI does not serve `gemini-embedding-2` through that API, so the embeddings use Vertex AI's own `:embedContent` call there, which `CHAT_EMBED_API=vertex` selects.
That call takes one text, so the ingest sends one request for each chunk:

| Setting | With `CHAT_EMBED_API=openai` (default) | With `CHAT_EMBED_API=vertex` |
| --- | --- | --- |
| `CHAT_EMBED_BASE_URL` | the OpenAI-compatible API base | `https://aiplatform.googleapis.com/v1beta1/projects/<project>/locations/global` |
| `CHAT_EMBED_MODEL` | `gemini-embedding-2` | `gemini-embedding-2`, with no `google/` prefix |
| The request | `POST <base>/embeddings` | `POST <base>/publishers/google/models/<model>:embedContent` |

Vertex AI serves the model in the location `global` only.
On a GCP VM the credentials are those of the VM's service account.
[Test deployment](../docs/contributing/test-deployment.md#ai-chat) has the roles it needs and the settings of a deployed instance.
On your own machine, `gcloud auth application-default login` gives a backend on the host your own credentials in the same mode, so `op run` is not needed.
A backend in a container does not see them.

A deployed instance does not use `compose-dev-chat.yaml`: `compose-deploy.yaml` has its own `docs-ingest`, which runs on every deployment of an instance with `CHAT_ENABLED=true`.

### Chat docs index

`manta-ingest-docs ingest` splits each docs page into chunks, embeds them, and stores them in `doc_chunks` on `vector-postgres`.
It keeps a SHA-256 hash of each page and the name of the embedding model with its chunks.
A page with the same hash and model is skipped, a new or changed page is embedded again in its own transaction, and the chunks of a removed page are deleted.
A change of `CHAT_EMBED_MODEL` therefore embeds every page again by itself, and replaces the rows of the earlier model.
Only a change to the chunking code needs `--force`.

The index holds two sources, which are ingested and searched apart: Manta's own docs, and the user guide of the PyPSA documentation.
The chat searches the second one through its `search_pypsa_docs` tool, to explain PyPSA terms such as the attribute `p_nom_opt`.
`ingest` and `status` download the PyPSA pages from `https://docs.pypsa.org/<version>/` on every run, and the hash of each page decides whether it is embedded, so a run with no new PyPSA version embeds none of them.
If the download fails, the ingest of Manta's own docs still completes, the stored PyPSA chunks stay as they are, and the command exits with an error.

| Variable                   | Default               | Meaning                                                                                              |
| -------------------------- | --------------------- | ---------------------------------------------------------------------------------------------------- |
| `CHAT_PYPSA_DOCS_VERSION`  | `v1.4.0`              | The version of the PyPSA documentation, which follows the PyPSA version that `playbook-library/pixi.lock` locks. Set it to empty to index no PyPSA documentation and to take the tool away from the chat. |
| `CHAT_PYPSA_DOCS_SECTIONS` | `user-guide`          | The paths below the version that are indexed. The API reference and the examples are left out, and so is any page that is a rendered Jupyter notebook. |
| `CHAT_PYPSA_DOCS_EXCLUDED` | `user-guide/plotting` | Paths below those sections that are left out.                                                        |
| `CHAT_PYPSA_DOCS_BASE_URL` | `https://docs.pypsa.org` | The site the pages are downloaded from. A citation links to docs.pypsa.org even when this names a mirror. |

After an upgrade of PyPSA in `playbook-library`, a unit test of the backend fails until the default of `CHAT_PYPSA_DOCS_VERSION` in `chat_config.py` names the new version.
The next ingest then replaces every PyPSA page with the one of that version.
The PyPSA documentation is licensed CC-BY-4.0, and each answer that uses it cites the page as a source.
The search needs pgvector 0.8 or later, which `pgvector/pgvector:pg17` has.

`manta-ingest-docs` asks the model for 1024 dimensions, the size of the `doc_chunks.embedding` column.
If the model returns another size, the ingest stops with an error.

The `docs-ingest` service runs it on every `up`.
To run it by hand, from `docker/`:

```bash
# Sync after editing the docs or changing the PyPSA version.
op run --env-file=../backend/chat.op.env -- docker compose --env-file ../backend/.env -f compose-dev-backend.yaml -f compose-dev-chat.yaml run --rm docs-ingest
# List the new, changed, and removed pages, embedding nothing.
docker compose --env-file ../backend/.env -f compose-dev-backend.yaml -f compose-dev-chat.yaml run --rm docs-ingest uv run --no-sync manta-ingest-docs status
# Embed every page again, after a change to the chunking.
op run --env-file=../backend/chat.op.env -- docker compose --env-file ../backend/.env -f compose-dev-backend.yaml -f compose-dev-chat.yaml run --rm docs-ingest uv run --no-sync manta-ingest-docs ingest --force
```

The two commands that embed need the key from `op run`, and `status` runs without one.
To see what a search returns, add `search "<question>"` for Manta's docs or `search --source pypsa "p_nom_opt"` for the PyPSA documentation, which needs the key too.
`docs-ingest` mounts `docs/` read-only, so an edited page needs no image rebuild.
On the host, with `vector-postgres` running:

```bash
cd backend
op run --env-file=chat.op.env -- uv run manta-ingest-docs ingest
```

## Testing

Only the backend's integration tests use `compose-test-services.yaml` (see [backend/tests/integration/conftest.py](../backend/tests/integration/conftest.py)).
It includes every service of `compose-dev-services.yaml` unchanged and gives the stack its own Compose project name, `manta-test`.
[`.env.test`](.env.test) is loaded on top of `backend/.env` and sets each host port to `0`, so Docker picks a free port and a test run doesn't clash with a running dev stack.
You don't start this stack yourself: `uv run pytest tests/integration`, in `backend/`, starts it and removes it again.
