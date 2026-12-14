<!--
SPDX-FileCopyrightText: Manta contributors

SPDX-License-Identifier: CC-BY-4.0
-->

# datarecord-session

A datarecord session is a service that serves read-only SQL on one project's stores to one user's browser over Quack (DuckDB's remote query protocol).
The backend starts one container of it for each user and project.
The session opens one DuckDB connection, attaches a `datarecord` workspace on it as the catalog `manta`, and serves that connection over Quack.
The backend calls the session's internal HTTP API to register revisions and to commit changes.
Each registration is a DuckDB schema, `manta."<name>"`, that a Quack client can query.

The session accepts only `SELECT` statements on the catalog `manta` and refuses functions that read files or URLs or reveal its settings.
The docstring of `src/datarecord_session/guard.py` lists these rules.
The guard is a proof of concept, not an audited security boundary.

[How the web app reads a data record](../docs/explanation/data/reading.md) describes the path of a query from the browser to the session.
[Datarecord session errors](../docs/reference/backend/datarecord-session-errors.md) lists the errors of the backend routes that call the session and of the Quack path.

## Start-up

`uv run datarecord-session` starts the session, which reads its settings from the environment.
The backend sets each variable that has no default when it starts the session's container.

| Variable | Default | Content |
| --- | --- | --- |
| `DATARECORD_SESSION_STORE_ROOT` | required | The project's folder, `s3://<bucket>/<project_uuid>/`, or a local path. |
| `DATARECORD_SESSION_S3_KEY_ID`, `DATARECORD_SESSION_S3_SECRET` | required for an `s3://` root | The S3 key. |
| `DATARECORD_SESSION_S3_SESSION_TOKEN` | none | The session token of a temporary key. |
| `DATARECORD_SESSION_S3_ENDPOINT`, `DATARECORD_SESSION_S3_REGION` | required for an `s3://` root | The S3 server as `http://host:port`, and its region. |
| `DATARECORD_SESSION_QUACK_TOKEN` | required | The token a Quack client passes as `TOKEN`. |
| `DATARECORD_SESSION_API_SECRET` | required | The bearer token of the internal API. |
| `DATARECORD_SESSION_QUACK_HOST`, `DATARECORD_SESSION_QUACK_PORT` | `0.0.0.0`, `9494` | Where Quack listens, as plain HTTP. |
| `DATARECORD_SESSION_API_HOST`, `DATARECORD_SESSION_API_PORT` | `0.0.0.0`, `8080` | Where the internal API listens. |

The session takes its S3 key from these variables only and ignores the `AWS_*` variables.
`GET /health` answers once Quack serves.

Memory and threads follow the limits of the session's container, because the session has no setting for them.
DuckDB reads the memory limit and the CPU limit of the container.
It keeps its own memory below 80% of the memory limit by moving data to temporary files and starts one thread per CPU of the CPU limit.
The backend sets both limits when it starts the container, from its own settings `DATARECORD_SESSION_MEMORY_LIMIT_MB`, in MiB, and `DATARECORD_SESSION_CPU_LIMIT`, in CPUs.
For either setting, `0`, the default, sets no limit.

## Internal API

Only the backend calls the internal API.
Every call, `GET /health` included, needs the header `Authorization: Bearer <API secret>` and gets `401` without it.

| Call | Body | Answer |
| --- | --- | --- |
| `GET /health` | | `200` with `{"status": "ok"}` |
| `GET /registrations` | | `200` with the registered names, as a sorted list |
| `PUT /registrations/{name}` | A [registration request](#registrations) | `200` with a stream of lines that ends with the registration |
| `GET /registrations/{name}` | | `200` with the name, the prefix, the fields of the request, the manifest of the revision (empty for a diff), and the view names by kind |
| `DELETE /registrations/{name}` | | `204` |
| `POST /commits` | A [commit request](#commits) | `201` with `{"manifest": {...}}`, the manifest of the new revision |

### Registrations

A registration is what the session exposes under one name: the views of one revision (the kind `view`), or the differences between two revisions (the kind `diff`).
The body of a `PUT` is one of these two objects:

```json
{"kind": "view", "store": "<store>", "revision": "<uuid>", "packs": ["pypsa-eur"]}
{"kind": "diff", "store": "<store>", "after": "<uuid>", "before": "<uuid>"}
```

`packs` is optional.
`pypsa-eur` is the only pack.

A registration name matches `[a-z0-9][a-z0-9_-]{0,62}`, so it has at most 63 characters, and is none of `main`, `information_schema`, `pg_catalog`, `manta`, `memory`, `system`, and `temp`.
A store name is the name of a folder directly under the root: it matches `[A-Za-z0-9][A-Za-z0-9._-]*` and does not contain `..`.
The session answers `422` to any other name and `404` to an unknown revision or registration.

The session answers a `PUT` with `200` and the content type `application/x-ndjson`: one compact JSON object per line.
The stream has `{"type":"step","step":...}` lines, then one `{"type":"result","result":...}` line, whose `result` is the answer of `GET /registrations/{name}`.
A build that fails after its first line ends with one `{"type":"error","step":...,"detail":...}` line in place of the `result` line.
A request that fails before the first line, such as one with a refused name or an unknown revision, answers its status (`422`, `404`) with no line.

A view registration streams the steps `views`, `static`, `summary`, and, with packs, `packs`.
The `summary` lines have `done` and `total`: a first line with `done` 0, then one line per attribute with stored rows.
A diff streams the step `diff`.

The session builds one registration at a time.
What a `PUT` does depends on what the name holds:

- If the name holds a registration with the same body, the session changes nothing and answers the `result` line alone.
- If a registration with the same body is being built, the call joins that build and streams from its current step on.
- If the name holds a registration with another body, the session replaces it.
  When the new registration fails to build, the session restores the one it replaced.
- If a registration with another body is being built, the call waits for that build to end before it starts its own.

### Views of a registration

A registration of the kind `view` contains these views:

| View | Content |
| --- | --- |
| `<prefix>.dimensions.<d>`, `<prefix>.properties.<subject>`, `<prefix>.attributes.<A>`, `<prefix>.owner_map` | The views `datarecord` registers. |
| `<prefix>.attribute_summary` | `(attribute, dim, label, bus, constant, series_rows)`: per attribute and subject, its constant value and how many rows vary by snapshot. A table, built when the revision is registered. |
| `<prefix>.ctype_attributes` | `(ctype, attribute, entities)`: the attributes with a stored value for some entity of each ctype. |
| `<prefix>.static_float`, `static_int`, `static_bool`, `static_str` | Every constant value of an attribute over `entity` or `connection`, as `(entity, bus, attribute, value)`; `bus` is the bus a connection's port attaches to. |
| `<prefix>."pypsa-eur".<view>` | The map and topology views of PyPSA-Eur, when `packs` lists `pypsa-eur`. |

A registration of the kind `diff` holds one table, `<prefix>.changes(attribute, dim, label, bus, before, after, series_rows, ratio)`, and no views.
The table has one row per attribute and subject whose value differs between the revisions `before` and `after`.
A subject is an entity, a bus, a carrier, or another dimension.
An attribute over `connection` is reported per entity and the bus the port attaches to.
A value that varies by snapshot has no `before` and `after`, only `series_rows`, how many rows differ, and `ratio`, their median `after / before`.
Only the attributes that the layers between the two revisions wrote are compared.

### Commits

The body of `POST /commits` has three parts:

```text
{"claim": {"id", "store", "parent", "meta", "created"}, "credentials": {"key_id", "secret", "session_token"}, "changeset": {"format": 1, "operations": [...]}}
```

The session applies the operations in order to a working record on the claim's parent and commits it into the claim, with the claim's `meta` plus `manta.committed_at`.

- `claim` is `datarecord`'s serialised claim with the store by name, as the backend made it with `Store.claim`.
- `credentials` is the S3 key for the claimed layer.
  It is required for an `s3://` root and refused for a local one.
  The endpoint and region are the session's own.
- `changeset` lists the operations.
  An operation is `{"op": "set", "name", "at", "where", "value"}`, or the same with `values` in place of `value`, aligned to the one list in `at`.
  Currently `set` is the only operation.
  We plan to add `add`, `remove`, and table payloads.

The session checks each value against the declared dtype of its target and refuses these values:

- `null` for any target but a property, which `null` clears
- a number for a `bool` or `str`
- a string or `bool` for a number, except the strings `inf` and `-inf` for a `float`
- a float for an `int`
- an integer beyond ±(2^53 − 1)
- `NaN`

The session parses the labels of a `datetime` dimension from ISO strings and refuses a label with an offset.
It also refuses a `where` key that is a dimension or field of the target, which belongs in `at`.
`datarecord` refuses the rest, such as an unknown name, a label off its axis, or a multi-dimension given by some of its fields.

The session answers `422` to a commit it refuses and commits nothing:

- A refused operation answers `{"detail": {"code": "operation_refused", "index", "op", "exception", "message"}}`.
- A commit that `datarecord` refuses as a whole, or whose `credentials` do not fit the root, has the `code` `commit_refused`.
- A changeset that does not parse has the `code` `invalid_changeset`, the `index` of the operation when all errors lie in one, and the errors in `message`.
- Any other request of the wrong shape answers FastAPI's list of errors in `detail`.
  Each error has its `type`, `loc`, and `msg` but not the `input`, which may hold the credential.

[Commit a revision](../docs/reference/backend/datarecord-session-errors.md#commit-a-revision) lists how the backend passes these answers on.

## Tests

The tests start the session as its own process and query it with a native Quack client.
Run them from the `datarecord-session` folder, after installing the DuckDB extensions `quack` and `httpfs` once:

```bash
uv run python -c "import duckdb; c = duckdb.connect(); [c.install_extension(e) for e in ('quack', 'httpfs')]"
uv run pytest
```

[CONTRIBUTING.md](../CONTRIBUTING.md#datarecord-session-datarecord-session) has the lint commands and the conventions of the package.
