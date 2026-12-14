<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 373: Keep registrations only in the running session, and register them again after a restart

| ADR        | 373                                                                                                                                                                                                                                         |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status     | Implemented. Accepted on 11 December 2026. Supersedes the replay of registrations in [ADR 303](0303-read-and-edit-datarecord-stores-through-one-session-container-per-user-and-project.md).                                                                |
| Decided in | The issue [#373](https://github.com/manta-plan/manta/issues/373) and the discussion PR [#674](https://github.com/manta-plan/manta/pull/674).                                                                                                   |

As discussed in #373, removing the registration replay makes tracking easier in frontend and backend. Additionally, the ADR proposes to unify replies to endpoints that need the session with a single 409 code, when the session is suspended and only resume it on explicit request.

POST /.../datarecord-session and PUT /.../datarecord-registration start streaming progress indicators.

> [!NOTE]
> The rest of this ADR was drafted with AI assistance.
> The author reviews it, and writes the intent above and completes the "Decided in" row in their own words.

## Context

A registration exposes one revision of a store, or the difference between two revisions, as views in the DuckDB schema `manta.<name>` of a datarecord session ([ADR 303](0303-read-and-edit-datarecord-stores-through-one-session-container-per-user-and-project.md)).
The backend keeps a row for each registration in `datarecord_session_registrations`, and replays every row when it starts the session again.
A restart is then invisible to the frontend: a query that fails on the lost session is repeated once, and works.

Since [#472](https://github.com/manta-plan/manta/pull/472), the frontend registers a view for every revision it shows, and a diff for every scenario when a project loads.
The name of a registration derives from its revision, so a scenario that moves to a new revision gets a new registration, and the old one stays.
Nothing deletes a registration, so the rows pile up, and every start of a session replays all of them.
With many scenarios, or a project that lives long, each start gets slower.

Only the frontend knows which registrations a screen still reads, so the backend cannot decide that a registration is stale.
The first plan in #373 had the frontend delete the registration of a revision the user left.
That plan breaks when two tabs share one session, because one tab can delete a registration that the other still shows.

Since [#540](https://github.com/manta-plan/manta/pull/540), every read of a record goes through a `RecordHandle`, which names the revision it reads and the prefixes of its scenarios' diff registrations.
The registrations that a read needs are therefore known in one place in the frontend.
`registrations.ts` already registers again each registration that a replay skipped, on its next use.

The Quack token of a session is made once, with its row in `datarecord_sessions`, and `_start` reuses it for every start.
A query on an attach that was made before a restart fails with `Invalid connection id`, so that tab opens the session again and sees the new generation.
The refresh of the Quack secret is different: it detaches and attaches again with the old token, and that succeeds on a session that started in between.
The tab then keeps its registrations, and the replay no longer hides that the new session has none.

## Decision

A registration lives only in the running session.
The backend stores no registration and replays none when it starts a session.
The frontend registers what a read needs, on demand, and after a restart it registers each one again before it repeats the read.
Only `POST .../datarecord-session` starts a session.
Every other route that needs the session answers 409 when none runs, and the frontend then opens the session and repeats the call once.
Every start creates a new Quack token, so a browser that attaches again with the token of the session before is refused, and opens the session again.

The backend streams the steps of a session start and of each registration to the frontend, as [Progress indicators](#progress-indicators) describes.

Other options were considered:

- The frontend deletes the registrations of a revision the user left, and the backend keeps the replay.
  This was the plan of 1 December in #373.
  Two tabs on one session can delete each other's registrations, and the replay still grows with every revision a long-lived tab shows.
- The backend expires registrations after an idle time, or keeps at most a fixed number.
  The backend cannot tell a stale registration from one that a screen still reads, so a read can fail at any time.
- The frontend deletes what it left, as a later optimisation on top of this decision.
  This stays possible, and is not part of this decision.
- The frontend opens the session at every refresh of the Quack secret, and compares the generation.
  This costs a `POST` and the lock on the row of the session for every tab at every refresh, and it leaves the token as the one thing that survives a restart.
- Every route that needs the session starts it, as today, and only the Quack check answers 409.
  A `PUT` or a commit can then restart the session without the frontend seeing the new generation, so the frontend keeps registrations that the session no longer has.

## Design

```text
Frontend                                   Backend                         Session
RecordHandle.serverQuery
  ensure its registrations ------------->  PUT .../registrations/{name} -> PUT /registrations/{name}, in memory
  query over /quack ------------------------------------------------------> views in manta.<name>
  on 409 no_session from any route, or a lost session over Quack:
    POST .../datarecord-session -------->  start an empty session ------> (no replay)
    generation changed? forget all
    ensure its registrations again ----->  PUT ... ----------------------> PUT ...
    repeat the call once
```

### Backend

- A new migration drops the table `datarecord_session_registrations`.
  The migrations `2bd0ff4e4231` and `c41f7e0a9d52` stay in the chain, because deployed databases have applied them, and `2bd0ff4e4231` also creates `datarecord_sessions`.
- The entity `DatarecordSessionRegistration`, `_replay`, `_find_registration`, and `_get_registration` go.
- The three registration routes pass their call through to the session.
  `PUT` sends the body to the session, `GET` and `DELETE` call the session's route of the same name, and each answer comes from the session's description of the registration.
  That description already lists the kind, store, revision or revisions, packs, prefix, manifest, and views.
- `POST .../datarecord-session` loses `skipped_registrations` and its 207.
  It keeps `generation`, which the backend increases with every start.
- Only `POST .../datarecord-session` starts a session.
  `_ensure` became `_open_lines`, which yields the lines of the start, and only `POST` calls it.
  It starts a stopped session, and restarts one that fails its health check.
- The three registration routes and the commit of a revision call `running`, which calls a new `_check`.
  `_check` takes a shared lock on the session's row (`FOR SHARE`), which waits until a start in progress ends.
  It runs no health check, which would hold the lock for as long as a hung container takes to answer: the call that follows a session that is gone fails to connect and answers the same 409.
  A session that is stopped answers 409 with the `code` `no_session`, and its row stays as it is.
  A commit, which a failed connection would leave with a claim and a 502, asks the session's health check once `running` has released the lock, before it claims the revision, and a session that does not answer gives the same 409.
  Otherwise `running` marks the session as used, and returns it with the lock released, so the caller calls the session with no lock held.
  The Quack check reads the active row with no lock, and answers the same 409.
  Today the registration routes hold the lock through their call, to keep the table in step with the session, and `PUT`, `GET`, and the commit start a stopped session themselves.
  The backend holds the lock through a call only where the status of a session changes: when it opens, suspends, or sweeps a session.
- The `code` sets this 409 apart from the 409 of a commit whose reference has moved.
  The commit checks the session before it claims the new revision, so a 409 leaves nothing in the store, and the frontend can send the same commit again.
- A registration route whose call then fails to reach the session also answers 409 `no_session`, because the frontend can repeat a registration.
  A call that reaches the session but gets no answer in time keeps its 504, because the session may only be busy.
  A commit whose call fails that way keeps its answer of 502 or 504, because the session may have committed the revision already.
- The Quack check answers 409 today too, with a plain-text `detail`, and gains the same `code`.
  The browser's DuckDB reports only the status of that answer, so the Quack path in the frontend keeps recovering from the status alone.
- `_start` creates a new `quack_token` for the row of the session before it starts the container, and `POST .../datarecord-session` hands it out.
  An attach with the token of a former start fails at once with `Authentication failed`.
- Suspending a session keeps its answer of 204 (success with no body) when no session runs.
- [Datarecord session errors](../../reference/backend/datarecord-session-errors.md) drops the rows about the replay and the rows where the backend and the session disagree.

### Frontend

- The REST client in `api.ts` handles a 409 with the `code` `no_session` from any session route: it opens the session, and repeats the call once.
  The Quack path in `client.ts` already recovers this way.
  Every start then passes through `POST .../datarecord-session`, so the frontend sees each new generation.
- The refresh of the Quack secret in `client.ts` attaches with the current token.
  When the session restarted, that attach fails, and `startAttach` falls back to `openAndAttach`, which opens the session and so sees the generation.
- A query that fails with a catalog error that names a missing registration is retried too, as a further defence.
  The retry reopens the session, forgets the registrations if the generation changed, and registers again before it repeats the query.
  Unlike a lost session, this error leaves the connection status as it is.
- `registrations.ts` remembers the generation of each project's session.
  When an answer of `POST .../datarecord-session` has another generation, it forgets every registration of that project, whatever the number.
  Today it forgets only the names in `skipped_registrations`.
- `RecordHandle` registers its revision, and each diff its SQL names, before it runs a query.
  The cache in `registrations.ts` makes this one `PUT` per registration and page load.
  A diff is registered when a read first names its prefix, so loading a project registers only the revision it opens first: the default scenario, or the last result of the base scenario when the address names a dashboard.
  For a diff, the handle needs the two revisions of the diff, not only its prefix.
- The retry of a query after a lost session registers again before it repeats the query.
  The retry in `client.ts` knows only the project and the SQL, so the handle gives `query` a step to run before each attempt.
  Without this step, the first query after a restart fails with a catalog error.
- The `open` flag of a revision in `RecordInfo` is only a hint, and no read depends on it.

### Timing

A registration of a revision builds `attribute_summary`, a table that the session fills by reading every stored row of every attribute of the revision.
Nobody has timed this on `BEL-full-res` yet.
If it is slow, the first read of each revision after a restart is slow too, and the frontend registers the shown revision before the others.
The wait of 60 seconds for the session applies between two lines of the stream.
A build fails with an `error` line only if one step, one attribute statement, or one pack is silent for that long.

## Progress indicators

Both calls answer 200 with a body of one JSON object per line (NDJSON).
Every line has a `type`, which sets the shape of the rest of the line.

| `type` | Other fields | When |
| --- | --- | --- |
| `step` | `step`, the name of the step, and for a step that counts, `done` and `total` | as each step starts |
| `result` | `result`, the body that the call answers without this section | last line, on success |
| `error` | `step`, the step it stopped in, and `detail`, as in the backend's other errors | last line, on failure |

Every stream ends with exactly one `result` or one `error` line.
The 200 goes out before the call ends, so a failure after the first line reports itself only in the `error` line.
A failure before the first line still answers its status code, such as 404, 409, or 422.
The backend and Caddy pass each line on as it arrives, with no buffering of the response.
The backend's wait of 60 seconds for the session then applies between two chunks of the response, not to the whole call.
A session start makes its own lines, so that wait does not bound it.
A stream that ends without a `result` or `error` line is a lost session for the frontend, which opens the session again.
A small indicator in the footer of the frontend shows the oldest call in flight, and how many others run beside it.

### Progress of a session start

The backend streams the steps of `POST .../datarecord-session` as it takes them.

```text
{"type": "step", "step": "start"}
{"type": "step", "step": "health"}
{"type": "result", "result": {"status": "active", "generation": 3, "quack": {...}}}
```

- `start` is the start of the container, and `health` is the wait of up to 30 seconds for its health check.
- When a session runs already, the answer is its `result` line alone.
- A start that fails after the first line answers 200 and ends in an `error` line, in place of the 503 it answers without this section.
- `_start` stops the container when it fails or is cancelled.
  A client that disconnects during the start can still leave a container that no row names, if the stream is not closed, until the sweep of orphans removes it.
- The backend holds the lock on the session's row for the whole start, as it does today, in a database session of its own, so a second `POST` waits for the lock and then answers the `result` line alone.
  A `PUT` of a registration holds no lock on the row while it passes the lines on.
- The indicator shows "Starting the session", then "Waiting for the session".

### Progress of a registration

The session streams the steps of a `PUT` as each step of the build starts.

```text
{"type": "step", "step": "views"}
{"type": "step", "step": "static"}
{"type": "step", "step": "summary", "done": 12, "total": 40}
{"type": "step", "step": "packs"}
{"type": "result", "result": {"name": "...", "prefix": "...", "manifest": {...}, "views": {...}}}
```

- The `result` is the description of the registration, which `GET` also answers.
  A request that the session refuses, or a revision that the store does not have, answers 404 or 422 before any line.
- A diff streams a `diff` step in place of `views`.
- A step that counts sends a line when it starts, and again after each unit.
  The `packs` step comes only when the request has packs.
- A line that the backend cannot read answers 502, or ends the stream in an `error` line after the first line.
- `create_summary` fills `attribute_summary` with one statement per attribute, in place of one statement for all attributes, so the session can count `done` out of `total`.
- A `PUT` that repeats the request of the build in progress for its name joins that build, and streams its lines from the current step on.
  A `PUT` of the same name with another request waits for that build, and then builds its own.
  A `PUT` of a name that is ready answers its `result` line at once.
- `registrations.ts` reads the lines of each `PUT` in flight and publishes its step.
  The indicator shows it, such as "Preparing a revision: summary 12 of 40".
  The footer draws its own bar for a counting step, and the bar of [#659](https://github.com/manta-plan/manta/pull/659) is not changed.
  `putRegistration` takes a `label` for the name of the scenario or result, and no caller passes one yet.

### Other options

- Both calls answer 202 (accepted, not yet done), and the frontend polls for the state and step.
  The session then keeps a state for every registration, and the frontend sends a request per poll for as long as a call runs.
- Both calls wait until they are done, and the frontend shows a wait with no progress.
  The user cannot tell a long build from a stuck one, and a build longer than 60 seconds fails with 504.
- The frontend names the steps of a start itself, with no stream from the backend.
  This works for the two short steps of a start, but not for a registration, whose steps only the session knows.
- Server-sent events (SSE) in place of NDJSON, with the `type` as the event name.
  The browser's built-in SSE client sends only `GET`, so the frontend would parse the events of `POST` and `PUT` by hand, which is more work than splitting lines.

## Consequences

The backend loses a table, a replay, the 207 of opening a session, and the lock in its registration routes.
One route starts sessions, so the frontend learns of every restart in one place.
A start of a session costs the same however long the project has lived.
Two tabs on one session can no longer remove each other's registrations.

A call that finds no session costs one more round trip: the 409, the start, and the repeated call.
After a restart, a tab that refreshes its Quack secret fails once with the old token, and opens the session again.

The first read of each revision after a restart pays for its registration, where the replay paid for all of them at the start.
The base registration that the home page prepares in [#659](https://github.com/manta-plan/manta/pull/659) lasts only while the session runs, which is 10 minutes after its last use.
The frontend is now the only side that registers, so a read that skips `RecordHandle` and its registration step fails after a restart.

The decision changes the backend's session service, its registration routes, the Quack check, the result model `DatarecordSessionRegistrationResult`, and the schema in Postgres.
It changes `registrations.ts`, `handle.ts`, `api.ts`, and the retry in `client.ts` in the frontend.
The datarecord session itself does not change.
The progress indicators change the session's registration route and `create_summary`, the backend's routes to open a session and to put a registration, the Caddy route to the backend, and add the indicator in the frontend.

This ADR does not settle all of [#373](https://github.com/manta-plan/manta/issues/373).
Two parts stay open there: the clean-up of sessions on logout and on the deletion of a user or a project ([#139](https://github.com/manta-plan/manta/issues/139), [#335](https://github.com/manta-plan/manta/issues/335)), and the documentation of the frontend's part in the lifecycle of a session.

Revisit the deletion of registrations by the frontend if a running session holds so many that its memory or its catalog becomes a problem.
