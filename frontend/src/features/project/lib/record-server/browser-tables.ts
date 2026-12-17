// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { RecordHandle } from "./handle";

// Small tables the session computes and the browser's DuckDB keeps until the page is reloaded, so
// that many queries share one pass over a large attribute. A revision does not change, so neither
// does a table once it is filled.

interface BrowserTable {
  name: string;
  /** What stops the load that fills it; undefined once it is filled. */
  signal: AbortSignal | undefined;
  ready: Promise<void>;
}

const tables = new Map<string, BrowserTable>();
let tableCount = 0;

function loadTable(
  handle: RecordHandle,
  key: string,
  sql: string,
  prepare: (name: string) => Promise<void>,
): BrowserTable {
  const name = `browser_table_${++tableCount}`;
  const load = async () => {
    try {
      await handle.fillBrowserTable(name, sql);
      await prepare(name);
      table.signal = undefined;
    } catch (error) {
      if (tables.get(key) === table) tables.delete(key);
      throw error;
    }
  };
  const table: BrowserTable = { name, signal: handle.signal, ready: Promise.resolve() };
  tables.set(key, table);
  table.ready = load();
  return table;
}

/**
 * The name of the browser's table of the rows of `sql` for the handle's revision, once it is filled
 * and `prepare`, the same for every reader of `sql`, has made of it what they read. The session
 * computes the table when it is first asked for: readers that ask meanwhile share that load, unless
 * its signal aborted, as it then fails for a reason that is not theirs. One that asks after a load
 * failed starts another.
 */
export async function browserTable(
  handle: RecordHandle,
  sql: string,
  prepare: (name: string) => Promise<void> = async () => {},
): Promise<string> {
  const key = `${handle.project}\n${handle.revision}\n${sql}`;
  const held = tables.get(key);
  const table = held && !held.signal?.aborted ? held : loadTable(handle, key, sql, prepare);
  await table.ready;
  return table.name;
}
