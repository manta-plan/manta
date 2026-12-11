<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# ADR 303: Read and edit datarecord stores through one session container per user and project

| ADR        | 303                                                                                                                                                                                                                               |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status     | Proposed, 3 December 2026. The read path is implemented in [#415](https://github.com/manta-plan/manta/pull/415), [#417](https://github.com/manta-plan/manta/pull/417), [#418](https://github.com/manta-plan/manta/pull/418), [#423](https://github.com/manta-plan/manta/pull/423), [#424](https://github.com/manta-plan/manta/pull/424), and [#472](https://github.com/manta-plan/manta/pull/472). The write path implementation is being proposed. Its replay of registrations is superseded by [ADR 373](0373-keep-registrations-only-in-the-running-session.md). |
| Decided in | The design plan of [#303](https://github.com/manta-plan/manta/pull/303) and its review.                                                                |
| Plan       | [The datarecord-session plan](https://github.com/manta-plan/manta/blob/67d10dec1a65cb6ce2397efc74d077a40ead3c13/docs/explanation/datarecord-session/index.md) in #303, at its last commit                                         |

Documents the already implemented read-path and proposes the implementation of the first phase of writing.

> [!NOTE]
> The rest of this ADR was drafted with AI assistance.
> The author reviews it, and writes the intent above and completes the "Decided in" row in their own words.

## Context

The frontend reads and edits the data of a project, which lives in datarecord stores in S3.
Each committed state of a store is a revision: one layer of files on top of its parent revision.
Until [#472](https://github.com/manta-plan/manta/pull/472), the frontend read this data from a temporary Quack server (DuckDB's client-server protocol), `docker/quack-server`.
That server had one token shared by all users, kept no user apart from another, and could not write.
[#250](https://github.com/manta-plan/manta/issues/250) asked how the backend should serve Quack, and [#267](https://github.com/manta-plan/manta/issues/267) asked for routes that save the edits of a scenario.

Constraints:

- Users send their own SQL, so a query must not reach another user's or another project's data.
- A query result can be large, and the backend should not carry the data bytes.
- Two commits on one scenario can race, and only one of them may move the scenario's name.
- For the MVP, the context of scenarios and revisions stays in datarecord's metadata and the store's `store.json`, with no new tables in Postgres ([#283](https://github.com/manta-plan/manta/issues/283)).

## Decision

Each user reads and edits a project's datarecord stores through a datarecord session: a container per user and project, started by the backend.
The session serves read-only SQL over Quack to the browser, and commits the edits that the backend hands it as new revisions.

- The backend starts, records, and stops sessions, and checks every Quack request before Caddy proxies it to the session.
  The data bytes never pass the backend.
- The backend owns every write.
  It keeps the named pointers to revisions in `store.json`, claims each new revision, and moves a pointer only when the session's commit matches the claim.
- The session builds each new layer with a working record, from an ordered list of operations that the frontend sends.
- Manta requires SeaweedFS 4.56 or later, for create-only writes and for writes conditional on an ETag.

Other options were considered:

- A Quack server inside the backend process ([#250](https://github.com/manta-plan/manta/issues/250)).
  Every data byte would then pass the backend, and user SQL would run in the process that holds the credentials of all projects.
- The frontend sends the data of a new layer ([#267](https://github.com/manta-plan/manta/issues/267)).
  The frontend would have to restate each series it changes, which only a working record does, so it sends operations instead.
- A Postgres advisory lock around the read, check, and write of `store.json`.
  SeaweedFS 4.56 rejects a stale `If-Match` write under a race, so the lock would add a second mechanism for the same guarantee.
  The lock also binds only the backend, while `If-Match` refuses any writer that read an old version.
- References and revision metadata in Postgres now.
  #283 decided against new tables for the MVP.
  Moving them later is open.
  Kristijan raised the risk of [two sources of truth](https://github.com/manta-plan/manta/pull/303#discussion_r4666074865), and proposed [one `store.json` per revision](https://github.com/manta-plan/manta/pull/303#discussion_r4629695832) instead of one per store, with the [metadata on the revision itself](https://github.com/manta-plan/manta/pull/303#discussion_r4642065422).
- A loop that released the session row lock during registration calls, and read the session again until its state settled.
  Registration calls are short, so holding the lock through them costs little, and the loop was dropped for simplicity.

## Design

The design below shows the read path as built and the write path as planned.

```text
Browser          Frontend Caddy             Backend                                Session (one per user and project)

DuckDB-WASM ---> /quack, forward_auth ----> quack-auth: token and project
                                      <---- 204 + X-Session-Upstream, or 409
                 proxies the body unchanged -------------------------------------> Quack server, read-only SQL

app -----------> /v1/* -------------------> session, store, and reference routes
                                            Postgres: datarecord_sessions,
                                              datarecord_session_registrations
                                            launcher (Docker): start, stop, list
                                            claim, then POST /commits -----------> working record, commit into the claim
                                            move the reference in store.json
                                                  |                                    |
                                                  v                                    v
                                 S3 <bucket>/<project_uuid>/<store>/: store.json, claims, and layers
```

### Scope

The pull requests of this ADR implement the plan of #303 only up to the commit of a changeset: the read path, the references in `store.json`, and one commit of a list of `set` operations as a new revision.

The session opens a working record only for the span of one commit, and discards it after the commit.
These parts of the plan are out of scope, and need their own pull requests:

- Registrations of the kind `edit`, which keep a working record open in the session while the user edits, with the routes `.../datarecord-session/changes` and `.../datarecord-session/heartbeat`.
- Registrations of the kind `diff`, and the change summary of the session's `POST /summaries`.
- The operations `add` and `remove`, and table payloads in a multipart body.
- Scoped STS tokens (short-lived S3 keys): a read token for the project's folder, a write token per layer, and the session's `PUT /credentials` to renew them.
- The session's `POST /suspend`, the idle stage with a cap on sessions, and presence.

### Read path

The frontend opens a session with `POST /v1/projects/{id}/datarecord-session`.
The backend checks that the user owns the project and locks the session's row in `datarecord_sessions`.
If no container runs, the backend starts one through its launcher, an interface with the calls start, stop, and list, which Docker implements today.
It then replays the rows of `datarecord_session_registrations`, so a restarted session serves the same registrations as before.
A registration exposes one revision, or the difference between two, as views in the DuckDB schema `manta.<name>`.
The session holds nothing that S3 and the two tables cannot rebuild, so the backend can stop it at any time.

DuckDB-WASM posts each query to `/quack` on the app's own origin.
Caddy's `forward_auth` sends the request headers, without the body, to the backend's `quack-auth` check.
The backend checks the user's Keycloak token and the project, and answers with the container's address, or with 409 when no session is active.
It reuses an answer for the same token and project for up to 10 seconds, and never after the session's container is stopped, so a burst of queries costs one check.
The check never starts a session.
Caddy then proxies the body unchanged to the container, where the session checks its Quack token and lets only `SELECT` pass.

The backend stops a session after 10 minutes without a Quack request or a request to its routes.
It also removes containers that no active row claims.
The next query gets 409, and the frontend opens the session again.

Each session holds the global S3 key for now.
The launcher takes it from one backend function, `project_read_credential`, which takes the project.
A token that reads only the project's folder can replace it there, without a change to the session.
[#465](https://github.com/manta-plan/manta/issues/465) proposes a read-only key as the first step.

### References in `store.json`

A reference is a named, movable pointer to a revision, like a branch in git.
A scenario that a user sees is a reference, with its label and description.
The file `store.json` at the root of each store contains the store's label and its references.
The field `base` of a reference names the reference it was made from, and the frontend compares a scenario against it.

Only the backend writes `store.json`.
Each change reads the file with its ETag, checks and changes it, and writes it back with `If-Match`.
On 412 another writer changed the file, maybe on another reference, so the backend reads it again and repeats the check.
Only the check decides a conflict.
After five 412 answers in a row, the backend answers 503.

The reference named `base` is the root scenario of a store.
The backend refuses to create, rename, delete, or move it, and no other reference takes its name.
A rename updates the `base` of every reference made from the old name, in the same write.

### Commits

A commit makes a new revision from a scenario's current revision and moves the scenario to it.

1. The frontend posts the reference, the revision it expects there, and a changeset to `POST .../datarecord-stores/{store}/datarecord-revisions`.
   A changeset is an ordered list of operations in a JSON body of at most 10 MB.
   Caddy refuses a longer body with 413.
   The MVP has only `set`; table payloads in a multipart body, `add`, and `remove` come later.
2. The backend checks that the user owns the project, and that the reference is not `base` and still points to the expected revision.
   This is the compare half of a compare-and-swap, and it fails before any work starts.
3. The backend claims the new revision with datarecord's `Store.claim`, which writes the layer's `claim.json` create-only.
4. The backend sends the claim, a write credential for the claimed layer, and the changeset to the session.
5. The session opens a working record on the parent revision, applies the operations in order, and commits into the claim.
   It answers with the new revision's manifest.
6. The backend compares the id, the parent, and the metadata of the manifest with its claim.
7. The backend moves the reference from the expected revision to the new one, by the conditional write of `store.json`.

The write credential comes from one backend function, `layer_write_credential`, which returns the global key for now.
A later pull request replaces it with short-lived STS tokens.
The session gets one that reads the project's folder, and one per commit that writes only the claimed layer.
A token cannot be revoked, so the write token lives 900 seconds, the minimum that SeaweedFS allows.

### Session row lock

The backend locks a session's row only while the session's status changes and during the short registration calls.
A commit releases the lock before it calls the session, because a commit can take up to a minute.
A stop of the session during the commit then fails the commit as a transport error.

### Errors

When a commit reaches the session, a session that does not answer within 60 seconds gives 504, and any other failure gives 502.
A 422 with a `code` from the session, which refuses an operation or the commit, passes to the frontend unchanged.
Every failure after the session has committed ends in `committed, unreferenced: <revision>`, because the revision exists and no reference points to it.
[Datarecord session errors](../../reference/backend/datarecord-session-errors.md) lists each error the frontend meets.

### Failed claims

A claim whose commit fails stays in the store as a `claim.json`.
A separate pull request adds a daily backend task that removes failed claims older than two days.
The task removes claims of every kind, those of runs included.

### Object store

Datarecord writes `claim.json` and `manifest.json` create-only, with `If-None-Match: *`, which SeaweedFS supports from 4.18.
SeaweedFS 4.55 fixed a race in which two create-only writes could both succeed ([seaweedfs#12846](https://github.com/seaweedfs/seaweedfs/pull/12846)).
The backend relies on `If-Match` for every change of `store.json`.
A test on SeaweedFS 4.56 found that a volume written by 4.05 keeps its data after the upgrade.
In the same test, a second create-only write of one key gave 412.
Each of 50 rounds of two concurrent `If-Match` writes had exactly one winner.

## Consequences

User SQL runs in a container per user and project, so a fault in one user's session stays there.
The data bytes go from S3 through the session and Caddy to the browser, and the backend checks only headers.
The backend can stop an idle session and start it again at the cost of one slow request.
Because references live in `store.json`, a store keeps its scenario names when it is copied or exported.
The frontend sends operations and needs no datarecord logic to write.

Every Quack request now costs one check in the backend.
The backend validates the Keycloak token and reads the project for the first request, and reuses that answer for up to 10 seconds.
A logout, or a project that the user no longer owns, therefore takes up to 10 seconds longer to stop the queries.
The backend needs the Docker daemon, and a deployment on Kubernetes needs a launcher of its own.
Until the scoped tokens land, every session holds the global S3 key, and only the SQL guard keeps a query inside its project.
Manta cannot run on an object store without `If-Match`, which would lose a move of a reference silently.
A commit that fails after the session committed leaves a revision that no reference points to, and no task removes it yet.

The decision adds the `datarecord-session` service, and changes the backend's session, store, and reference routes, the `/quack` route in Caddy, and the frontend's data client.
It also moves the SeaweedFS image in `docker/compose-dev-services.yaml`, which the test and deployment compose files include.

Revisit where references and revision metadata live after the MVP.
Two needs would prompt it: queries over the revisions of many stores, and blocks that name the revisions they write.
