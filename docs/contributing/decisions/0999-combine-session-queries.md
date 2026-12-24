<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 999: Send the queries a page asks together in one request

| ADR        | 999 |
| ---------- | --- |
| Status     | Proposed, 22 December 2026 |
| Decided in | The issue [#999](https://github.com/manta-plan/manta/issues/999) <!-- and where it was decided, in your own words --> |

<!-- Your own words: why this matters to you. -->

> [!NOTE]
> The rest of this ADR was drafted with AI assistance.
> The author reviews it, writes the intent above, and completes the "Decided in" row in their own words.

## Context

The browser reads a project's data record through its datarecord session.
DuckDB-Wasm in the browser sends each query to the session over Quack, one request at a time, so a page that asks for 20 queries waits for 20 round trips one after another.

On app.manta-plan.org this wait is most of the time that **Build** and **Inspect** take to show, as measured in [#998](https://github.com/manta-plan/manta/issues/998) from a machine about 280 ms away:

- A reload of **Build** spent 11.1 s on the page's queries after the record was ready, and 16.4 s in all.
- After a run result was picked, **Inspect** sent 23 queries in about 10 s.
  Twelve of them were sent together at 8.3 s and finished one after another until 14.0 s.
- A query that reads almost nothing took 300 to 420 ms, about one round trip.

**Analyse** already sends fewer requests.
It reads the carriers, entity counts, locations, and zones of a record in one statement ([#805](https://github.com/manta-plan/manta/pull/805)).
It also combines the element queries that a tab asks in the same turn of the event loop ([#856](https://github.com/manta-plan/manta/pull/856)).
Each query's rows come back as one JSON text, in a row of their own.
This needed DuckDB 2.0.1 in the session ([#796](https://github.com/manta-plan/manta/pull/796)), because DuckDB 2.0.0 failed some combined statements with an internal error that invalidated the session.
**Build** and **Inspect** read through other code, which sends each query alone.

## Decision

Every query that the frontend sends through a `RecordHandle` goes in a request shared with the other queries of the same revision that were asked in the same turn of the event loop.
A request carries at most eight queries.
The combined statement keeps the order of each query's rows.
If a combined request fails, each of its queries is sent again on its own.

We considered these alternatives:

- Several DuckDB-Wasm connections or workers send requests in parallel.
  [#620](https://github.com/manta-plan/manta/issues/620) tried a pool of workers on a local stack and found no gain, possibly because each query already uses every CPU of the session.
  Parallel requests would also add load to a session with one CPU.
- An endpoint in the session answers all the queries of a page.
  It would need a protocol beside Quack and its own path through the backend's check of the session, and the backend would have to know which queries each page asks.
- Fewer and larger queries, such as one per panel, would need each panel's queries to be rewritten, and would tie unrelated figures together.
- Each page combines its own queries, as **Analyse** did.
  The reads of **Build** come from about 20 places, and every new read would have to opt in.
- One column per query, instead of JSON, would keep DuckDB's types, such as dates.
  We have not tried whether Quack carries a list of structs per column, and the queries of the frontend already return text for times.

## Design

```mermaid
sequenceDiagram
    participant P as Panels of a page
    participant H as RecordHandle
    participant W as DuckDB-Wasm
    participant S as Datarecord session
    P->>H: serverQuery, several in one turn
    H->>H: Waits for the end of the turn
    H->>W: One statement for up to eight queries
    W->>S: One request over Quack
    S-->>W: One row per query, its rows as JSON
    W-->>H: Answer
    H-->>P: Each query's own rows
```

The change is in the frontend only, in `frontend/src/features/project/lib/record-server/`.

- `RecordHandle.serverQuery` (`handle.ts`) hands its query to a coalescer for its group: the project, the revision, the diffs registered, and the stop signal.
  Readers often hold handle objects of their own, so the group compares these values, not the objects.
  `QUERIES_PER_REQUEST` sets the limit of eight.
- The coalescer (`coalesce.ts`) collects the queries asked until the event loop's next task, and sends them in requests of at most the limit.
  A query asked alone goes as itself, with the rows that DuckDB-Wasm returns.
  If a combined request fails, each of its queries goes again on its own, so one bad query does not fail the others.
- `combinedSql` (`batch.ts`) wraps each query as a subquery, numbers its rows with `row_number() OVER ()`, and collects them with `list(r ORDER BY n)` into one JSON text.
  The number keeps the order of a query with `ORDER BY`.
  Without it, DuckDB 2.0.1 running on eight threads collected the rows of a sorted subquery of 3 million rows out of order, while one thread kept them in order.
- **Analyse** uses the same path, so its own coalescer of element queries (`runElementSql`) is gone.
  Its read queue still starts at most four element queries at a time.

## Consequences

A page sends about one request for each wave of queries it asks, instead of one for each query.
The queries in one request appear together, when the slowest of them is done, so a figure that used to show early can wait for a heavier one beside it.
The limit of eight bounds that wait.
We plan to set it again from measurements on the deployed app.

A query that goes in a combined request returns its rows as JSON, while a query that goes alone returns the values of DuckDB-Wasm.
A query must therefore return values that read the same either way: numbers, text, lists, and structs.
A time is returned as text, for example with `strftime`, and not as a timestamp.
An infinite number or a NaN makes the JSON unreadable, and the queries of that request then go again one by one, which costs their round trips.

The rows of a combined request now keep their order in **Analyse** too, which was not guaranteed if the session's DuckDB runs on several threads.

Batching does not reduce the time that the session spends on the queries.
On a page whose queries are heavy, such as the **Dispatch decisions** tab of **Analyse**, that time stays the larger part.
