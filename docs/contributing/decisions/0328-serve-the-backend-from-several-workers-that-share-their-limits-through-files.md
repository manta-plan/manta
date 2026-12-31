<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 328: Serve the backend from several workers that share their limits through files

| ADR        | 328                                                                                               |
| ---------- | ------------------------------------------------------------------------------------------------- |
| Status     | Implemented in [#666](https://github.com/manta-plan/manta/pull/666), 11 December 2026             |
| Decided in | [#328](https://github.com/manta-plan/manta/issues/328), from the results of its stress tests      |

> [!NOTE]
> This ADR was drafted with AI assistance.

## Context

One Python process served every request of the backend.
Python runs one thread of a process at a time, so that process used one CPU core at most, however many cores the machine had.
In the stress test of [#328](https://github.com/manta-plan/manta/issues/328), 100 guests arrived within one minute on a VM with 48 virtual cores.
They waited a median of 110 seconds for their project list.
Seven of them never got it.

More processes add capacity, but the backend kept four counts in the memory of its one process:

- the guest sign-ins of one client address in the last hour,
- the guest sign-ins in total in the last hour,
- the chat messages of each user in the last 24 hours,
- the chat answers that are being written at the moment.

With several processes, each one counts for itself, so a limit of 20 allows 20 per process.

## Decision

The backend runs as several worker processes on one machine.
The workers keep these counts in files that they lock.
`APP_WORKERS` sets the number of workers.
`backend/.env` sets it to 2, for a VM with 4 virtual cores.
The stress tests ran with 4.

Other options were considered:

- **Keep the counts in Postgres.**
  Every guest sign-in and every chat message then costs a write to the database.
  The counts need tables and a migration.
  The counts may be lost at a restart, so they do not need a database.
- **Add Redis or another store.**
  It is one more service to deploy and watch, for four counts.
- **Use a package such as `diskcache`.**
  It keeps its data in SQLite, which is a database again.
  The code it replaces is about 150 lines.
- **Run several backend containers behind Caddy.**
  The counts have to be shared in the same way.
  Caddy has to balance the requests.

## Design

**Start-up.**
`manta` prepares the database, the bucket, and Prefect once, creates a temporary directory, and starts uvicorn with `APP_WORKERS` workers.
The workers find the directory through the `MANTA_WORKER_STATE_DIRECTORY` environment variable.
`manta` removes it when it exits.
An app that something else serves, such as `uvicorn manta.main:app --reload` or a test, prepares itself and uses a directory of its own.

**Counts over time.**
`SharedHits` is one JSON file with the time of each hit, by key.
A worker takes the file's lock (`flock`), reads the hits, and replaces the file in one step.
The rate limiter of the guest sign-ins and the count of chat messages use it.

**Places.**
`SharedSlots` is one file per place.
The worker that holds the lock of a file holds the place.
Linux frees the lock of a worker that dies, so no place is lost.
The limit on chat answers at once uses it.

**Quack checks.**
The workers also share their answers to the Quack check in this directory, as [ADR 303](0303-read-and-edit-datarecord-stores-through-one-session-container-per-user-and-project.md) describes.

**Threads and database connections.**
The workers share 40 request threads: each worker gets `40 // APP_WORKERS`.
The connection pools of four workers use at most 44 of the 100 connections that Postgres allows.
Each worker can open one more connection outside its pool to check database readiness.

## Consequences

The backend uses as many cores as it has workers.
With four workers on the same VM, the 100 guests waited a median of 15 seconds.
None failed.
Eight workers gave no further gain there.
A limit holds over all workers: of 60 sign-ins sent at once against a limit of 20, the backend accepted 20.

Every worker has to run on one machine, because the files are local.
Backend replicas on several machines, such as on Kubernetes ([#190](https://github.com/manta-plan/manta/issues/190)), need a shared store instead.
This decision is to be revisited then.
The locks use `fcntl`, so the backend runs on Linux and macOS and not on Windows.

The counts are empty after a restart of the backend, as they were with one process.

More workers do not protect the backend from overload.
At 200 guests in one minute, requests waited 30 seconds for a database connection and then failed.
