// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from "vitest";
import { QUERIES_PER_REQUEST, RecordHandle } from "./handle";

const client = vi.hoisted(() => ({ serverQuery: vi.fn() }));
vi.mock("./client", async (original) => ({
  ...(await original<object>()),
  serverQuery: client.serverQuery,
}));

const registrations = vi.hoisted(() => ({ registerView: vi.fn(), registerDiff: vi.fn() }));
vi.mock("./registrations", async (original) => ({
  ...(await original<object>()),
  ...registrations,
}));

/** The queries a request to the session carried: one for a lone query, several for a combined one. */
function queriesIn(sql: string): string[] {
  const combined = [
    ...sql.matchAll(/ AS manta_order, manta_row FROM \(\n([\s\S]*?)\n\) manta_row\)/g),
  ];
  return combined.length > 0 ? combined.map((found) => found[1]) : [sql];
}

/** What the session answers: the rows `[{ sql }]` for each query a request carried. */
async function answer(_project: string, sql: string) {
  const queries = queriesIn(sql);
  if (queries.length === 1 && queries[0] === sql) return [{ sql }];
  return [Object.fromEntries(queries.map((query, q) => [`q${q}`, [{ sql: query }]]))];
}

const requests = () => client.serverQuery.mock.calls.map(([, sql]) => queriesIn(sql as string));

const record = new RecordHandle("project", "store", "base", new Map());

beforeEach(() => {
  client.serverQuery.mockReset().mockImplementation(answer);
  registrations.registerView.mockResolvedValue({});
});

describe("the queries of a revision", () => {
  it("asked in one turn by readers with handles of their own go in one request", async () => {
    const answers = await Promise.all(
      ["SELECT 1", "SELECT 2", "SELECT 3"].map((sql) =>
        record.withRevision("shared").serverQuery(sql),
      ),
    );
    expect(requests(), "the three went together").toEqual([["SELECT 1", "SELECT 2", "SELECT 3"]]);
    expect(answers, "each got its own rows").toEqual([
      [{ sql: "SELECT 1" }],
      [{ sql: "SELECT 2" }],
      [{ sql: "SELECT 3" }],
    ]);
  });

  it("go alone when a query is the only one asked in its turn", async () => {
    await record.withRevision("alone").serverQuery("SELECT 1");
    expect(client.serverQuery.mock.calls[0][1], "not wrapped in a combined statement").toBe(
      "SELECT 1",
    );
  });

  it("go in requests of their own for two revisions or two stop signals", async () => {
    const other = record.withSignal(new AbortController().signal);
    await Promise.all([
      record.withRevision("first").serverQuery("SELECT 1"),
      record.withRevision("first").serverQuery("SELECT 2"),
      record.withRevision("second").serverQuery("SELECT 3"),
      other.withRevision("first").serverQuery("SELECT 4"),
    ]);
    expect(requests()).toEqual([["SELECT 1", "SELECT 2"], ["SELECT 3"], ["SELECT 4"]]);
  });

  it("go at most QUERIES_PER_REQUEST in one request, so the first figures need not wait for all", async () => {
    const sqls = Array.from({ length: QUERIES_PER_REQUEST + 2 }, (_, index) => `SELECT ${index}`);
    await Promise.all(sqls.map((sql) => record.withRevision("many").serverQuery(sql)));
    expect(requests().map((queries) => queries.length)).toEqual([QUERIES_PER_REQUEST, 2]);
  });
});
