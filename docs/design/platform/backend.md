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
Local development uses the same command, `uv run manta`.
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
    auth -- "Log in,<br/>verify tokens" --> keycloak["Keycloak"]
    auth --> db[("Postgres")]
    projects --> db
    projects --> runs
    projects --> storage
    runs --> db
    runs -- "Start flow runs,<br/>read states and logs" --> prefect["Prefect server"]
    runs -- "Deployment name,<br/>catalogue encoding" --> runner["runner"]
    playbooks -- "Build and check<br/>a playbook" --> framework["playbook"]
    playbooks -- "Shipped playbooks<br/>and catalogue" --> library["playbook-library"]
    storage -- "S3 API" --> s3[("Object store")]
    routes --> stores["DatarecordStoreService"]
    routes --> references["DatarecordReferenceService"]
    routes --> commits["DatarecordCommitService"]
    routes --> sessions["DatarecordSessionService"]
    routes --> quack["QuackAuthService"]
    routes --> dashboards["DashboardService<br/>and SavedElementService"]
    routes --> chat["ChatService"]
    routes --> feedback["FeedbackService"]
    stores -- "Read stores" --> s3
    references -- "Store references" --> s3
    commits -- "Claim a revision,<br/>move a reference" --> s3
    commits -- "Write the revision" --> sessions
    quack --> sessions
    sessions --> db
    sessions -- "Docker socket,<br/>internal API" --> containers["Datarecord session<br/>containers"]
    dashboards --> db
    chat --> runs
    chat -- "Messages" --> llm["Language model API"]
    chat -- "Search the docs" --> vectordb[("Vector Postgres")]
    feedback -- "Feedback" --> script["Feedback web app<br/>(Google Apps Script)"]
```

`AuthService` logs a user in through Keycloak.
The token of each later request is checked by `authenticated_user`, a function in the same file, `services/auth_service.py`.
`ProjectService` creates, lists, updates, and deletes a user's projects.
To delete a project, it also deletes the project's flow runs through `RunService` and its files through `S3FileStorageService`.

`PlaybookService` serves the playbooks of every playbook library listed in the `MANTA_BLOCK_SOURCES` environment variable (e.g. `playbook_library`).
It lists them, returns one with each step's block summary and settings schema from the catalogue, and checks a set of input values and settings against one.
Before it starts a run, `RunService` checks the input values and settings through `PlaybookService` and checks that the starting revision exists in the project's storage.
It then starts the `run-playbook` flow run in Prefect and records it in the `runs` table.
Later, it reads the run's state, its steps, its log, and the output revision reference of each step back from Prefect.

`DatarecordStoreService` lists a project's data records (`datarecord` stores) and the revisions of one store, which it reads from the object store through `datarecord`.
`DatarecordReferenceService` creates, edits, and deletes the named references of a store, such as the reference of a scenario.
`DatarecordCommitService` saves a user's changes as a new revision: the backend claims the revision, the user's datarecord session writes it, and the backend moves the scenario's reference to it.

`DatarecordSessionService` starts and stops the datarecord sessions, one container per user and project, and keeps each in the `datarecord_sessions` table.
It tells the session which revisions a user queries, through the session's internal API.
Every worker process of the backend sweeps the sessions once a minute and stops each one that has not been used for longer than `DATARECORD_SESSION_MAX_IDLE_MINUTES`.
`QuackAuthService` answers Caddy's check of each `/quack` request with the address of the user's session.

`DashboardService` and `SavedElementService` keep a project's dashboards and saved elements in Postgres.
`ChatService` sends the messages of the chat to a language model API.
When the language model asks for them, it reads the user's runs through `RunService` and searches an index of the docs in a second Postgres server, `vector-postgres`.
`FeedbackService` forwards the feedback that a user sends to a Google Apps Script web app, which appends it to a Google Sheet.

The backend currently stores no playbook of its own and serves neither the catalogue nor a drawing of a playbook.
We plan to [store playbooks in each project](../../roadmap/what-manta-will-become.md#playbooks-that-users-write) and to add [routes that return the catalogue and a drawing of a playbook](../../roadmap/what-manta-will-become.md#a-drawing-of-a-playbook).

## The layers of the backend

The backend has three layers: routes, services, and entities.
A request passes through them in that order.

A route, in `routes/v1/`, accepts a request model, calls one service, and shapes what the service returns into the response.
It holds no business logic of its own.
The request models, in `routes/v1/requests/`, sit beside their routes, because a request belongs to one version of the API.

A service, in `services/`, is a class that holds the business logic for one kind of thing, such as runs or data record stores.
FastAPI's dependency injection creates it for each request, together with the services and the database session it depends on.
A service returns a result model from `services/results/` to its route, but never an entity.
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

Four things stay outside the backend: modelling code, solvers, run state, and calls from a run.
The first three follow from the [design principles on Architecture](architecture.md#design-principles).

The backend never runs modelling code.
It reads the catalogue and the playbooks of each playbook library listed in `MANTA_BLOCK_SOURCES` as files, without importing the library, but a block runs only in its block container.
A block that crashes, or uses all the memory it can get, then takes down its container and leaves the backend serving every other user.
The cost is that the backend cannot answer a question that needs a block, such as a rule that only a block's own configuration states.
[Where a playbook is checked](run-lifecycle.md#where-a-playbook-is-checked) shows what each place can catch.

The backend installs no solver and no modelling framework.
It depends on three of Manta's packages: `playbook`, `playbook-library`, and `runner`.
None of them installs PyPSA or a solver, because a block's dependencies are in the image of its environment.
The backend image stays small.
An update to PyPSA or a solver needs no new backend image.

The backend keeps no run state of its own.
A `runs` row links a run to its Prefect flow run.
The backend reads the run's state from Prefect on every request, so the two never disagree.
The cost is that every request about a run waits for Prefect and that the backend cannot list runs by state without asking Prefect.
The one exception is the example run in a new account's example project, whose row has a `snapshot` of its state, steps, and logs, because that run never ran in the deployment's Prefect.

The Prefect workers and the block containers never call the backend.
Because `runner` has no client for the backend's API, a run carries on while the backend restarts.
For the same reason, a block container needs no credentials for that API.
The backend learns how a run is going only by asking Prefect.
