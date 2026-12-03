// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import * as duckdb from "@duckdb/duckdb-wasm";
import { getValidAccessToken } from "../../../auth/session";
import { openSession } from "./api";
import { viewName } from "./view-names";

// The one place that knows how the browser reaches a project's datarecord
// session: DuckDB-Wasm in a worker, the Quack extension, and an ATTACH of the
// session as `r`. Everything else asks for rows through query()/serverQuery().
//
// Every Quack request goes to this page's own origin, where Caddy asks the
// backend whether the user may use the project's session (frontend/Caddyfile).
// A Quack secret adds the two headers it checks: the user's bearer token and
// the project. DuckDB reads a secret when it ATTACHes, so a new token, and a
// session that restarted, need a DETACH and a new ATTACH.
//
// DuckDB 2.0 has no stable DuckDB-Wasm release yet, so this runs the
// 1.33.1-dev121.0 build, which reports DuckDB v2.0.1 and loads the signed
// Quack extension from DuckDB's own repository, no relabelled copies. When a
// stable DuckDB-Wasm 2.x is published, only this file and package.json change.

export type ConnectionStatus = "connecting" | "connected" | "disconnected";

let status: ConnectionStatus = "connecting";
const statusListeners = new Set<(status: ConnectionStatus) => void>();

function setStatus(next: ConnectionStatus) {
  if (next === status) return;
  status = next;
  for (const listener of statusListeners) listener(next);
}

export function connectionStatus(): ConnectionStatus {
  return status;
}

export function onConnectionStatus(listener: (status: ConnectionStatus) => void): () => void {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

// The project whose session is read. Changing it attaches the next project's.
let project: string | null = null;
let attachedProject: string | null = null;

export function recordProject(): string {
  if (!project) throw new Error("No project is open.");
  return project;
}

export function setRecordProject(next: string | null): void {
  project = next;
}

// Told after the session was started again, with the registrations the
// backend could not replay: the ones to register again.
const restartListeners = new Set<(skipped: string[]) => void>();

export function onSessionRestarted(listener: (skipped: string[]) => void): () => void {
  restartListeners.add(listener);
  return () => restartListeners.delete(listener);
}

// The server drops a link it hasn't heard from within its heartbeat timeout.
// Quack's own heartbeats need a background thread, which single-threaded
// DuckDB-Wasm can't start. A session that was stopped for being idle answers
// the next query with 409, which query() recovers from, so the timeout is long.
const HEARTBEAT_TIMEOUT_S = 3_600;
// Keycloak's access token lives five minutes: the secret is replaced well
// before.
const TOKEN_MAX_AGE_MS = 3 * 60_000;

function sqlText(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function hostPort(): { host: string; port: string; secure: boolean } {
  const secure = window.location.protocol === "https:";
  const [host, port] = window.location.host.split(":");
  return { host, port: port ?? (secure ? "443" : "80"), secure };
}

let attachedAt = 0;

async function attach(connection: duckdb.AsyncDuckDBConnection, quackToken: string) {
  const accessToken = await getValidAccessToken();
  if (!accessToken) throw new Error("You are signed out.");
  const { host, port, secure } = hostPort();
  const uri = `quack:${host}:${port}`;
  await connection.query(
    `CREATE OR REPLACE SECRET manta (TYPE quack, SCOPE ${sqlText(uri)}, TOKEN ${sqlText(quackToken)}, ` +
      `EXTRA_HTTP_HEADERS MAP {'Authorization': ${sqlText(`Bearer ${accessToken}`)}, ` +
      `'X-Manta-Project': ${sqlText(recordProject())}})`,
  );
  await connection.query("DETACH DATABASE IF EXISTS r");
  await connection.query(
    `ATTACH ${sqlText(uri)} AS r (DISABLE_SSL ${!secure}, HEARTBEAT_TIMEOUT ${HEARTBEAT_TIMEOUT_S})`,
  );
  attachedProject = recordProject();
  attachedAt = Date.now();
}

let quackToken: string | null = null;

// Opens the project's session (starting it if it isn't running), then attaches
// it. The backend replays the registrations it had; the app registers again
// only those it could not.
async function openAndAttach(connection: duckdb.AsyncDuckDBConnection) {
  const opened = await openSession(recordProject());
  quackToken = opened.quack.token;
  await attach(connection, opened.quack.token);
  if (opened.generation > 1 || opened.skipped_registrations.length > 0) {
    for (const listener of restartListeners) listener(opened.skipped_registrations);
  }
}

async function connect(): Promise<duckdb.AsyncDuckDBConnection> {
  const bundle = await duckdb.selectBundle(duckdb.getJsDelivrBundles());
  // A cross-origin worker script can't be started directly; a blob can import it.
  const bootstrap = URL.createObjectURL(
    new Blob([`importScripts(${JSON.stringify(bundle.mainWorker)});`], { type: "text/javascript" }),
  );
  const worker = new Worker(bootstrap);
  URL.revokeObjectURL(bootstrap);

  const db = new duckdb.AsyncDuckDB(new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING), worker);
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
  await db.open({});
  const connection = await db.connect();
  await connection.query("LOAD quack");
  return connection;
}

let connecting: Promise<duckdb.AsyncDuckDBConnection> | null = null;
let attaching: Promise<void> | null = null;

// One DuckDB per page load, shared by every caller; it is attached to the open
// project's session. A failed attempt is forgotten so the next call can retry.
export async function connectRecord(): Promise<duckdb.AsyncDuckDBConnection> {
  connecting ??= connect().catch((error: unknown) => {
    connecting = null;
    throw error;
  });
  const connection = await connecting;
  if (attachedProject !== recordProject()) {
    await attachAgain(connection, true);
  } else if (Date.now() - attachedAt > TOKEN_MAX_AGE_MS && pending === 0) {
    await attachAgain(connection, false);
  }
  return connection;
}

// One attach at a time: callers that arrive meanwhile wait for it. With
// `reopen`, the session is opened (and so started again if it is gone) first.
function attachAgain(connection: duckdb.AsyncDuckDBConnection, reopen: boolean): Promise<void> {
  if (!attaching) {
    setStatus("connecting");
    attaching = (
      reopen || quackToken === null ? openAndAttach(connection) : attach(connection, quackToken)
    )
      .then(() => setStatus("connected"))
      .catch((error: unknown) => {
        setStatus("disconnected");
        throw error;
      })
      .finally(() => {
        attaching = null;
      });
  }
  return attaching;
}

// Restores the link to the session: the browser's DuckDB keeps running and only
// `r` is attached again.
export async function reconnectRecord(): Promise<void> {
  await attachAgain(await connectRecord(), true);
}

// What WebAssembly DuckDB reports when the session is not there (409 from the
// backend, 502 from Caddy), when its connection is gone (the session restarted),
// or when the bearer token expired.
const SESSION_GONE = /Conflict|Bad Gateway|HTTP 502|Invalid connection id|Unauthorized/i;

let pending = 0;

// Arrow values as plain JSON-ish values: BIGINT counts become numbers, lists
// and structs become arrays and objects.
function toPlain(value: unknown): unknown {
  if (typeof value === "bigint") return Number(value);
  if (
    value === null ||
    typeof value !== "object" ||
    value instanceof Date ||
    ArrayBuffer.isView(value)
  )
    return value;
  if (Array.isArray(value)) return value.map(toPlain);
  if (typeof (value as { toJSON?: unknown }).toJSON === "function")
    return toPlain((value as { toJSON: () => unknown }).toJSON());
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, toPlain(item)]));
}

// Runs in the browser's DuckDB; `r.<schema>.<view>` reads the session's views. A
// query the session could not answer because it is gone, or because the token
// expired, is repeated once on a session opened again.
export async function query<T>(sql: string): Promise<T[]> {
  const connection = await connectRecord();
  pending += 1;
  let table;
  try {
    try {
      table = await connection.query(sql);
    } catch (error) {
      if (!SESSION_GONE.test(error instanceof Error ? error.message : String(error))) throw error;
      // Not counted as pending while it attaches again, as that waits for the others.
      pending -= 1;
      try {
        await attachAgain(connection, true);
      } finally {
        pending += 1;
      }
      table = await connection.query(sql);
    }
  } catch (error) {
    if (SESSION_GONE.test(error instanceof Error ? error.message : String(error)))
      setStatus("disconnected");
    throw error;
  } finally {
    pending -= 1;
  }
  setStatus("connected");
  return table.toArray().map((row) => toPlain(row.toJSON()) as T);
}

// Runs entirely in the session, next to the data: for joins and aggregations
// over the attribute views, where only the result should travel.
export function serverQuery<T>(sql: string): Promise<T[]> {
  if (sql.includes("$$")) throw new Error("serverQuery: the SQL may not contain $$");
  return query<T>(`FROM quack_query_by_name('r', $$${sql}$$)`);
}

// The SQL prefix of the registration the app reads, `manta."<name>"`; null
// before a record has loaded. Callers treat it as an opaque key of the shown
// revision.
let catalog: string | null = null;

export function recordCatalog(): string | null {
  return catalog;
}

export function setRecordCatalog(next: string | null): void {
  catalog = next;
}

// A record view, `schema.view`, in the shown revision, as serverQuery reads it.
export function serverName(name: string): string {
  return catalog ? viewName(name, catalog) : name;
}

// A SQL string literal.
export function sqlString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

// A SQL identifier, for view names with spaces ("energy to power ratio").
export function sqlName(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}
