// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from "vitest";
import { openedSession, session, stubBrowser } from "./fake-session";

vi.mock("../api", () => ({
  onSessionOpened: () => () => {},
  openSession: async (project: string) => openedSession(project, 1),
  putRegistration: async () => ({}),
}));
vi.mock("@duckdb/duckdb-wasm", async () => (await import("./fake-session")).duckdb);
vi.mock("../../../../auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../auth/session")>()),
  getValidAccess: async () => (await import("./fake-session")).access(),
}));

import { clearSession } from "../../../../auth/session";
import { browserTable, KEPT_RESULTS, readingTables, type Prepare } from "../browser-tables";
import { browserQuery } from "../client";
import { RecordHandle } from "../handle";

stubBrowser();

/** The browser's tables by name, as the statements that ran left them: each holds the SQL that filled it. */
const tables = new Map<string, string>();
const loads: string[] = [];
let failure: string | null = null;

beforeEach(() => {
  tables.clear();
  loads.length = 0;
  failure = null;
  session.rows = (sql) => {
    const [, created, rows] =
      sql.match(/^CREATE OR REPLACE TABLE ([\w.]+) AS .*\$\$(.*)\$\$/) ?? [];
    if (created) {
      loads.push(rows);
      if (failure) throw new Error(failure);
      tables.set(created, rows);
    }
    const [, dropped] = sql.match(/^DROP SCHEMA IF EXISTS (\w+) CASCADE$/) ?? [];
    for (const name of tables.keys()) if (name.startsWith(`${dropped}.`)) tables.delete(name);
    const [, read] = sql.match(/^FROM ([\w.]+)$/) ?? [];
    if (!read) return [];
    if (!tables.has(read)) throw new Error(`Catalog Error: ${read} does not exist`);
    return [{ rows: tables.get(read) }];
  };
});

let revisions = 0;
const record = (signal?: AbortSignal) =>
  new RecordHandle("project", "store", `r${revisions}`, new Map(), signal);
const read = (sql: string, handle = record(), prepare?: Prepare) =>
  readingTables(handle, async () =>
    browserQuery<{ rows: string }>(`FROM ${await browserTable(handle, sql, prepare)}.rows`),
  );
/** Reads a table of as many other results as keep theirs. */
const readOthers = async () => {
  for (let index = 0; index < KEPT_RESULTS; index++)
    await read("other", record().withRevision(`r${revisions}-other-${index}`));
};

beforeEach(() => {
  revisions += 1;
});

describe("a table of the browser", () => {
  it("is loaded once for readers that ask together or later", async () => {
    await Promise.all([read("year"), read("year"), read("year")]);
    await read("year");

    expect(loads).toEqual(["year"]);
  });

  it("is kept for each revision", async () => {
    const other = record().withRevision("other");
    await read("year");
    await read("year", other);
    await read("year");

    expect(loads, "one load for each revision").toHaveLength(2);
  });

  it("that failed to load fails its readers, and is loaded again for the next", async () => {
    failure = "Out of Memory Error";
    const failed = await Promise.allSettled([read("year"), read("year")]);
    failure = null;

    expect(failed.map(({ status }) => status)).toEqual(["rejected", "rejected"]);
    await expect(read("year")).resolves.toEqual([{ rows: "year" }]);
    expect(loads, "one load failed for both, one succeeded").toHaveLength(2);
  });

  it("is prepared once, before its readers get it, and loaded again if that failed", async () => {
    const prepare = vi.fn(async (schema: string) => {
      tables.set(`${schema}.rows`, "prepared");
    });
    prepare.mockImplementationOnce(async (schema) => {
      tables.set(`${schema}.steps`, "half prepared");
      throw new Error("Out of Memory Error");
    });

    await expect(read("year", record(), prepare)).rejects.toThrow("Out of Memory Error");
    expect([...tables.keys()], "nothing is left of the failed load").toEqual([]);
    const rows = [{ rows: "prepared" }];
    await expect(Promise.all([1, 2].map(() => read("year", record(), prepare)))).resolves.toEqual([
      rows,
      rows,
    ]);
    expect(prepare, "once for the failed load, once for both readers").toHaveBeenCalledTimes(2);
  });

  it("is loaded anew when the load under way belongs to a record load that was aborted", async () => {
    const aborted = new AbortController();
    const stale = read("year", record(aborted.signal));
    aborted.abort();

    const fresh = read("year");

    await expect(stale).rejects.toThrow(/abort/i);
    await expect(fresh).resolves.toEqual([{ rows: "year" }]);
  });

  it("is dropped with all it was made into once enough other results were read, and loaded again when asked for", async () => {
    const prepare = async (schema: string) => {
      tables.set(`${schema}.steps`, "prepared");
    };
    await read("year", record(), prepare);
    await readOthers();

    await vi.waitFor(() => expect([...tables.values()]).toEqual(Array(KEPT_RESULTS).fill("other")));
    await expect(read("year")).resolves.toEqual([{ rows: "year" }]);
  });

  it("is kept while its result is among those read last", async () => {
    await read("year");
    await readOthers();
    await read("year");
    loads.length = 0;
    await read("other", record().withRevision(`r${revisions}-other-${KEPT_RESULTS - 1}`));
    await read("year");

    expect(loads).toEqual([]);
  });

  it("is not dropped while a query still reads it", async () => {
    const rows = await readingTables(record(), async () => {
      const schema = await browserTable(record(), "year");
      await readOthers();
      return browserQuery(`FROM ${schema}.rows`);
    });

    expect(rows).toEqual([{ rows: "year" }]);
  });

  it("is dropped once the user signs out, and loaded again for the next one", async () => {
    await read("year");
    clearSession();
    await vi.waitFor(() => expect([...tables]).toEqual([]));
    await read("year");

    expect(loads).toEqual(["year", "year"]);
  });
});
