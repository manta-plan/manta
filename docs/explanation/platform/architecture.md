---
tags:
  - Manta developers
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Architecture

A project in Manta progresses from Build to Run to Inspect to Analyze, as the [user guide](../../user-guide/index.md) describes.
A playbook is a workflow template for the Run stage of that path.
A run saves its results at each step (after every block) as revisions in a data record.

Manta keeps its modelling code separate from the code that schedules and runs it.
So you can write and test a block without any of Manta's services.
This page covers the design principles, who and what Manta talks to, the packages and their dependencies, the running services, and the interfaces between the parts.
It then follows one playbook run, and states where each kind of data is kept.
It is for Manta developers, and it assumes you know what a block and a playbook are, which are defined in the [user guide concepts page](../../user-guide/concepts.md).

## Design principles

Five decisions answer most questions about why Manta is built the way it is.


1. The backend orchestrates runs and never runs modelling code.

It hands each run to Prefect, the orchestration tool, and reads the state back.
So the backend process stays small and installs no solver and no modelling framework.
[Orchestration with Prefect](orchestration.md) explains how Manta uses Prefect.


2. Prefect is the only record of a run's state.

The `runs` table links a project to a Prefect flow run and has no status, progress or log column.
State kept in two places drifts apart, so the backend reads it from Prefect on every request.
The one exception is the example run that the backend adds to a new account's Example project.
That run never ran in the deployment's Prefect, so its row holds a `snapshot` of its state, steps and logs instead of a flow run id.


3. The environment is the unit of isolation.

A block names the environment it needs, and that name picks the container image its step runs in.
So one playbook can chain blocks whose dependencies could never be installed side by side, such as two modelling frameworks.


4. Everything about a block is known without importing it.

No single Python environment can import every block, so Manta describes each block as data, in the catalogue.
The backend checks a playbook made of blocks it could never import.
[Blocks, playbooks and the catalogue](../playbooks/blocks-and-playbooks.md) explains the design.


5. The playbook document is the form in which a playbook travels.

The backend sends the document itself to Prefect, not a name to look up later.
So a run uses the playbook as it was when the run started, even if the library changes afterwards.

## Manta and the world around it

Manta is one system to the people who use it and to the services it relies on.

```mermaid
flowchart LR
    modeller["Modeller<br/>(browser)"] -- "HTTPS" --> manta["Manta"]
    author["Block author"] -- "writes blocks<br/>and playbooks" --> library["Playbook library<br/>(playbook-library)"]
    library -- "block image<br/>and catalogue" --> manta
    manta -- "OpenID Connect" --> idp["Identity provider<br/>(Keycloak)"]
```

A modeller uses Manta through the web app.
[Users and scope](../../user-guide/scope.md) describes each kind of user Manta is designed for, and the constraints they place on it.

A block author never deploys code into the backend process.
Their blocks reach Manta in two forms: a container image that runs them, and an entry in the catalogue that describes them.
Today the only playbook library is `playbook-library`, in this repository, and the block image is built from it on the local machine.

Manta signs users in through an identity provider over OpenID Connect.
The local stack runs Keycloak for this.
[What Manta will become](../roadmap/what-manta-will-become.md) describes the external systems Manta does not talk to yet, such as a solver licence server and an organisation's own identity provider.

## The packages and their dependencies

Manta is a monorepo of five packages.

| Package            | Directory           | What it is                                                                                   |
| ------------------ | ------------------- | -------------------------------------------------------------------------------------------- |
| `manta`            | `backend/`          | The FastAPI web service: REST API, authentication, projects and runs.                        |
| frontend           | `frontend/`         | The React web app, served by Vite, which passes `/v1` requests to the backend.              |
| `playbook`         | `playbook/`         | The modelling framework: what a block and a playbook are, how to check and run a playbook.  |
| `playbook-library` | `playbook-library/` | The blocks and playbooks Manta ships, built on PyPSA.                                        |
| `runner`           | `runner/`           | The Prefect flows that run a playbook and run each of its blocks in a container.             |

The arrows below show which package imports which.
A dotted arrow marks an import that is forbidden, and the test named on it fails if the import appears.

```mermaid
flowchart TB
    frontend["frontend"] -- "HTTP /v1" --> backend["manta (backend)"]
    backend --> runner["runner"]
    backend --> library["playbook-library"]
    backend --> framework["playbook"]
    backend --> orchestration["Prefect"]
    runner --> framework
    runner --> orchestration
    library --> framework

    runner -. "must not import<br/>runner/tests/test_isolation.py" .-> library
    runner -. "must not import<br/>runner/tests/test_isolation.py" .-> backend
    framework -. "must not import<br/>playbook/.../tests/test_isolation.py" .-> orchestration
    framework -. "must not import<br/>playbook/.../tests/test_isolation.py" .-> backend
    library -. "must not import<br/>playbook_library/tests/test_isolation.py" .-> orchestration
    library -. "must not import<br/>playbook_library/tests/test_isolation.py" .-> backend
```

The solid arrows point from a package to what it imports.
The backend imports all three Python packages and Prefect, and `runner` imports `playbook` and Prefect.
`playbook-library` imports only `playbook` among Manta's packages.
The frontend imports none of them and reaches the backend over HTTP.

Each dotted arrow is a rule, checked by an import scan in the test file written on it:

- `runner` must not import `manta` or `playbook_library`, which [`runner/tests/test_isolation.py`](https://github.com/manta-plan/manta/blob/main/runner/tests/test_isolation.py) checks.
- `playbook` must not import `manta`, Prefect, Docker, Kubernetes, Celery or Airflow, which [`playbook/src/playbook/tests/test_isolation.py`](https://github.com/manta-plan/manta/blob/main/playbook/src/playbook/tests/test_isolation.py) checks.
- `playbook-library` must not import the same set, which [`playbook-library/src/playbook_library/tests/test_isolation.py`](https://github.com/manta-plan/manta/blob/main/playbook-library/src/playbook_library/tests/test_isolation.py) checks.
- Inside `playbook`, the `playbook.blocks` layer must not import `playbook.playbooks`, which the `playbook` test file above also checks.

These rules let `playbook` and `playbook-library` work outside Manta.
A modeller runs a block as a plain method call, and tests it with no Prefect server or Docker daemon.
What schedules that call plugs in from outside through the `BlockRunner` protocol in `playbook.playbooks`, which `runner` implements as `PrefectBlockRunner`.
The `runner` rule keeps it reusable by any playbook library, because depending on one library would tie the runtime to it.
The `playbook.blocks` rule means a playbook library depends on the block layer alone.

The backend's import of `playbook-library` is the one edge that goes against this design.
The backend reads the shipped playbooks and the block catalogue from it directly, and a comment in `backend/pyproject.toml` marks that dependency as a shortcut.

The backend imports `playbook` itself, rather than talking to Prefect alone.
With Prefect alone, the backend could start runs but could neither check a playbook nor describe its blocks.
The web app could then build no settings forms and mark no problems.
The only way round that is a second copy of the checks in TypeScript, kept in step by hand.
`playbook` could also run as an HTTP service of its own.
It needs no process of its own, because it has no heavy dependencies.
That would cost a service, a schema and a deployment, and pays off only if something other than Python needs the playbook engine.

## The running system

A running Manta is the backend process, the web app's Vite server and the services in [`docker/compose-dev-services.yaml`](https://github.com/manta-plan/manta/blob/main/docker/compose-dev-services.yaml).
The diagram shows the long-lived parts and the connections between them.

!!! warning "Work in progress: diagram"

    A diagram is planned here: The services.
    It answers which processes run and how they talk, for Manta developers.
    It replaces the flowchart below.

```mermaid
flowchart LR
    browser["Browser"] -- "HTTP: web app and /v1 API" --> vite["Vite server<br/>(frontend)"]
    vite -- "HTTP: /v1 API" --> backend["Backend<br/>(manta, FastAPI)"]
    backend -- "log in, verify tokens" --> keycloak["Keycloak<br/>(identity provider)"]
    backend -- "users, projects, runs" --> postgres[("Postgres")]
    backend -- "start runs, read states and logs" --> prefect["Prefect server"]
    backend -- "S3 API" --> seaweed[("SeaweedFS<br/>(S3 object store)")]
    keycloak -- "own database" --> postgres
    prefect -- "own database" --> postgres
    pworker["Playbook worker<br/>(process pool manta-playbooks)"] -- "polls, starts run-block" --> prefect
    bworker["Block worker<br/>(docker pool manta-blocks)"] -- "polls" --> prefect
    bworker -- "Docker socket:<br/>starts a container per step" --> blocks["Block containers"]
    blocks -- "state and logs" --> prefect
    blocks -- "read and write model revisions,<br/>write the result record" --> seaweed
    pworker -- "read each step's result record" --> seaweed
```

The browser loads the web app from Vite on port 5173, and Vite passes every `/v1` request to the backend on port 8000.
So the browser never calls the backend directly, and the backend serves the REST API only.
The backend logs a user in through Keycloak and checks each request's token against it.
Postgres holds three databases: the backend's own, Keycloak's and Prefect's.

Two Prefect workers run playbooks, and neither imports a block.
The playbook worker drains the process pool `manta-playbooks` and runs the `run-playbook` flow, which walks the playbook and starts one `run-block` flow run per step.
The block worker drains the docker pool `manta-blocks`, and starts a fresh container for each `run-block` flow run through the host's Docker socket.
That container runs from the image of the environment the block declares, which contains `playbook-library`, the block's dependencies, Prefect and `runner`.

A playbook run holds a process for its whole length, because it waits on every step.
Running it on a long-lived process worker, instead of in a container per run, means an evicted container cannot take the run down.
It also means a playbook run continues while the backend restarts, because the backend is not in the execution path.

Two one-shot services run when the stack starts and then exit.
`block-image-builder-pypsa` builds the block image for the `pypsa` environment.
`playbooks-provision` runs `python -m runner.deploy`, which creates both work pools, registers the two deployments, and points Prefect's result storage at the object store.

## The interfaces between the parts

!!! warning "Work in progress"

    This section is an outline.
    The points below show its planned content, and the text is still to write.

!!! warning "Work in progress: diagram"

    A diagram is planned here: The interfaces between the parts.
    It answers which document or protocol each pair of parts shares, for Manta developers.

- The web app and the backend share the REST API under `/v1`, which the backend describes in its OpenAPI schema.
- The backend and Prefect share the Prefect API: the backend starts a `run-playbook` flow run and reads back its state, its child flow runs, and its logs.
- The backend and the runner share the parameters of a `run-playbook` flow run: the playbook document, the input values, the starting record, and the catalogue.
  The backend also imports the deployment name and the encoding of the catalogue from `runner`.
- `playbook` and `runner` share the `BlockRunner` protocol, which `runner` implements as `PrefectBlockRunner`.
- One step and the next share a record, a store URL, a revision uuid and an optional selection, which the `run-block` flow run publishes as a table artifact in Prefect.
- The backend and `playbook-library` share the shipped playbooks and the catalogue, which the backend reads from the installed package.
- The browser and the datarecord session share Quack, DuckDB's remote query protocol, through `/quack`.
  A Caddy proxy asks the backend's `/v1/datarecord-session/quack-auth` endpoint to check each request before it passes the request on.
- The backend and the datarecord session share the session's internal HTTP API, through which the backend registers the revisions a user queries.
- The backend, the block containers, and the datarecord session reach the object store through its S3 API.
- The backend and Keycloak share OpenID Connect, which the backend uses to log a user in and to check each request's token.
- What each part may assume about another, because the document or protocol between them is the only thing they share.

## A run from click to result

One playbook run passes through the backend, Prefect, both workers and one container per step.

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant API as Backend
    participant DB as Postgres
    participant P as Prefect server
    participant PW as Playbook worker
    participant BW as Block worker
    participant C as Block container
    participant S3 as Object store

    B->>API: POST /v1/runs (project, playbook, settings, starting record)
    API->>API: check the settings against the block catalogue
    API->>P: start a run-playbook flow run (document, input values, record, catalogue)
    API->>DB: insert a run row with the flow run id
    API-->>B: 201 Created, with the run's uuid
    PW->>P: pick up the run-playbook flow run
    PW->>PW: check the playbook again and work out the active steps
    loop each active step, in order
        PW->>P: start a run-block flow run (block, step path, settings, record, image)
        BW->>P: pick up the run-block flow run
        BW->>C: start a fresh container from the environment's image
        C->>S3: read the input revision, write a new revision
        C->>S3: write the output record to result storage
        C->>P: report the flow run as completed
        PW->>S3: read the output record
    end
    PW->>P: report the run-playbook flow run as completed
    B->>API: GET /v1/runs/{uuid}/steps
    API->>DB: read the run row
    API->>P: read the flow run and its child flow runs
    API-->>B: status of each step
```

The numbers in the diagram give the order of the calls.
The backend checks the settings before it starts anything.
It refuses a run that cannot work with HTTP 422 and a list of every issue.
It then asks Prefect for a `run-playbook` flow run without waiting for it, and records the flow run's id in a new `runs` row.

The playbook worker runs `execute_playbook` from `playbook` with a `PrefectBlockRunner`.
`execute_playbook` checks the playbook a second time against the catalogue it was handed, because the worker cannot import a playbook library.
For each active step, `PrefectBlockRunner` starts a `run-block` flow run and waits for it.
It passes the image of the block's environment as a job variable, so the block worker knows which image to start.

Inside the container, `run-block` loads the playbook library, looks the block up by name and runs it on the input record.
The block reads the model from the record's revision and writes its result as a new revision in the same store.
The returned record, a store URL, a revision uuid and an optional selection, goes to Prefect's result storage on the object store.
The playbook worker reads it back as the next step's input.
Each `run-block` flow run is a child of its `run-playbook` flow run.
So the backend finds a run's steps by asking Prefect for the children of one flow run.

## Where data lives

Each kind of data has one home, and Prefect holds pointers to model data but never the data itself.

| Store              | What it contains                                                                                                                                                  |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Postgres           | The backend's `users`, `projects` and `runs` tables, plus Keycloak's and Prefect's own databases. A `runs` row has the project, the playbook name, the Prefect flow run id, and the inputs and settings the run was created with. An example run has a `snapshot` of its state, steps and logs instead of a flow run id. |
| Object store       | The versioned stores of model data (`datarecord` stores), where every block writes a new revision of the model. Prefect's result storage, under `prefect-results/`. The folder `<project uuid>/runs/<run uuid>/output/`, where the backend lists a run's output files. |
| Prefect            | Each flow run's parameters, state, and logs. The parameters of a `run-playbook` flow run are the playbook document, the input values, the starting record, and the catalogue. |

A record is a pointer, never the model itself: a store URL and the uuid of one revision in that store.
A record can also carry a selection, the member of each dimension that a step's `select` names.
The store URL is either a local directory or an `s3://` address.
Model data never passes through Prefect or the workers, because only records cross between processes.

No block writes to a run's output folder, so the models a run produces are found only as revisions in the `datarecord` store.

The `runs` table has the inputs and settings a run was created with, and does not contain the run's status.
The backend reads the status back from the Prefect flow run each time a client asks for a run.
[Orchestration with Prefect](orchestration.md#the-runs-table) gives the reasons.

## Where to read next

The package READMEs go into each package in detail:

- [`playbook/README.md`](https://github.com/manta-plan/manta/blob/main/playbook/README.md) explains how to write a block and a playbook, and how a playbook is checked.
- [`playbook-library/README.md`](https://github.com/manta-plan/manta/blob/main/playbook-library/README.md) lists the shipped blocks and playbooks and their environments.
- [`runner/README.md`](https://github.com/manta-plan/manta/blob/main/runner/README.md) explains the two flows, the work pools and the block images.
- [`docker/README.md`](https://github.com/manta-plan/manta/blob/main/docker/README.md) describes each local service.
- [`CONTRIBUTING.md`](https://github.com/manta-plan/manta/blob/main/CONTRIBUTING.md) sets out the backend's layers and the coding standards.

The other explanation pages go deeper into one part each:

- [The backend](backend.md) explains what is inside the backend, and what it never does.
- [Orchestration with Prefect](orchestration.md) explains the two flows, the work pools and why run state stays in Prefect.
- [Blocks, playbooks and the catalogue](../playbooks/blocks-and-playbooks.md) explains how a playbook names its blocks, and how a process that cannot import them still checks the playbook.
- [Run lifecycle](run-lifecycle.md) explains where a run is checked and what happens when part of it fails.
- [Deployment](../deployment/deployment.md) explains how the stack is set up, and what changes on Kubernetes.
- [Trust boundaries](../deployment/trust-boundaries.md) explains where Manta's trust boundaries are, and what crosses each one.
- [Technology choices](../technology-choices.md) explains why Manta uses each of its main technologies, and which alternative each one replaced.
- [What Manta will become](../roadmap/what-manta-will-become.md) and [Open questions](../roadmap/open-questions.md) cover what is not built yet.

The reference pages list the interfaces:

- [`playbook` API](../../reference/playbook/api.md)
- [`runner` API](../../reference/runner/api.md)
- [REST API](../../reference/backend/rest-api.md)
