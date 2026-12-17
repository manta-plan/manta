// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { onSignOut } from "../../../auth/session";
import { browserQuery } from "./client";
import type { RecordHandle } from "./handle";

// Small tables the session computes and the browser's DuckDB keeps, so that many queries share one
// pass over a large attribute. A revision does not change, so neither does a table once it is
// filled. Each table is in a schema of its own, so that dropping the schema removes all that a load
// made. Only the tables of the results read last are kept, as each result adds its own, and none once
// the user signs out, as the next one may not see the project.

/** How many results keep their tables, beside those that a query still reads. */
export const KEPT_RESULTS = 3;

/** Makes of the filled table `rows` in `schema` what its readers read, in the same schema. */
export type Prepare = (schema: string) => Promise<void>;

interface BrowserTable {
  schema: string;
  /** What stops the load that fills it; undefined once it is filled. */
  signal: AbortSignal | undefined;
  ready: Promise<void>;
}

/** The tables of one revision. */
interface ResultTables {
  readers: number;
  /** The table that answers each SQL. */
  tables: Map<string, BrowserTable>;
  /** Every load that was started, with the schema it fills. */
  loads: BrowserTable[];
}

/** The results that have tables, the one read last at the end. */
const results = new Map<string, ResultTables>();
let tableCount = 0;

const resultKey = (handle: RecordHandle) => `${handle.project}\n${handle.revision}`;

/** The tables of the handle's revision, which counts as the one read last from now on. */
function latestResult(handle: RecordHandle): ResultTables {
  const key = resultKey(handle);
  const result = results.get(key) ?? { readers: 0, tables: new Map(), loads: [] };
  results.delete(key);
  results.set(key, result);
  return result;
}

const dropSchema = (schema: string) => browserQuery(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);

/** Drops what the loads of a forgotten result made, once the last of them has ended. */
async function dropTables({ loads }: ResultTables): Promise<void> {
  await Promise.allSettled(loads.map(({ ready }) => ready));
  for (const { schema } of loads) await dropSchema(schema);
}

/** Forgets the results that no query reads, except the KEPT_RESULTS read last. */
function dropOldResults(): void {
  const old = [...results].slice(0, -KEPT_RESULTS).filter(([, { readers }]) => readers === 0);
  for (const [key, result] of old) {
    results.delete(key);
    void dropTables(result);
  }
}

onSignOut(() => {
  for (const result of results.values()) void dropTables(result);
  results.clear();
});

/** Runs `read`, which may read the browser's tables of the handle's revision: none is dropped before it ends. */
export async function readingTables<T>(handle: RecordHandle, read: () => Promise<T>): Promise<T> {
  const result = latestResult(handle);
  result.readers += 1;
  try {
    return await read();
  } finally {
    result.readers -= 1;
    dropOldResults();
  }
}

function loadTable(
  handle: RecordHandle,
  { tables, loads }: ResultTables,
  sql: string,
  prepare?: Prepare,
): BrowserTable {
  const schema = `browser_table_${++tableCount}`;
  const load = async () => {
    try {
      await browserQuery(`CREATE SCHEMA ${schema}`);
      await handle.fillBrowserTable(`${schema}.rows`, sql);
      await prepare?.(schema);
      table.signal = undefined;
    } catch (error) {
      if (tables.get(sql) === table) tables.delete(sql);
      await dropSchema(schema);
      throw error;
    }
  };
  const table: BrowserTable = { schema, signal: handle.signal, ready: Promise.resolve() };
  tables.set(sql, table);
  table.ready = load();
  loads.push(table);
  return table;
}

/** The table of the rows of `sql` that the browser has or is loading, unless that load was aborted. */
function heldTable(handle: RecordHandle, sql: string): BrowserTable | undefined {
  const held = results.get(resultKey(handle))?.tables.get(sql);
  return held?.signal?.aborted ? undefined : held;
}

/** Whether `browserTable` would answer without starting a load. */
export const hasBrowserTable = (handle: RecordHandle, sql: string): boolean =>
  heldTable(handle, sql) !== undefined;

/**
 * The schema with the browser's table `rows` of the rows of `sql` for the handle's revision, once it is filled
 * and `prepare`, the same for every reader of `sql`, has made of it what they read. The session
 * computes the table when it is first asked for: readers that ask meanwhile share that load, unless
 * its signal aborted, as it then fails for a reason that is not theirs. One that asks after a load
 * failed starts another. Ask for it inside `readingTables`, or it can be dropped before it is read.
 */
export async function browserTable(
  handle: RecordHandle,
  sql: string,
  prepare?: Prepare,
): Promise<string> {
  const result = latestResult(handle);
  const table = heldTable(handle, sql) ?? loadTable(handle, result, sql, prepare);
  await table.ready;
  return table.schema;
}
