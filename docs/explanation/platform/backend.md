---
tags:
  - Manta developers
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# The backend

The backend is the FastAPI web service that serves Manta's REST API.
This page explains what is inside it and what it never does.
It is for Manta developers who change the backend.
It assumes you have read [The parts of Manta](../parts.md).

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
It then starts the `run-playbook` flow run and records it.
Later, it reads the run's state, steps, log, and the output record of each step back.
`AuthService` logs a user in through Keycloak and checks each request's token.

The backend reads the catalogue and the playbooks from `playbook-library` but never runs a block.
It currently stores no playbook of its own and serves neither the catalogue nor a drawing of a playbook.
We plan to [store playbooks in each project](../../roadmap/what-manta-will-become.md#playbooks-that-users-write) and to add [routes that return the catalogue and a drawing of a playbook](../../roadmap/what-manta-will-become.md#a-drawing-of-a-playbook).

!!! info "See also"

    [Contributing: Backend](../../contributing/backend.md#coding-standards) sets out the backend's layers: routes, services, entities, and the request and result models.

## The layers of the backend

The backend has three layers: routes, services, and entities.
A request passes through them in that order.

A route, in `routes/v1/`, accepts a request model, calls one service, and shapes what the service returns into the response.
It holds no business logic of its own.
The request models, in `routes/v1/requests/`, sit beside their routes, because a request belongs to one version of the API.

A service, in `services/`, is a class that holds the business logic for one kind of thing, such as runs or data record stores.
FastAPI's dependency injection creates it for each request, together with the services and the database session it depends on.
A service returns a result model from `services/results/`, but never an entity.
The result models are shared by every version of the API.

An entity, in `entities/`, is a business entity stored as a row in Postgres, such as a user, a project, or a run.
The folder is called `entities/` and not `models/`, because a model in Manta is an energy model.

The layers separate what changes for different reasons.
A second version of the API would add routes and request models but reuse the services and their results unchanged.
A service can be tested without HTTP, which is why most of `backend/tests/unit/` tests services.
A change to a table changes an entity and the services that use it, but a route sees only the result model, so no response changes with it.

Each layer may assume what the layer below it guarantees.
A route assumes that its service has checked everything that needs the database, such as that the user owns the project the request names.
The services check ownership themselves, through `UserService`, so every route that names a project gets the same check.
A service assumes that the request model has already checked the shape of the request, because FastAPI refuses a request that does not match its model before the route runs.

[Contributing: Backend](../../contributing/backend.md#coding-standards) sets out the folder structure and the naming rules.

## What the backend never does

The backend serves the REST API.
Four things stay outside it: modelling code, solvers, run state, and calls from a run.
Each follows from a [design principle on Architecture](architecture.md#design-principles).

The backend never runs modelling code.
It reads the catalogue and the playbooks from `playbook-library`, but a block runs only in its block container.
A block that crashes, or uses all the memory it can get, then takes down its container and leaves the backend serving every other user.
The cost is that the backend cannot answer a question that needs a block, such as a rule that only a block's own configuration states.
[Where a playbook is checked](run-lifecycle.md#where-a-playbook-is-checked) shows what each place can catch.

The backend installs no solver and no modelling framework.
It depends on `playbook`, `playbook-library`, and `runner`.
None of them installs PyPSA or a solver, because a block's dependencies are in the image of its environment.
The backend image stays small.
An update to PyPSA or a solver needs no new backend.

The backend keeps no run state of its own.
A `runs` row links a run to its Prefect flow run.
The backend reads the run's state from Prefect on every request, so the two never disagree.
The cost is that every request about a run waits for Prefect and that the backend cannot list runs by state without asking Prefect.
The one exception is the example run in a new account's Example project, whose row has a `snapshot` of its state, steps, and logs, because that run never ran in the deployment's Prefect.

The workers and the block containers never call the backend.
Because `runner` has no client for the backend's API, a run carries on while the backend restarts.
For the same reason, a block container needs no credentials for that API.
The backend learns how a run is going only by asking Prefect.
