<!--
SPDX-FileCopyrightText: Manta contributors
SPDX-License-Identifier: CC-BY-4.0
-->

# Datarecord session errors

This page lists every error that the frontend meets when it reads and edits a project's data through the user's datarecord session.
The datarecord session is a container per user and project that serves the project's datarecord stores over Quack, the DuckDB client-server protocol.
The frontend reaches it on two paths: the backend's routes, which the [REST API](rest-api.md) lists, and the Quack path.
On the Quack path, Caddy proxies each request to the session after the backend checks it.

## Response bodies

The backend answers an error with the JSON body `{"detail": {"code": ..., "message": ...}}`.
The `code` names the cause and stays the same when the text of the `message` changes.
An error without a more specific code has the code of its status, such as `http.not_found`:

```json
{"detail": {"code": "http.not_found", "message": "Reference 'draft' not found in store 'model'"}}
```

The tables below quote the `message`, with the parts that vary in angle brackets.
Where the frontend decides by the `code`, they name it too.

When the backend refuses a request because a key does not fit, the answer is a 422 with the code `request.invalid`.
Its `detail` also has `issues`, a list with the `code`, the `message`, and the `path` of each key at fault.
A changeset that the session refuses has more keys in `detail`, described under [commit a revision](#commit-a-revision).

A 500 with the code `internal.error` is an unhandled fault in the backend.
Examples are a failed write to the bucket, or an error answer of the session that the backend does not map.
The frontend retries the request and reports the fault if it persists.

## Every route

The rows below apply to every route on this page and to the Quack auth check that Caddy calls on the Quack path.
The auth check takes the project from the `X-Manta-Project` header.
The other routes take it from the path.

| Condition | Status and `code` or `message` | What the frontend should do |
|---|---|---|
| No bearer token | 401 `Not authenticated` | Log in again. |
| Malformed or badly signed token | 401 `Unauthorized` | Log in again. |
| Expired token | 401 `Unauthorized` | Refresh the token and, on the Quack path, renew the token in the Quack secret before it expires. |
| Token whose Keycloak session ended, for example by a logout | 401 `session is no longer active` | Log in again. |
| Token from another Keycloak realm | 401 `unexpected issuer: got <issuer>, expected <issuer>` | Log in again. |
| Valid token of a user the backend does not know | 401 `user is not registered` | Log in again. |
| Keycloak does not answer | 500 `http.internal_server_error` | Retry later. |
| Project of another user | 403 `The user does not own the selected project` | Show that the user has no access. |
| Unknown project | 404 `Project <uuid> not found` | Show that the project does not exist. |
| Project id that is no UUID, `X-Manta-Project` missing, or a path parameter that does not match its pattern | 422 `request.invalid` | Fix the request, which is a frontend bug. |

## Failures of the session

The rows below apply to the five routes that call the session.
These are [open a session](#open-a-session), [commit a revision](#commit-a-revision), and the routes that [get](#get-a-registration), [put](#put-a-registration), or [delete](#delete-a-registration) a registration.
For the commit itself, the session's answers map as under [commit a revision](#commit-a-revision) instead.
Only the open starts the session when it is stopped and restarts it when it does not answer its health check.
The backend keeps no registration: a started session holds none, so the frontend puts each one it needs again.
The other four routes answer 409 `session.not_running` when no session runs, as under [no running session](#no-running-session).
The HTTP client of the backend waits 60 seconds for an answer of the session.
For [put a registration](#put-a-registration), which passes the lines of the session on, this wait applies between two chunks of its answer, not between two lines.
[Open a session](#open-a-session) makes its own lines, so this wait does not bound it.

| Condition | Status and `code` or `message` | What the frontend should do |
|---|---|---|
| A started session is not healthy within 30 seconds | An `error` line of the step `health`, see [open a session](#open-a-session) | Retry later. |
| The connection to the session fails, on a registration route | 409 `session.not_running`, as under [no running session](#no-running-session) | Open the session, then repeat the call. |
| The session does not answer within 60 seconds | 504 `The datarecord session <session> did not answer <method> <path>: ReadTimeout(...)`, or for a stream that has sent a line, an `error` line | Retry later, because the session is busy. |
| The session answers 404 or 422 without a JSON `detail` | 502 `The datarecord session <session> answered <method> <path> with <status> but no JSON detail: <body>` | Report a bug. |
| The session answers a registration that the backend cannot read | 502 `The datarecord session <session> answered a registration the backend cannot read: <error>` for a get, 502 `The datarecord session <session> sent a registration line the backend cannot read: <error>` for a put, or for a put that has sent a line, an `error` line with that text | Report a bug. |
| The session answers another error status, such as a 500 | 500 `internal.error` | Retry, then report a bug. |
| The backend fails to start the session container | An `error` line of the step `start` or `health`, see [open a session](#open-a-session) | Retry, then report a bug. |

### No running session

The three registration routes, the commit of a revision, and the Quack auth check answer the same 409 when the project has no running session. A connection that fails while a registration route calls the session answers it too, but a commit whose connection fails answers 502, because the session may have committed it.
This is the case when the session was never opened, was suspended, was stopped by the idle sweep, failed its health check, or dropped the connection of the call.
The registration routes and the commit check the health of the session and leave it as it is: only [open a session](#open-a-session) restarts one.
Every start of a session hands out a new Quack token, so a browser that attaches again with the token of the session before is refused with `Authentication failed` and opens the session again.
The `code` sets this 409 apart from the other 409 answers of the commit:

```json
{"detail": {"code": "session.not_running", "message": "No active datarecord session for project <uuid>, open it with POST /v1/projects/<uuid>/datarecord-session"}}
```

A call that the backend rejects before it reaches the session changes nothing: the commit claims no revision.
No route starts the session either.
A registration call whose connection drops after the session received it may have changed the registration, so the frontend registers again.
The frontend opens the session with [open a session](#open-a-session), then repeats the call once.

## Streamed answers

[Open a session](#open-a-session) and [put a registration](#put-a-registration) answer 200 with `Content-Type: application/x-ndjson`.
The body is one compact JSON object per line.
Every line ends with a newline.
The backend sends each line as it arrives and the reverse proxy does not buffer, so the frontend can show the step of a call in flight.
Every line has a `type`:

| `type` | Other fields | When |
|---|---|---|
| `step` | `step`, the name of the step, and for a step that counts, `done` and `total` | As each step starts, and for a step that counts, after each unit. |
| `result` | `result`, the body of the call | Last line, on success. |
| `error` | `step`, the step it stopped in, and `detail`, a text | Last line, on failure. |

Every stream ends with one `result` or one `error` line.
A failure before the first line answers its status code, as the rows of each route say.
The 200 goes out with the first line, so a failure after it is only in the `error` line.
A stream that ends with neither line, because the session or the backend died, is a lost session: the frontend opens the session again.

## Open a session

[`POST /v1/projects/{project_uuid}/datarecord-session`](rest-api.md#post-v1projectsproject_uuiddatarecord-session) opens the session and streams its start, as under [streamed answers](#streamed-answers).
The `result` is the Quack connection.
The steps are `start`, before the container starts, and `health`, before the wait of up to 30 seconds for its health check.
The backend holds the lock on the session's row until the last line, so a second open waits for the lock and then answers the `result` line alone.

| Condition | Answer | What the frontend should do |
|---|---|---|
| The session runs already | 200, the `result` line alone, with the `generation` of the session that runs | Nothing. |
| The session was stopped or did not answer | 200, the lines `start` and `health`, then the `result` with a new empty session and the next `generation` | Forget every registration of the project, because the new session holds none, and put them again on demand. |
| The session is not healthy within 30 seconds | 200, the lines `start` and `health`, then `{"type": "error", "step": "health", "detail": "The datarecord session did not become healthy"}` | Retry later. |
| The backend fails to start the container | 200, the line `start`, then an `error` line of the step `start` or `health` | Retry, then report a bug. |

## Suspend a session

[`DELETE /v1/projects/{project_uuid}/datarecord-session`](rest-api.md#delete-v1projectsproject_uuiddatarecord-session) stops the session, which loses its registrations.

| Condition | Status and `code` or `message` | What the frontend should do |
|---|---|---|
| No session is active | 204 | Nothing. |

## Get a registration

[`GET /v1/projects/{project_uuid}/datarecord-session/registrations/{name}`](rest-api.md#get-v1projectsproject_uuiddatarecord-sessionregistrationsname) answers one registration as the session holds it.

| Condition | Status and `code` or `message` | What the frontend should do |
|---|---|---|
| No registration of that name in the session | 404 `<name> is not registered` | Put the registration. |
| No session runs | 409 `session.not_running` | Open the session, put the registration again, and repeat the call. |

## Put a registration

[`PUT /v1/projects/{project_uuid}/datarecord-session/registrations/{name}`](rest-api.md#put-v1projectsproject_uuiddatarecord-sessionregistrationsname) creates or replaces a registration.
The session holds the registration only while it runs.
The answer is a stream, as under [streamed answers](#streamed-answers).

| Condition | Status and `code` or `message` | What the frontend should do |
|---|---|---|
| No session runs | 409 `session.not_running`, before any line | Open the session, then repeat the call. |
| Name outside `[a-z0-9][a-z0-9_-]{0,62}`, or a body without a valid `kind`, store or revision | 422 `request.invalid` | Fix the input. |
| The store has no such revision | 404 `<store> has no revision <revision>` | Tell the user. |
| The session refuses the body, for example a reserved name, a store name with `/` or `..`, or an unknown view pack | 422 `record.refused`, with the problems that the session lists as JSON in `message` | Fix the input. |
| The session builds the registration | 200, as under [streamed answers](#streamed-answers): the steps `views`, `static`, `summary` with `done` of `total`, and `packs` for a view, the step `diff` for a diff, then the `result`, the description of the registration | Show the step. |
| The registration exists already | 200, the `result` line alone | Nothing. |
| The same request is being built by another call | 200, the lines of that build from its current step on, then the `result` | Show the step. |
| Another request for the name is being built | 200, after that build ends, the lines of its own build, then the `result` | Show the step. |
| The connection to the session fails or times out after the first line | 200, then an `error` line of the last step seen, with the failure as its `detail` | Open the session, then repeat the call. |
| The session ends the stream with no `result` or `error` line | 200, the lines as the session sent them | Count the session as lost: open it, then repeat the call. |
| The session sends an `error` line | 200, the line as it is | Show `detail`. |

## Delete a registration

[`DELETE /v1/projects/{project_uuid}/datarecord-session/registrations/{name}`](rest-api.md#delete-v1projectsproject_uuiddatarecord-sessionregistrationsname) deletes a registration.
This route never starts a session.

| Condition | Status and `code` or `message` | What the frontend should do |
|---|---|---|
| No registration of that name in the session | 404 `<name> is not registered` | Nothing. |
| No session runs | 409 `session.not_running` | Nothing, because a new session holds no registration. |

## Commit a revision

[`POST /v1/projects/{project_uuid}/datarecord-stores/{store}/datarecord-revisions`](rest-api.md#post-v1projectsproject_uuiddatarecord-storesstoredatarecord-revisions) applies a changeset to the revision that `reference` points to and moves `reference` to the new revision.
Only a reference to a revision of kind `scenario`, other than the root scenario `base`, takes a commit.
The backend checks the reference before it calls the session and moves it with a compare-and-swap on the store's `store.json` after the session has committed.
To list the references of a store, call [`GET .../datarecord-revisions`](rest-api.md#get-v1projectsproject_uuiddatarecord-storesstoredatarecord-revisions).

The rows below apply before the session commits.

| Condition | Status and `code` or `message` | What the frontend should do |
|---|---|---|
| Request body over 10,000,000 bytes | 413 from Caddy, empty body | Split the changeset into several commits. |
| Reference name that does not match its pattern, `expected_revision` that is no UUID, a `format` other than 1, or no operations | 422 `request.invalid` | Fix the request. |
| The store has no `store.json` | 404 `Store '<store>' not found in project <uuid>, list its stores at /v1/projects/<uuid>/datarecord-stores` | List the stores again. |
| No reference of that name | 404 `Reference '<name>' not found in store '<store>'` | List the references again. |
| The reference is `base` | 409 `Reference 'base' is the root scenario of store '<store>', which is not edited; create a reference on it and commit to that one` | Create a reference with `base` as its base and commit to it. |
| The reference points to another revision than `expected_revision` | 409 `Reference '<name>' of store '<store>' points to revision <revision>, not <expected>; list the references again` | List the references, then apply the edits to the current revision or tell the user that the scenario changed. |
| The reference points to a revision that the store does not hold, so `store.json` and the store disagree | 502 `Reference '<name>' of store '<store>' points to revision <revision>, which the store does not hold` | Report a bug. |
| The reference points to a revision of another kind than `scenario`, such as a result | 409 `Reference '<name>' of store '<store>' points to a revision of kind '<kind>', which is not edited; only a scenario is, so commit to a reference that points to a scenario revision`, with `None` in place of `'<kind>'` when the revision has no kind | Offer no edit on that reference. |

The backend checks for a running session before it claims the new revision.

| Condition | Status and `code` or `message` | What the frontend should do |
|---|---|---|
| No session runs | 409 `session.not_running`, nothing claimed | Open the session, then send the same commit again. |

The rows below apply to the commit in the session.
When the session refuses the changeset, `detail` has the keys `code`, `index`, `op`, `exception`, and `message`.
The code `invalid_changeset` means that the changeset does not parse, for example an unknown `op`, an unknown key, or a `set` with both `value` and `values`.
Its `index` names the operation when all problems concern one, else it is null.
Its `op` is null.
The code `operation_refused` means that the operation at `index` does not fit the schema of the parent revision.
The code `commit_refused` means that datarecord refused the whole commit, so `index` and `op` are null.

| Condition | Status and `code` or `message` | What the frontend should do |
|---|---|---|
| The session refuses the changeset | 422, with one of these codes | Show `message` at the operation at `index`, or at the changeset when `index` is null, and fix the changeset. |
| The session answers any other error status, for example a 404 because it does not find the parent revision, or a 422 without a `code` | 502 `The datarecord session <session> failed to commit claim <revision>, it answered <status>: <body>` | List the references, then retry. |
| The connection to the session fails | 502 `The datarecord session <session> did not answer the commit of claim <revision>, so revision <revision> may still be committed: <error>` | List the references, then retry. |
| The session does not answer within 60 seconds | 504 `The datarecord session <session> did not answer the commit of claim <revision>, so revision <revision> may still be committed: ReadTimeout(...)` | List the references, then retry. |

The rows below apply after the session has committed the revision.
Each `message` ends in `; committed, unreferenced: <revision>`, which names the new revision: it exists in the store, but no reference points to it.
In each case, the frontend lists the references and commits the changeset again on the revision that the reference points to now.

| Condition | Status and `code` or `message` |
|---|---|
| The reference moved to another revision meanwhile | 409 `Reference '<name>' of store '<store>' points to revision <revision>, not <expected>; list the references again; committed, unreferenced: <revision>` |
| The reference was deleted meanwhile | 404 `Reference '<name>' not found in store '<store>'; committed, unreferenced: <revision>` |
| The store's `store.json` was deleted meanwhile | 404 `Store '<store>' not found in project <uuid>, list its stores at /v1/projects/<uuid>/datarecord-stores; committed, unreferenced: <revision>` |
| Other writes changed `store.json` before each of 5 attempts to move the reference | 503 `The store.json of store '<store>' in project <uuid> changed before each of 5 writes, retry the request; committed, unreferenced: <revision>` |
| The session answers a manifest that the backend cannot read | 502 `The datarecord session answered a manifest the backend cannot read: <error>; committed, unreferenced: <revision>` |
| Reading or writing `store.json` fails in the bucket, or `store.json` does not parse | 502 `The backend failed to move the reference in the store.json: <error>; committed, unreferenced: <revision>` |
| The session committed a revision unlike the claim of the backend | 502 `The datarecord session committed revision <revision> on <parent> with meta <meta>, but the backend claimed revision <revision> on <parent> with meta <meta> and 'manta.committed_at'; committed, unreferenced: <revision>` |

## Create a reference

[`POST /v1/projects/{project_uuid}/datarecord-stores/{store}/datarecord-references`](rest-api.md#post-v1projectsproject_uuiddatarecord-storesstoredatarecord-references) creates a reference on the revision that the reference `base` of the request points to.
This route and the two that follow do not call the session.

| Condition | Status and `code` or `message` | What the frontend should do |
|---|---|---|
| Name that does not match its pattern, an empty `label`, or a `revision` that is no UUID | 422 `request.invalid` | Fix the input. |
| The name is `base` | 409 `Reference 'base' is the root scenario of store '<store>', pick another name for the new reference` | Ask for another name. |
| The store has no `store.json` | 404 `Store '<store>' not found in project <uuid>, list its stores at /v1/projects/<uuid>/datarecord-stores` | List the stores again. |
| The name is taken | 409 `Reference '<name>' already exists in store '<store>'` | Ask for another name. |
| `base` names no reference | 422 `base '<base>' names no reference of store '<store>'` | List the references again. |
| The reference `base` points to another revision than `revision` | 409 `Reference '<base>' of store '<store>' points to revision <revision>, not <expected>; list the references again` | List the references, then create the reference on the current revision. |
| Other writes changed `store.json` before each of 5 attempts | 503 `The store.json of store '<store>' in project <uuid> changed before each of 5 writes, retry the request` | Retry. |

## Update a reference

[`PATCH /v1/projects/{project_uuid}/datarecord-stores/{store}/datarecord-references/{name}`](rest-api.md#patch-v1projectsproject_uuiddatarecord-storesstoredatarecord-referencesname) renames a reference or changes its label or description.
The label and description of `base` change like those of any other reference.

| Condition | Status and `code` or `message` | What the frontend should do |
|---|---|---|
| A body without `name`, `label`, or `description`, a `name` or `label` of null, or a new name that does not match its pattern | 422 `request.invalid` | Fix the input. |
| A rename of `base` | 409 `Reference 'base' is the root scenario of store '<store>', which keeps its name` | Offer no rename of `base`. |
| A rename to `base` | 409 `Reference 'base' is the root scenario of store '<store>', pick another name` | Ask for another name. |
| The store has no `store.json` | 404 `Store '<store>' not found in project <uuid>, list its stores at /v1/projects/<uuid>/datarecord-stores` | List the stores again. |
| No reference of that name | 404 `Reference '<name>' not found in store '<store>'` | List the references again. |
| The new name is taken | 409 `Reference '<new name>' already exists in store '<store>'` | Ask for another name. |
| Other writes changed `store.json` before each of 5 attempts | 503 `The store.json of store '<store>' in project <uuid> changed before each of 5 writes, retry the request` | Retry. |

## Delete a reference

[`DELETE /v1/projects/{project_uuid}/datarecord-stores/{store}/datarecord-references/{name}`](rest-api.md#delete-v1projectsproject_uuiddatarecord-storesstoredatarecord-referencesname) deletes a reference.
The references made from it then count as made from its base.

| Condition | Status and `code` or `message` | What the frontend should do |
|---|---|---|
| The name is `base` | 409 `Reference 'base' is the root scenario of store '<store>', which is not deleted` | Offer no delete of `base`. |
| The store has no `store.json` | 404 `Store '<store>' not found in project <uuid>, list its stores at /v1/projects/<uuid>/datarecord-stores` | List the stores again. |
| No reference of that name | 404 `Reference '<name>' not found in store '<store>'` | List the references again. |
| Other writes changed `store.json` before each of 5 attempts | 503 `The store.json of store '<store>' in project <uuid> changed before each of 5 writes, retry the request` | Retry. |

## The Quack path through Caddy

Caddy serves the Quack path at `/quack`.
For each request, it calls the backend's [Quack auth check](rest-api.md#get-v1datarecord-sessionquack-auth) with the bearer token and `X-Manta-Project` from the app's Quack secret.
When the check answers 204, Caddy proxies the request to the session container in its `X-Session-Upstream` header.
When the check answers an error, Caddy passes the status and body of that answer on, so the rows under [every route](#every-route) apply here too.
The auth check never starts a session.

| Condition | Status and body | What the frontend should do |
|---|---|---|
| No session is active, because it was never opened or the idle sweep stopped it | 409 `session.not_running`, as under [no running session](#no-running-session) | Open the session, then `ATTACH` again. |
| The session container is gone, but the backend still has the session as active | 502 from Caddy, empty body | Open the session, which restarts it, then `ATTACH` again. |
| The backend names an upstream that is not a session container | 502 `no session upstream`, plain text | Report a bug in the deployment. |

The native DuckDB client hides the response body of the Quack path.
It shows the 409 as `IO Error: Failed to send message: Conflict` and the 502 as `IO Error: Failed to send message: HTTP Error: Request returned HTTP 502 for HTTP POST to '.../quack'`.
The frontend decides by the status or the error text, not by `detail`.
This page does not cover how DuckDB-Wasm reports these statuses.

## The session over Quack

The session itself answers the rows below as DuckDB errors.

| Condition | Error text | What the frontend should do |
|---|---|---|
| Wrong Quack token | `Authentication failed` | Use the token that [open a session](#open-a-session) answered. |
| A statement other than `SELECT`, or a read outside the session's catalog | `Authorization failed` | Fix the query, which is a frontend bug. |
| The session restarted | `Invalid connection id` | `ATTACH` again and put the registrations that the query reads again. |
| A query on a registration that the session does not hold, for example after a restart | `Catalog Error: Table with name "<name>" does not exist because schema "<schema>" does not exist` | Put the registration again, then repeat the query. |

!!! info "See also"

    - [REST API](rest-api.md): the request and response schemas of every route on this page.
    - [datarecord-session](../../contributing/datarecord-session.md): the conventions of the session service and how to test a change to it.
