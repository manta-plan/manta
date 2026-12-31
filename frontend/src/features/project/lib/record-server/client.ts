// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import * as duckdb from "@duckdb/duckdb-wasm";
import { getValidAccess } from "../../../auth/session";
import { openSession } from "./api";
import { columnsOf, plainRows } from "./arrow-columns";
import { registrationMissing } from "./missing-registration";

// The one place that knows how the browser reaches a project's datarecord
// session: DuckDB-Wasm in a worker, the Quack extension, and an ATTACH of the
// session as `r`. Everything else asks for rows through a RecordHandle
// (handle.ts), which names the project for query()/serverQuery().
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

// The server drops a link it hasn't heard from within its heartbeat timeout.
// Quack's own heartbeats need a background thread, which single-threaded
// DuckDB-Wasm can't start. A session that was stopped for being idle answers
// the next query with 409, which query() recovers from, so the timeout is long.
const HEARTBEAT_TIMEOUT_S = 3_600;
// The leeway getValidAccessToken (auth/session.ts) refreshes the access token
// within: a secret is replaced once its token is this close to expiring, so
// the new attach really gets a new token.
const TOKEN_LEEWAY_MS = 30_000;

function hostPort(): { host: string; port: string; secure: boolean } {
  const secure = window.location.protocol === "https:";
  const [host, port] = window.location.host.split(":");
  return { host, port: port ?? (secure ? "443" : "80"), secure };
}

/** What `r` is attached to: one project's session, with when the access token in its secret expires. */
interface Attached {
  project: string;
  quackToken: string;
  tokenExpiresAt: number;
}

let attached: Attached | null = null;
/** The attach in flight, with the signal of the load that started it early, if one did. */
let attaching: { project: string; promise: Promise<void>; signal?: AbortSignal } | null = null;
// Queries running on the connection. An attach waits for them, and new ones
// wait for an attach (a readers-writer gate): no query runs between DETACH
// and ATTACH, nor against another project's session.
let running = 0;
const idleWaiters: (() => void)[] = [];

function idle(): Promise<void> {
  return running === 0 ? Promise.resolve() : new Promise((resolve) => idleWaiters.push(resolve));
}

function release() {
  running -= 1;
  if (running === 0) for (const resolve of idleWaiters.splice(0)) resolve();
}

const tokenDue = (expiresAt: number) => Date.now() >= expiresAt - TOKEN_LEEWAY_MS;

async function attach(
  connection: duckdb.AsyncDuckDBConnection,
  project: string,
  quackToken: string,
) {
  const access = await getValidAccess();
  if (!access) throw new Error("You are signed out.");
  const { accessToken, expiresAt: tokenExpiresAt } = access;
  if (tokenDue(tokenExpiresAt))
    throw new Error("The access token was issued to expire within 30 s, too soon to attach.");
  const { host, port, secure } = hostPort();
  const uri = `quack:${host}:${port}`;
  await connection.query(
    `CREATE OR REPLACE SECRET manta (TYPE quack, SCOPE ${sqlString(uri)}, TOKEN ${sqlString(quackToken)}, ` +
      `EXTRA_HTTP_HEADERS MAP {'Authorization': ${sqlString(`Bearer ${accessToken}`)}, ` +
      `'X-Manta-Project': ${sqlString(project)}})`,
  );
  attached = null;
  await connection.query("DETACH DATABASE IF EXISTS r");
  await connection.query(
    `ATTACH ${sqlString(uri)} AS r (DISABLE_SSL ${!secure}, HEARTBEAT_TIMEOUT ${HEARTBEAT_TIMEOUT_S})`,
  );
  attached = { project, quackToken, tokenExpiresAt };
}

// Opens the project's session (starting it if it isn't running), then attaches
// it. A session that started again has no registrations: openSession tells the
// registrations, which forget theirs, and each reader registers again.
async function openAndAttach(
  connection: duckdb.AsyncDuckDBConnection,
  project: string,
  signal?: AbortSignal,
) {
  const opened = await untilAborted(openSession(project), signal);
  await attach(connection, project, opened.quack.token);
}

/**
 * `promise`, or its rejection with the reason of `signal` as soon as `signal` aborts. The work
 * behind `promise` goes on: an open of the session finishes and is joined by the next open.
 */
function untilAborted<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

/**
 * Attaches `project`'s session once the queries running have finished. With
 * the current Quack token, only the secret's access token is replaced and the
 * session kept; if that fails (the session stopped while idle), the session
 * is opened again, once. When `signal` aborts before the attach itself starts,
 * the attach is given up and `r` stays as it was, so the next project's attach
 * need not wait for this one's session to open.
 */
function startAttach(
  connection: duckdb.AsyncDuckDBConnection,
  project: string,
  refreshing: string | null,
  signal?: AbortSignal,
): void {
  const before = status;
  setStatus("connecting");
  const run = async () => {
    await untilAborted(idle(), signal);
    if (refreshing === null) return openAndAttach(connection, project, signal);
    try {
      await attach(connection, project, refreshing);
    } catch (error) {
      console.warn(`Refreshing the token of ${project}'s session failed: opening it again`, error);
      await openAndAttach(connection, project);
    }
  };
  const promise = run()
    .then(
      () => setStatus("connected"),
      (error: unknown) => {
        setStatus(signal?.aborted ? before : "disconnected");
        throw error;
      },
    )
    .finally(() => {
      attaching = null;
    });
  attaching = { project, promise, signal };
}

/** An attach for another project, awaited: its failure is reported to that project's readers. */
function settled(promise: Promise<void>): Promise<void> {
  return promise.catch(() => undefined);
}

/**
 * An attach of the caller's own project, awaited: true once it attached, false when it was given
 * up because the load that started it early was left, so the caller attaches the project itself.
 */
function joined(promise: Promise<void>, signal: AbortSignal | undefined): Promise<boolean> {
  return promise.then(
    () => true,
    (error: unknown) => {
      if (signal?.aborted) return false;
      throw error;
    },
  );
}

/**
 * A slot to run a query on `project`'s session: attaches it first when `r` is
 * another project's, or refreshes the secret when its token is due. When an
 * attach for `project` in flight fails, this caller fails with it.
 */
async function acquire(
  connection: duckdb.AsyncDuckDBConnection,
  project: string,
  signal: AbortSignal | undefined,
): Promise<void> {
  for (;;) {
    signal?.throwIfAborted();
    if (attaching) {
      const { project: target, promise, signal: started } = attaching;
      await (target === project ? joined(promise, started) : settled(promise));
    } else if (attached?.project !== project) {
      startAttach(connection, project, null);
    } else if (tokenDue(attached.tokenExpiresAt)) {
      startAttach(connection, project, attached.quackToken);
    } else {
      running += 1;
      return;
    }
  }
}

/** Opens `project`'s session again and attaches it, or joins an attach of it already in flight. */
async function reopen(connection: duckdb.AsyncDuckDBConnection, project: string): Promise<void> {
  for (;;) {
    if (!attaching) startAttach(connection, project, null);
    const { project: target, promise, signal } = attaching!;
    if (target !== project) await settled(promise);
    else if (await joined(promise, signal)) return;
  }
}

async function connect(): Promise<duckdb.AsyncDuckDBConnection> {
  const bundle = await duckdb.selectBundle(duckdb.getJsDelivrBundles());
  // A cross-origin worker script can't be started directly; a blob can import it.
  const bootstrap = URL.createObjectURL(
    new Blob([`importScripts(${JSON.stringify(bundle.mainWorker)});`], {
      type: "text/javascript",
    }),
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

// One DuckDB per page load, shared by every caller. A failed attempt is
// forgotten so the next call can retry.
function connection(): Promise<duckdb.AsyncDuckDBConnection> {
  connecting ??= connect().catch((error: unknown) => {
    connecting = null;
    throw error;
  });
  return connecting;
}

/**
 * Starts what the first query of `project` waits for, without waiting for it: the project's
 * session, the browser's DuckDB and the attach of the session. A record load calls it before it
 * lists the stores, so the session starts and DuckDB-Wasm loads while the store is read. A failure
 * is left to that first query, which meets it again and reports it. When `signal`, the load's,
 * aborts because another project was opened, the attach is skipped, or given up if it hasn't
 * attached yet, so that project's attach doesn't wait for this one.
 */
export function prepareSession(project: string, signal: AbortSignal): void {
  openSession(project).catch(() => undefined);
  connection()
    .then((db) => {
      if (signal.aborted || attaching || attached?.project === project) return;
      startAttach(db, project, null, signal);
      return settled(attaching!.promise);
    })
    .catch(() => undefined);
}

// Restores the link to the project's session: the browser's DuckDB keeps
// running and only `r` is attached again.
export async function reconnectRecord(project: string): Promise<void> {
  await reopen(await connection(), project);
}

// What WebAssembly DuckDB reports when the session is not there (409 from the
// backend, 502 from Caddy), when its connection is gone (the session restarted),
// or when the bearer token expired.
const SESSION_GONE = /Conflict|Bad Gateway|HTTP 502|Invalid connection id|Unauthorized/i;

// What the session reports for a read of a registration it does not hold: the
// session started again, or another client's did, since it was registered.
const MISSING_REGISTRATION = /Catalog Error: .*schema "(?:manta\.)?([vd][0-9a-f]{20}[0-9a-f-]*)/;

const missingRegistration = (error: unknown) => MISSING_REGISTRATION.exec(messageOf(error))?.[1];

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const isSessionGone = (error: unknown) => SESSION_GONE.test(messageOf(error));

const isRetryable = (error: unknown) =>
  isSessionGone(error) || missingRegistration(error) !== undefined;

async function runOn(
  connection: duckdb.AsyncDuckDBConnection,
  project: string,
  sql: string,
  signal: AbortSignal | undefined,
) {
  await acquire(connection, project, signal);
  try {
    return await connection.query(sql);
  } finally {
    release();
  }
}

// Runs in the browser's DuckDB on `project`'s session; `r.<schema>.<view>`
// reads the session's views. `prepare` runs before each attempt: it registers
// what the query reads. A query the session could not answer because it is
// gone, because the token expired, or because a registration it reads is
// missing, is repeated once on a session opened again, after `prepare` ran
// again; a registration it names as missing is forgotten first, so `prepare` makes it again. Once `signal` aborts, the query fails before it waits for or starts
// an attach.
export async function query<T>(
  project: string,
  sql: string,
  signal?: AbortSignal,
  prepare?: () => Promise<unknown>,
): Promise<T[]> {
  const db = await connection();
  const attempt = async () => {
    signal?.throwIfAborted();
    await prepare?.();
    return runOn(db, project, sql, signal);
  };
  let table;
  try {
    try {
      table = await attempt();
    } catch (error) {
      if (!isRetryable(error)) throw error;
      signal?.throwIfAborted();
      const missing = missingRegistration(error);
      if (missing) registrationMissing(project, missing);
      await reopen(db, project);
      table = await attempt();
    }
  } catch (error) {
    if (isSessionGone(error)) setStatus("disconnected");
    throw error;
  }
  setStatus("connected");
  return plainRows<T>(table);
}

/** A read of `sql` that runs entirely in the session. */
function inSession(sql: string): string {
  if (sql.includes("$$")) throw new Error("serverQuery: the SQL may not contain $$");
  return `FROM quack_query_by_name('r', $$${sql}$$)`;
}

// Runs entirely in the session, next to the data: for joins and aggregations
// over the attribute views, where only the result should travel.
export function serverQuery<T>(
  project: string,
  sql: string,
  signal?: AbortSignal,
  prepare?: () => Promise<unknown>,
): Promise<T[]> {
  return query<T>(project, inSession(sql), signal, prepare);
}

/** Stores the rows of `sql`, run entirely in the session, as the table `name` of the browser's DuckDB. */
export async function fillBrowserTable(
  project: string,
  name: string,
  sql: string,
  signal?: AbortSignal,
  prepare?: () => Promise<unknown>,
): Promise<void> {
  await query(project, `CREATE OR REPLACE TABLE ${name} AS ${inSession(sql)}`, signal, prepare);
}

/** Rows of `sql` over the browser's own tables: it needs no session, and waits for none. */
export async function browserQuery<T>(sql: string): Promise<T[]> {
  return plainRows<T>(await (await connection()).query(sql));
}

/** Like browserQuery, by column: many numbers read faster from a few arrays than from an object per row. */
export async function browserColumns(sql: string): Promise<Map<string, ArrayLike<unknown>>> {
  return columnsOf(await (await connection()).query(sql));
}

// A SQL string literal.
export function sqlString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

// A SQL identifier, for view names with spaces ("energy to power ratio").
export function sqlName(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}
