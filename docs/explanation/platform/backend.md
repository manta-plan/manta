---
tags:
  - Manta developers
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# The backend

The backend is the FastAPI web service that serves Manta's REST API, and this page explains what is inside it and what it never does.
It is for Manta developers who change the backend, and it assumes you have read [The parts of Manta](../parts.md).

## Inside the backend

The backend is one FastAPI app, which the backend image serves with the `manta` command.
`manta` starts as many worker processes as `APP_WORKERS` sets.
In local development, `uvicorn --reload` serves the backend from one process instead.
The workers keep the counts of the guest sign-in limits and the chat limits in files that they share, so each limit holds across all the workers ([ADR 328](../../contributing/decisions/0328-serve-the-backend-from-several-workers-that-share-their-limits-through-files.md)).
Each route checks its request and hands it to one service.
Each service holds the logic for one kind of thing.

!!! warning "Work in progress: diagram"

    A diagram is planned here: Inside the backend.
    It answers which service of the backend a request reaches, for Manta developers.
    It replaces the flowchart below.

```mermaid
flowchart LR
    routes["Routes<br/>(routes/v1)"] --> auth["AuthService"]
    routes --> projects["ProjectService"]
    routes --> playbooks["PlaybookService"]
    routes --> runs["RunService"]
    runs --> playbooks
    runs --> storage["S3FileStorageService"]
    auth -- "log in,<br/>verify tokens" --> keycloak["Keycloak"]
    auth --> db[("Postgres")]
    projects --> db
    runs --> db
    runs -- "start flow runs,<br/>read states and logs" --> prefect["Prefect server"]
    runs -- "deployment name,<br/>catalogue encoding" --> runner["runner"]
    playbooks -- "build and check<br/>a playbook" --> framework["playbook"]
    playbooks -- "shipped playbooks<br/>and catalogue" --> library["playbook-library"]
    storage -- "S3 API" --> s3[("Object store")]
```

`PlaybookService` serves the playbooks that `playbook-library` ships.
It lists them, returns one with each step's block summary and settings schema from the catalogue, and checks a set of settings against one.
`RunService` checks the settings through `PlaybookService` before it starts a run.
It then starts the `run-playbook` flow run and records it, and later reads the run's state, steps, log, and the output record of each step back.
`AuthService` logs a user in through Keycloak and checks each request's token.

The backend reads the catalogue and the playbooks from `playbook-library` but never runs a block.
It currently stores no playbook of its own, and serves neither the catalogue nor a drawing of a playbook.
We plan to [store playbooks in each project](../roadmap/what-manta-will-become.md#playbooks-that-users-write) and to add [routes that return the catalogue and a drawing of a playbook](../roadmap/what-manta-will-become.md#a-drawing-of-a-playbook).

!!! info "See also"

    [Contributing: Backend](../../contributing/backend.md#coding-standards) sets out the backend's layers: routes, services, entities and the request and result models.

## The layers of the backend

!!! warning "Work in progress"

    This section is an outline.
    The points below show its planned content, and the text is still to write.

- A route, in `routes/v1/`, accepts a request model, calls one service, and shapes the result, with no business logic of its own.
- A service, in `services/`, is a class that holds the business logic for one kind of thing, and FastAPI's dependency injection creates it.
- A service returns a result model from `services/results/`, and the result models are shared by every version of the API.
- The request models, in `routes/v1/requests/`, are versioned with their routes.
- An entity, in `entities/`, is a business entity stored as a row in Postgres, such as a user, a project, or a run.
- Why the backend separates these layers, and what each layer may assume about the others.
- [Contributing: Backend](../../contributing/backend.md#coding-standards) stays the source for the layers, the folder structure, and the naming rules, and this section links it instead of repeating them.

## What the backend never does

!!! warning "Work in progress"

    This section is an outline.
    The points below show its planned content, and the text is still to write.

- The backend never runs modelling code.
  It reads the catalogue and the playbooks from `playbook-library`, and a block runs only in its block container.
- The backend installs no solver and no modelling framework.
  It depends on `playbook`, `playbook-library`, and `runner`, and none of them installs PyPSA or a solver.
- The backend keeps no run state of its own.
  A `runs` row links a run to its Prefect flow run, and the backend reads the run's state from Prefect on every request.
  The one exception is the example run in a new account's Example project, whose row has a `snapshot` of its state, steps, and logs.
- The workers and the block containers never call the backend.
  `runner` has no client for the backend's API, so a run carries on while the backend restarts.
- What each of these rules gives Manta, and what it costs, from the design principles on [Architecture](architecture.md#design-principles).
