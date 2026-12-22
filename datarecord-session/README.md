<!--
SPDX-FileCopyrightText: Manta contributors

SPDX-License-Identifier: CC-BY-4.0
-->

# datarecord-session

A datarecord session is one user's view of one project's stores, served to the browser over Quack (DuckDB's remote query protocol).
The session opens one DuckDB connection, attaches a datarecord workspace on it as the catalog `manta`, and serves read-only SQL on that connection.
The backend registers revisions through an internal HTTP API, and each registration becomes the DuckDB schema `manta."<name>"`.

## Start-up

The session reads its inputs from the environment.

| Variable | Default | Content |
| --- | --- | --- |
| `DATARECORD_SESSION_STORE_ROOT` | | The project's folder, `s3://<bucket>/<project_uuid>/`, or a local path. |
| `DATARECORD_SESSION_S3_KEY_ID`, `DATARECORD_SESSION_S3_SECRET` | | The S3 key, required for an `s3://` root. |
| `DATARECORD_SESSION_S3_SESSION_TOKEN` | none | The session token of a temporary key. |
| `DATARECORD_SESSION_S3_ENDPOINT`, `DATARECORD_SESSION_S3_REGION` | | The S3 server as `http://host:port`, and its region, required for an `s3://` root. |
| `DATARECORD_SESSION_QUACK_TOKEN` | | The token a Quack client passes as `TOKEN`. |
| `DATARECORD_SESSION_API_SECRET` | | The bearer token of the internal API. |
| `DATARECORD_SESSION_QUACK_HOST`, `DATARECORD_SESSION_QUACK_PORT` | `0.0.0.0`, `9494` | Where Quack listens, as plain HTTP. |
| `DATARECORD_SESSION_API_HOST`, `DATARECORD_SESSION_API_PORT` | `0.0.0.0`, `8080` | Where the internal API listens. |

The session never reads the `AWS_*` variables.
It reports healthy once Quack serves.

The session has no setting for memory or threads.
DuckDB reads the memory limit and the CPU limit of the container the session runs in: it keeps its own memory below 80% of the memory limit by moving data to temporary files, and starts one thread per CPU of the CPU limit.
The backend sets both limits when it starts the container, from `DATARECORD_SESSION_MEMORY_LIMIT_MB` and `DATARECORD_SESSION_CPU_LIMIT`.

## Internal API

Every call needs the header `Authorization: Bearer <API secret>`, and gets `401` without it.

| Call | Body | Answer |
| --- | --- | --- |
| `GET /health` | | `{"status": "ok"}` |
| `PUT /registrations/{name}` | `{"kind": "view", "store": "<store>", "revision": "<uuid>", "packs": ["pypsa-eur"]}` or `{"kind": "diff", "store": "<store>", "after": "<uuid>", "before": "<uuid>"}` | NDJSON stream, `200` `application/x-ndjson`, one compact JSON object per line: `{"type":"step","step":...}` lines, then one `{"type":"result","result":<GET /registrations/{name}>}` line, or one `{"type":"error","step":...,"detail":...}` line when the build fails after its first line. A refused or unknown request answers its status (`404`, `422`) with no line. |
| `GET /registrations` | | The registered names, as a list. |
| `GET /registrations/{name}` | | The name, the prefix, the request's fields, the revision's manifest (empty for a diff), and the view names by kind. |
| `DELETE /registrations/{name}` | | `204` |
| `POST /commits` | `{"claim": {"id", "store", "parent", "meta", "created"}, "credentials": {"key_id", "secret", "session_token"}, "changeset": {"format": 1, "operations": [...]}}` | `201` with `{"manifest": {...}}`, the manifest of the new revision |

A registration name matches `[a-z0-9][a-z0-9_-]{0,62}`, so it has at most 63 characters, and is none of `main`, `information_schema`, `pg_catalog`, `manta`, `memory`, `system` and `temp`.
A store name is a folder directly under the root: it matches `[A-Za-z0-9][A-Za-z0-9._-]*` and does not contain `..`.
The session answers `422` to any other name and `404` to an unknown revision or registration.
A view registration streams the steps `views`, `static`, `summary` (with `done` and `total`: one line per attribute with stored rows, and a first line with `done` 0) and, with packs, `packs`.
A diff streams the step `diff`.
A `PUT` of the body of a registration that exists answers the `result` line alone.
A `PUT` of the body of a registration that is being built joins that build, streaming from its current step on.
Builds run one at a time.

A second `PUT` of the same body changes nothing, and a `PUT` of another body replaces the registration.

A commit applies the operations in order to a working record on the claim's parent and commits it into the claim, with the claim's `meta` plus `manta.committed_at`.
The claim is datarecord's serialised claim with the store by name, as the backend made it with `Store.claim`.
`credentials` is the key for the claimed layer, given exactly when the root is an `s3://` one; the endpoint and region are the session's own.
An operation is `{"op": "set", "name", "at", "where", "value"}` or the same with `values`, aligned to the one list in `at`; `add`, `remove` and table payloads come later.
The session checks each value against the declared dtype of its target, and refuses `null` for an attribute, a number for a `bool` or `str`, a string or `bool` for a number, an integer beyond ±(2^53 − 1), and `NaN`.
It parses the labels of a `datetime` dimension from ISO strings and refuses one with an offset, and it refuses a `where` key that is a dimension of the target.
datarecord refuses the rest, such as an unknown name, a label off its axis, or a multi-dimension given by some of its fields.
A refused operation answers `422` with `{"detail": {"code": "operation_refused", "index", "op", "exception", "message"}}` and commits nothing; a refused commit has the `code` `commit_refused`.
A changeset that does not parse answers `422` with the `code` `invalid_changeset`, the `index` of the operation when all errors lie in one, and the errors in `message`.
Any other request of the wrong shape answers FastAPI's `422` list in `detail`, each error with its `type`, `loc` and `msg` but without the `input` that may hold the credential.

A registration of a revision contains these views:

| View | Content |
| --- | --- |
| `<prefix>.dimensions.<d>`, `<prefix>.properties.<subject>`, `<prefix>.attributes.<A>`, `<prefix>.owner_map` | The views datarecord registers. |
| `<prefix>.attribute_summary` | `(attribute, dim, label, bus, constant, is_series)`: per attribute and subject, its constant value and whether it varies by snapshot. A table, built when the revision is registered. |
| `<prefix>.ctype_attributes` | `(ctype, attribute, entities)`: the attributes with a stored value for some entity of each ctype. |
| `<prefix>.static_float`, `static_int`, `static_bool`, `static_str` | Every constant value of an attribute over `entity` or `connection`, as `(entity, bus, attribute, value)`; `bus` is the bus a connection's port attaches to. |
| `<prefix>."pypsa-eur".<view>` | The map and topology views of PyPSA-Eur, when `packs` lists `pypsa-eur`. Its `snapshot` is a table `(id, snapshot, period, duration, objective_weight)`, built when the revision is registered: each snapshot with a number to join on, its investment period as text, the hours it stands for (`snapshot_weighting_generators`), and its weight in costs and revenue (`snapshot_weighting_objective`). Its `entity_site` is a table `(id, site, connection, entity, ctype, sign, carrier, bus, bus_carrier, bus_id)`, built at the same time: each entity with a number to join on, the location and carrier of the bus at its port 0, and a `site` number per location, bus carrier, and carrier. It leaves out entities at virtual locations. Its `connection_site` is a table `(connection, entity, port, ctype, sign, carrier, bus, country, bus_carrier, virtual, bus_id)`, also built then: every port of every entity, with the location, country, and carrier of its bus. |

A registration of the kind `diff` holds the table `<prefix>.changes(attribute, dim, label, bus, before, after, series_rows, ratio, before_varies)`: one row per attribute and subject whose value differs between the revisions `before` and `after`.
A subject is an entity, a bus, a carrier or another dimension, and an attribute over `connection` is reported per entity and the bus the port attaches to.
A value that varies by snapshot has no `before` and `after`, only `series_rows`, how many rows differ, and `ratio`, their median `after / before`.
A row is compared with the value `before` holds at its labels, or else with the most specific value it holds for every label of some of its dimensions, such as every snapshot or every scenario.
One value for every label of dimensions that `before` varies over, such as one for every snapshot that replaces a time series, is one row with that value as `after`, with no `series_rows` and no `ratio`.
Its `before_varies` flags those dimensions, a struct of a BOOLEAN per dimension of the schema as the owner map's `varies`; every flag is false on every other row.
Only the attributes that the layers between the two revisions wrote are compared.
A diff is refused with a 422 whose `code` is `diff_refused` where `before` is no ancestor of `after`, and where rows of an attribute cross, each naming a dimension the other leaves out, which is not supported yet.
A diff has no other views.

## Tests

The tests start the session as a process and query it with a native Quack client.
The DuckDB extensions `quack` and `httpfs` must be installed once:

```bash
uv run python -c "import duckdb; c = duckdb.connect(); [c.install_extension(e) for e in ('quack', 'httpfs')]"
uv run pytest
```
