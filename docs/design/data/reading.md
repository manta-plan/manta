---
tags:
  - Data engineers
---

<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# How the web app reads a data record

This page explains how a query from the browser reaches a project's data records, who checks it on the way, and what the web app can do with the data.
It is for data engineers who know tables and schemas and have not read the platform pages.
It assumes you have read [The parts of Manta](../parts.md).

!!! warning "Work in progress"

    This page is an outline.
    The points below show its planned structure and content.
    The text is still to write.

## The path of a read

- The web app runs DuckDB in the browser (DuckDB-Wasm), which sends each query that reads the data record over Quack, DuckDB's remote query protocol.
- Each query goes to the route `/quack` on the web app's own origin, where the proxy in front of the web app, Caddy, receives it.
- Caddy sends the request's headers, without the query, to the backend, which checks the user's token and that the user owns the project.
  The backend answers with the address of the project's session, or with 409 when no session is active.
- Caddy then passes the query to that session's container, without the user's token, so the data never passes through the backend.
- The session reads the project's stores in the object store, under `s3://<bucket>/<project uuid>/`, and returns the rows to the browser.

!!! warning "Work in progress: diagram"

    A diagram is planned here: A read from the browser.
    It answers how a query reaches a project's data, for data engineers.

## The datarecord session

- A datarecord session is a container that serves read-only SQL on one project's stores to one user.
  The backend starts one for each user and project.
- When the web app registers a revision with the backend, the session exposes it as views in the DuckDB schema `manta."<name>"`, which [`datarecord-session/README.md`](https://github.com/manta-plan/manta/blob/main/datarecord-session/README.md) lists.
- The session accepts only `SELECT` statements on its own catalogue and refuses functions that read files or URLs or reveal its settings.
- The backend gives each session the project's folder as the root of its stores.

## Who starts and stops a session

- The web app opens a session through the backend, which starts the container if none runs.
- The backend stops a session when no query or session request has used it for 10 minutes, the default of `DATARECORD_SESSION_MAX_IDLE_MINUTES`.
  The session's registrations end with it, because only the running session keeps them, as [ADR 373](../../contributing/decisions/0373-keep-registrations-only-in-the-running-session.md) records.
- When the web app sends a query to a stopped session, it gets 409, opens the session again, registers each revision it reads again, and repeats the query.
- The backend also removes every session container that no active session points to.

## What the web app can and cannot do

- The web app reads the views of the revisions it registered and compares two revisions through a registration of the kind `diff`.
- For many charts on the Analyse tab, the web app keeps a small table of values that the session has added up.
  It answers changes of a filter from this table without a query to the session, as [ADR 938](../../contributing/decisions/0938-browser-tables-in-analyse.md) records.
- A draft scenario made on the Build tab stays in the browser until the user saves it to the project.
  Saving creates a reference from the draft's parent and commits the draft's changes to it as a new revision, through the backend and the session.
- The web app cannot yet save a draft that adds an entity.
- The section will link [ADR 303](../../contributing/decisions/0303-read-and-edit-datarecord-stores-through-one-session-container-per-user-and-project.md), which records the decision of one session container for each user and project and the options it rejected.
- For the services that take part in a read, see [Architecture](../platform/architecture.md).
  For the boundaries a query crosses, see [Trust boundaries](../deployment/trust-boundaries.md).
