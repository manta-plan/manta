<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Backend

This page shows how to run the backend on your own machine and call its REST API, without the frontend.
You need [uv](https://docs.astral.sh/uv/getting-started/installation/), Docker, and a [clone of the repository](full-stack.md#1-clone-the-repository).

## Start the services

When the backend starts, it applies database migrations, creates the storage bucket, and checks that Prefect is reachable.
So it needs every service from Docker running first.
Start them as [step 1 of Development setup](full-stack.md#1-start-the-services) shows and leave them running.
Then open a second terminal in the `backend` folder for the steps below.

--8<-- "backend/README.md:docs-setup"

## Check the API

The first start takes a few minutes, because the backend downloads the [example data](../contributing/backend.md#example-data) before it serves the API.
Ask the backend for its health status:

```bash
curl http://127.0.0.1:8000/v1/health
```

```json
{"status":"ok"}
```

This response means that the backend could connect to PostgreSQL and run a query.
If the check fails or takes three seconds or more, the backend returns HTTP 503.
Docker and the deployment checks call this endpoint without signing in.
The error response omits connection details.

FastAPI's interactive API docs are at `http://127.0.0.1:8000/docs`.
The [REST API reference](../reference/backend/rest-api.md) lists every route.

## Next steps

- To run the web app with live reloading, read [Frontend](frontend.md), which runs the backend in Docker.
- To change the database schema, run the tests, or lint your code, read [Contributing: Backend](../contributing/backend.md).
- To stop the services, follow [Stopping](full-stack.md#stopping) on the Full stack page.
