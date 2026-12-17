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

import { browserTable } from "../browser-tables";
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
    const [, created, rows] = sql.match(/^CREATE OR REPLACE TABLE "(\w+)" AS .*\$\$(.*)\$\$/) ?? [];
    if (created) {
      loads.push(rows);
      if (failure) throw new Error(failure);
      tables.set(created, rows);
    }
    const [, read] = sql.match(/^FROM (\w+)$/) ?? [];
    if (!read) return [];
    if (!tables.has(read)) throw new Error(`Catalog Error: ${read} does not exist`);
    return [{ rows: tables.get(read) }];
  };
});

let revisions = 0;
const record = (signal?: AbortSignal) =>
  new RecordHandle("project", "store", `r${revisions}`, new Map(), signal);
const read = async (sql: string, handle = record(), prepare?: (name: string) => Promise<void>) =>
  browserQuery<{ rows: string }>(`FROM ${await browserTable(handle, sql, prepare)}`);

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
    const prepare = vi.fn(async (name: string) => void tables.set(name, "prepared"));
    prepare.mockRejectedValueOnce(new Error("Out of Memory Error"));

    await expect(read("year", record(), prepare)).rejects.toThrow("Out of Memory Error");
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
});
