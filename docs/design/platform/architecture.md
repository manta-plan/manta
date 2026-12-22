---
tags:
  - Manta developers
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Architecture

Manta keeps its modelling code separate from the code that schedules and runs it, so you can write and test a block without any of Manta's services.
This page covers the design principles, Manta's users and external systems, the packages and their dependencies, the running services, the interfaces between the parts, and the home of each kind of data.
It is for Manta developers and assumes you have read [The parts of Manta](../parts.md).

A project in Manta moves through [seven stages](../../user-guide/index.md).
In the Run stage, Manta runs a playbook.
A run saves its results after every block (at each [step](../playbooks/blocks-and-playbooks.md)) as revisions in a [data record](../../user-guide/concepts.md).

## Design principles

Five decisions answer most questions about why Manta is built the way it is.


1. The backend orchestrates runs and never runs modelling code.

It hands each run to an orchestration tool (Prefect) and reads its state back.
The backend process stays small, with no solver and no modelling framework installed.
[Orchestration with Prefect](orchestration.md) explains Manta's use of Prefect.


2. Prefect alone keeps a run's state.

A row of the `runs` table has a project and a Prefect flow run id, but no status, progress, or log column.
The backend reads a run's state from Prefect on every request, because state kept in two places drifts apart.

The one exception is the example run in a new account's example project.
Because that run never ran in the deployment's Prefect, its row has a `snapshot` of its state, steps, and logs instead of a flow run id.


3. The environment is the unit of isolation.

Manta runs each step in a container from the image of the environment defined by the step's block.
This isolation lets one playbook chain blocks whose dependencies could never be installed side by side, such as two modelling frameworks.


4. Everything about a block is known without importing it.

Manta describes every block as data (the [catalogue](../playbooks/blocks-and-playbooks.md#the-catalogue)), because no single Python environment can import every block.
The backend reads the catalogue to check a playbook made of blocks it could never import.
[Blocks, playbooks, and the catalogue](../playbooks/blocks-and-playbooks.md) explains the design.


5. A run carries its playbook as a document.

The backend sends the document itself to Prefect, not a name to look up later.
A run uses the playbook as it was when the run started, even if the library changes afterwards.

## Users and external systems

Manta is one system to the people who use it and to the services it relies on.

```mermaid
flowchart LR
    modeller["Modeller<br/>(browser)"] -- "HTTPS" --> manta["Manta"]
    author["Block author"] -- "Writes blocks<br/>and playbooks" --> library["Playbook library<br/>(playbook-library)"]
    library -- "Block image<br/>and catalogue" --> manta
    manta -- "OpenID Connect" --> idp["Identity provider<br/>(Keycloak)"]
    manta -- "Chat, when it is on" --> llm["Language model API"]
    manta -- "Feedback" --> feedback["Feedback web app<br/>(Google Apps Script)"]
```

A modeller uses Manta through the web app.
[Users and scope](../../user-guide/scope.md) describes each kind of user Manta is designed for and the constraints they place on it.

A block author never deploys code into the backend process.
Their blocks reach Manta in two forms: a container image that runs them and an entry in the catalogue that describes them.
`playbook-library`, in this repository, is currently the only playbook library whose block image Manta builds.
The local stack builds its block image; a deployed instance pulls the image that the [`publish-images.yml`](https://github.com/manta-plan/manta/blob/main/.github/workflows/publish-images.yml) workflow publishes.

!!! note "Playbook libraries outside this repository"

    We plan to move `playbook-library` to a repository of its own and to have [each playbook library build and publish its own image](../../roadmap/what-manta-will-become.md#playbook-libraries-outside-this-repository).

Manta signs users in through an identity provider over OpenID Connect.
The local stack runs Keycloak for this.
The identity provider is currently the only external system that Manta needs.
Three more are optional.
When `CHAT_ENABLED` is `true`, the backend sends the messages of the chat to a language model API, Gemini by default.
With the chat on, the docs ingest also downloads the PyPSA user guide from docs.pypsa.org, so the VM needs outbound HTTPS to that site.
When `FEEDBACK_SCRIPT_URL` is set, the backend forwards the feedback that users send from the web app to a Google Apps Script web app.
We plan to connect Manta to [a licence server for commercial solvers](../../roadmap/what-manta-will-become.md#solver-licences) and to [the identity provider that an organisation already runs](../../roadmap/what-manta-will-become.md#sign-in-roles-and-audit-records).

## The packages and their dependencies

Manta is a monorepo of six packages.

| Package              | Directory             | What it is                                                                                   |
| -------------------- | --------------------- | -------------------------------------------------------------------------------------------- |
| `manta`              | `backend/`            | The FastAPI web service: REST API, authentication, projects, and runs.                       |
| frontend             | `frontend/`           | The React web app, served by Vite in development and by Caddy in the frontend container, which pass `/v1` requests to the backend. |
| `playbook`           | `playbook/`           | The Python package that defines blocks and playbooks, checks a playbook, and runs it.        |
| `playbook-library`   | `playbook-library/`   | The blocks and playbooks Manta ships, built on PyPSA.                                        |
| `runner`             | `runner/`             | The Prefect flows that run a playbook and run each of its blocks in a container.             |
| `datarecord-session` | `datarecord-session/` | The service that serves read-only SQL on one project's datarecord stores over Quack, in one container per user and project. |

The diagram below shows which package imports which.
A solid arrow points from a package to what it imports, or to what it reads where its label says so.
A dotted arrow marks an import that is forbidden, with the test that fails if that import appears.

```mermaid
flowchart TB
    frontend["frontend"] -- "HTTP /v1" --> backend["manta (backend)"]
    backend --> runner["runner"]
    backend -- "Reads catalogue.json<br/>and playbooks/" --> library["playbook-library"]
    backend --> framework["playbook"]
    backend --> orchestration["Prefect"]
    runner --> framework
    runner --> orchestration
    library --> framework
    backend -- "HTTP, internal API" --> session["datarecord-session"]

    runner -. "Must not import<br/>runner/tests/test_isolation.py" .-> library
    runner -. "Must not import<br/>runner/tests/test_isolation.py" .-> backend
    framework -. "Must not import<br/>playbook/.../tests/test_isolation.py" .-> orchestration
    framework -. "Must not import<br/>playbook/.../tests/test_isolation.py" .-> backend
    library -. "Must not import<br/>playbook_library/tests/test_isolation.py" .-> orchestration
    library -. "Must not import<br/>playbook_library/tests/test_isolation.py" .-> backend
```

The frontend and `datarecord-session` import no other package of Manta.
The frontend calls the backend over HTTP, as the backend calls `datarecord-session`.

Each dotted arrow is a rule, checked by an import scan in the test file written on it:

- `runner` must not import `manta` or `playbook_library`.
  This is checked by [`runner/tests/test_isolation.py`](https://github.com/manta-plan/manta/blob/main/runner/tests/test_isolation.py).
- `playbook` must not import `manta`, Prefect, Docker, Kubernetes, Celery, or Airflow.
  This is checked by [`playbook/src/playbook/tests/test_isolation.py`](https://github.com/manta-plan/manta/blob/main/playbook/src/playbook/tests/test_isolation.py).
- `playbook-library` must not import the same set.
  This is checked by [`playbook-library/src/playbook_library/tests/test_isolation.py`](https://github.com/manta-plan/manta/blob/main/playbook-library/src/playbook_library/tests/test_isolation.py).
- Inside `playbook`, the `playbook.blocks` layer must not import `playbook.playbooks`.
  This is also checked by the `playbook` test file above.

These rules let `playbook` and `playbook-library` work outside Manta.
You can run a block as a plain method call and test it with no Prefect server or Docker daemon.
Code outside `playbook` schedules a block through the `BlockRunner` protocol in `playbook.playbooks`.
`runner` implements `BlockRunner` as `PrefectBlockRunner`.
The `runner` rule keeps `runner` reusable by any playbook library, because depending on one library would tie the runtime to it.
Because of the `playbook.blocks` rule, the blocks of a playbook library can depend on `playbook.blocks` alone, without the playbook layer.

The backend's dependency on `playbook-library` is the one edge that goes against this design.
The backend imports no playbook library, but it reads the `catalogue.json` and the `playbooks/` of each library listed in the `MANTA_BLOCK_SOURCES` environment variable as files from the installed package, so each library has to be installed with the backend.
A comment in `backend/pyproject.toml` marks the dependency on `playbook-library` as a shortcut.

!!! note "A backend without playbook libraries"

    We plan to stop the backend installing any playbook library, so that the catalogue and the playbooks of a library [reach the backend through routes for syncing](../../roadmap/what-manta-will-become.md#playbook-libraries-outside-this-repository).

The backend imports `playbook` itself, rather than talking to Prefect alone.
With Prefect alone, the backend could start runs, but it could neither check a playbook nor describe its blocks.
The web app could then build no settings forms and mark no problems.
The only way round that is a second copy of the checks in TypeScript, kept in step by hand.

`playbook` could also run as an HTTP service of its own, but it has no heavy dependencies that would call for a separate process.
Running it as a service would cost a service, a schema, and a deployment, which pays off only if something other than Python needs the playbook engine.

## The running system

A running Manta is the services in [`docker/compose-dev-services.yaml`](https://github.com/manta-plan/manta/blob/main/docker/compose-dev-services.yaml), the backend, and the frontend container.
[`docker/compose-dev-fullstack.yaml`](https://github.com/manta-plan/manta/blob/main/docker/compose-dev-fullstack.yaml) starts all of them.
The diagram below shows the long-lived parts and the connections between them.

!!! warning "Work in progress: diagram"

    A diagram is planned here: The services.
    It answers which processes run and how they talk, for Manta developers.
    It replaces the flowchart below.

```mermaid
flowchart LR
    browser["Browser"] -- "HTTP: web app, /v1 API, and /quack" --> caddy["Caddy<br/>(frontend container)"]
    caddy -- "HTTP: /v1 API" --> backend["Backend<br/>(manta, FastAPI)"]
    caddy -- "Quack check:<br/>/v1/datarecord-session/quack-auth" --> backend
    caddy -- "Quack" --> session["Datarecord session<br/>(one per user and project)"]
    backend -- "Docker socket: starts and stops<br/>containers; internal API" --> session
    backend -- "Log in, verify tokens" --> keycloak["Keycloak<br/>(identity provider)"]
    backend -- "Users, projects, runs,<br/>sessions, dashboards" --> postgres[("Postgres")]
    backend -- "Docs index of the chat" --> vectorpg[("Vector Postgres")]
    backend -- "Start runs, read states and logs" --> prefect["Prefect server"]
    backend -- "S3 API" --> seaweed[("SeaweedFS<br/>(S3 object store)")]
    session -- "Reads the project's<br/>datarecord stores" --> seaweed
    keycloak -- "Own database" --> postgres
    prefect -- "Own database" --> postgres
    pworker["Playbook worker<br/>(process pool manta-playbooks)"] -- "Polls, starts run-block,<br/>reads each step's revision reference" --> prefect
    bworker["Block worker<br/>(docker pool manta-blocks)"] -- "Polls" --> prefect
    bworker -- "Docker socket:<br/>starts a container per step<br/>without a cached output" --> blocks["Block containers"]
    blocks -- "State, logs and<br/>the output revision reference" --> prefect
    blocks -- "Read and write<br/>model revisions" --> seaweed
```

The browser loads the web app from Caddy in the frontend container, on port 80, and sends every `/v1` and `/quack` request to Caddy as well.
Caddy passes the `/v1` requests on to the backend on port 8000, which serves only the REST API.
In development, `pnpm dev` serves the web app from Vite on port 5173 instead.
Vite passes `/v1` requests to the backend and `/quack` requests to Caddy.
The backend logs a user in through Keycloak and checks each request's token against it.
Postgres holds three databases: the backend's own, Keycloak's, and Prefect's.
A second Postgres server, `vector-postgres`, holds the index of the docs that the chat searches.

A datarecord session is a container that serves read-only SQL on one project's datarecord stores to one user, over Quack (DuckDB's remote query protocol).
The backend starts one per user and project through the Docker socket.
The session reads the project's folder of the object store, `s3://<bucket>/<project uuid>/`.
For each `/quack` request, Caddy first asks the backend at `GET /v1/datarecord-session/quack-auth`.
The backend checks the user's token and that the user owns the project.
It answers with the session container's address in `X-Session-Upstream`, or with 409 when the project has no active session.
Caddy then passes the request to that container, without the user's token.
The backend calls the session's internal API by container name on the stack's `sessions` network, so it has to run in Compose.

Neither of the two Prefect workers that run playbooks imports a block.
The playbook worker polls the process pool `manta-playbooks` and runs the `run-playbook` flow, which starts one `run-block` flow run for each step that runs.
The block worker polls the docker pool `manta-blocks` and starts a fresh container for each `run-block` flow run through the host's Docker socket.
Each container runs from the image of the environment defined by the block.
That image contains `playbook-library`, the block's dependencies, Prefect, and `runner`.
A step whose output an earlier run already wrote gets a `run-block` flow run that is completed from the start, so no container starts for it (see [Reusing an earlier output](run-lifecycle.md#reusing-an-earlier-output)).

A playbook run continues while the backend restarts, because the backend is not in the execution path.
[Orchestration with Prefect](orchestration.md#why-the-playbook-flow-runs-on-a-process-pool) explains why the playbook flow runs on a long-lived process worker and not in a container per run.

Three one-shot services run when the stack starts and then exit.
`block-image-builder-pypsa` builds the block image for the `pypsa` environment.
`datarecord-session-image-builder`, in `docker/compose-dev-backend.yaml`, builds the image of the datarecord session.
`playbooks-provision` runs `python -m runner.deploy`, which creates both work pools, registers the two deployments, and replaces Manta's Prefect [automations](orchestration.md#what-ends-a-run-whose-process-is-gone).

## The interfaces between the parts

Each pair of parts that work together shares one document or one protocol.
A part reaches another only through it.
The table below shows each pair, what they share, and where that is defined.

!!! warning "Work in progress: diagram"

    A diagram is planned here: The interfaces between the parts.
    It answers which document or protocol each pair of parts shares, for Manta developers.

| Parts | What they share | Where it is defined |
| ----- | --------------- | ------------------- |
| The web app and the backend | The REST API under `/v1` | The backend's OpenAPI schema, which the [REST API](../../reference/backend/rest-api.md) reference shows |
| The backend and Prefect | The Prefect API, through which the backend starts a `run-playbook` flow run and reads back its state, its child flow runs, and its logs | Prefect's Python client, which the backend and `runner` pin to the version of the Prefect server |
| The backend and `runner` | The parameters of a `run-playbook` flow run: the playbook document, the input values, the starting revision reference, and the catalogue | `runner.flows`, from which the backend imports the deployment name, the encoding of the catalogue, the key of each step's output artifact, and the names of the states and the tag that mark a reused or timed-out step |
| `playbook` and `runner` | The `BlockRunner` protocol, which `runner` implements as `PrefectBlockRunner` | `playbook.playbooks` |
| One step and the next | A revision reference: a store URL, a revision uuid, and an optional selection | The table artifact that each `run-block` flow run publishes in Prefect |
| The backend and `playbook-library` | The shipped playbooks and the catalogue | The installed package, with the catalogue in its `catalogue.json` |
| The browser and the datarecord session | Quack, DuckDB's remote query protocol, through `/quack` | DuckDB. Caddy asks the backend's `/v1/datarecord-session/quack-auth` to check each request before it passes the request on. |
| The backend and the datarecord session | The session's internal HTTP API, through which the backend registers the revisions a user queries and sends the changes a user commits | `datarecord-session/src/datarecord_session/main.py` |
| The backend, the block containers, and the datarecord session, with the object store | The S3 API | The object store, SeaweedFS in every stack of this repository |
| The backend and Keycloak | OpenID Connect, through which the backend logs a user in and checks each request's token | Keycloak's realm for Manta, `docker/conf/manta-realm.json` |

A part may assume about another only what their shared document or protocol states.
The web app relies on the shape of each response in the OpenAPI schema, but not on the tables behind it.
The playbook worker relies on a revision reference pointing at one revision, but never opens the store.
The backend relies on the state of a run as Prefect reports it, but not on what a worker does to reach it.

Because of this, you can change what is inside a part, such as the tables of the backend or the image of a block environment, without a change to any other part.
A change to a shared document changes both sides in the same pull request.
For example, a change to a route changes `docs/reference/backend/openapi.json`, which CI checks, and the fetch helpers of the web app, which are written by hand in the folders under `frontend/src/features/`.

## Where data lives

Each kind of data has one home.
Prefect holds pointers to model data, but never the data itself.

| Store              | What it contains                                                                                                                                                  |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Postgres           | The backend's `users`, `projects`, `runs`, `datarecord_sessions`, `dashboards`, and `saved_elements` tables, plus Keycloak's and Prefect's own databases. A `runs` row has the project, the playbook name, the Prefect flow run id, and the inputs and settings the run was created with. A `datarecord_sessions` row has a session's state, tokens, and container. The chat's index of the docs, the `doc_chunks` table, is on the second Postgres server, `vector-postgres`. |
| Object store       | The versioned stores of model data (`datarecord` stores), where every block writes a new revision of the model. |
| Prefect            | The parameters, state, and logs of each flow run, plus the table artifact that holds each step's output revision reference. |

A [revision reference](../playbooks/blocks-and-playbooks.md#revision-references) is a pointer, never the model itself: a store URL, the uuid of one revision in that store, and an optional selection.
Model data never passes through Prefect or the workers, because only revision references cross between processes.
[How data moves between steps](run-lifecycle.md#how-data-moves-between-steps) follows one revision reference from step to step.

You find the models a run produces as revisions in the `datarecord` store.

[Orchestration with Prefect](orchestration.md#the-runs-table) lists the columns of the `runs` table and gives the reasons that a run's state stays in Prefect and out of that table.

## Where to read next

The package READMEs go into each package in detail:

- [`playbook/README.md`](https://github.com/manta-plan/manta/blob/main/playbook/README.md) describes the modules of the package and how to test it.
- [`playbook-library/README.md`](https://github.com/manta-plan/manta/blob/main/playbook-library/README.md) describes its environments, its tests, and the rules for a block that uses PyPSA.
- [`runner/README.md`](https://github.com/manta-plan/manta/blob/main/runner/README.md) explains the two flows, the work pools, and the block images.
- [`docker/README.md`](https://github.com/manta-plan/manta/blob/main/docker/README.md) describes each local service.
- [`CONTRIBUTING.md`](https://github.com/manta-plan/manta/blob/main/CONTRIBUTING.md) sets out the backend's layers and the coding standards.

The other explanation pages go deeper into one part each:

- [The backend](backend.md) explains what is inside the backend and what it never does.
- [Orchestration with Prefect](orchestration.md) explains the two flows, the work pools, and why run state stays in Prefect.
- [Blocks, playbooks, and the catalogue](../playbooks/blocks-and-playbooks.md) explains how blocks are listed by name in a playbook and how a process that cannot import them still checks the playbook.
- [Run lifecycle](run-lifecycle.md) follows one run from click to result and explains where a run is checked and what happens when part of it fails.
- [Deployment](../deployment/deployment.md) explains how the stack is set up and what changes on Kubernetes.
- [Trust boundaries](../deployment/trust-boundaries.md) explains where Manta's trust boundaries are and what crosses each one.
- [Technology choices](../technology-choices.md) explains why Manta uses each of its main technologies and which alternative each one replaced.
- [What Manta will become](../../roadmap/what-manta-will-become.md) and [Open questions](../../roadmap/open-questions.md) cover what is not built yet.

The reference pages list the interfaces:

- [`playbook` API](../../reference/playbook/api.md)
- [`runner` API](../../reference/runner/api.md)
- [REST API](../../reference/backend/rest-api.md)
