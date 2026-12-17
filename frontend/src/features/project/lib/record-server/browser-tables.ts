// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { browserQuery } from "./client";
import type { RecordHandle } from "./handle";

// Small tables the session computes and the browser's DuckDB keeps, so that many queries share one
// pass over a large attribute. A revision does not change, so neither does a table once it is
// filled. Only the tables of the results read last are kept, as each result adds its own.

/** How many results keep their tables, beside those that a query still reads. */
export const KEPT_RESULTS = 3;

/** Makes of the filled table `name` what its readers read, and returns the names of the tables that leaves. */
export type Prepare = (name: string) => Promise<string[]>;

interface BrowserTable {
  name: string;
  /** What stops the load that fills it; undefined once it is filled. */
  signal: AbortSignal | undefined;
  ready: Promise<string[]>;
}

/** The tables of one revision. */
interface ResultTables {
  readers: number;
  /** The table that answers each SQL. */
  tables: Map<string, BrowserTable>;
  /** Every load that was started, with the names of the tables it leaves. */
  loads: Promise<string[]>[];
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

/** Drops what the loads of a forgotten result leave, once the last of them has ended. */
async function dropTables({ loads }: ResultTables): Promise<void> {
  const ended = await Promise.allSettled(loads);
  const names = ended.flatMap((load) => (load.status === "fulfilled" ? load.value : []));
  for (const name of names) await browserQuery(`DROP TABLE ${name}`);
}

/** Forgets the results that no query reads, except the KEPT_RESULTS read last. */
function dropOldResults(): void {
  const old = [...results].slice(0, -KEPT_RESULTS).filter(([, { readers }]) => readers === 0);
  for (const [key, result] of old) {
    results.delete(key);
    void dropTables(result);
  }
}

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
  prepare: Prepare,
): BrowserTable {
  const name = `browser_table_${++tableCount}`;
  const load = async () => {
    try {
      await handle.fillBrowserTable(name, sql);
      const names = await prepare(name);
      table.signal = undefined;
      return names;
    } catch (error) {
      if (tables.get(sql) === table) tables.delete(sql);
      throw error;
    }
  };
  const table: BrowserTable = { name, signal: handle.signal, ready: Promise.resolve([]) };
  tables.set(sql, table);
  table.ready = load();
  loads.push(table.ready);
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
 * The name of the browser's table of the rows of `sql` for the handle's revision, once it is filled
 * and `prepare`, the same for every reader of `sql`, has made of it what they read. The session
 * computes the table when it is first asked for: readers that ask meanwhile share that load, unless
 * its signal aborted, as it then fails for a reason that is not theirs. One that asks after a load
 * failed starts another. Ask for it inside `readingTables`, or it can be dropped before it is read.
 */
export async function browserTable(
  handle: RecordHandle,
  sql: string,
  prepare: Prepare = async (name) => [name],
): Promise<string> {
  const result = latestResult(handle);
  const table = heldTable(handle, sql) ?? loadTable(handle, result, sql, prepare);
  await table.ready;
  return table.name;
}
