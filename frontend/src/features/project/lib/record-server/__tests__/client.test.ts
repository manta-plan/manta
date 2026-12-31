// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deferred, openedSession, session, settle, stubBrowser } from "./fake-session";

const openSession = vi.hoisted(() => vi.fn());
vi.mock("../api", () => ({ openSession }));
vi.mock("@duckdb/duckdb-wasm", async () => (await import("./fake-session")).duckdb);
vi.mock("../../../../auth/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../auth/session")>()),
  getValidAccess: async () => (await import("./fake-session")).access(),
}));

import { connectionStatus, prepareSession, query } from "../client";

stubBrowser();

const opens = new Map<string, number>();

beforeEach(() => {
  opens.clear();
  session.queries.length = 0;
  session.attaches.length = 0;
  session.refuseAttach = () => null;
  session.rows = () => [];
  openSession.mockReset();
  openSession.mockImplementation(async (project: string) => {
    opens.set(project, (opens.get(project) ?? 0) + 1);
    return openedSession(project, opens.get(project)!);
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the session client", () => {
  it("runs each query on its own project's session, attaching one project at a time", async () => {
    const opening = deferred<void>();
    const open = openSession.getMockImplementation()!;
    openSession.mockImplementation(async (project: string) => {
      if (project === "a") await opening.promise;
      return open(project);
    });
    const reads = [
      query("a", "SELECT 'a' AS first"),
      query("b", "SELECT 'b' AS first"),
      query("a", "SELECT 'a' AS second"),
      query("b", "SELECT 'b' AS second"),
    ];
    await settle();
    opening.resolve();
    await Promise.all(reads);

    expect(session.queries).toHaveLength(4);
    for (const { sql, attached } of session.queries)
      expect(
        attached,
        `${sql} runs on its own project's session, never between DETACH and ATTACH`,
      ).toBe(sql.match(/'(\w)'/)![1]);
    for (const { token, project } of session.attaches)
      expect(token, "a secret's token and project header come from one project").toMatch(
        new RegExp(`^quack-${project}-`),
      );
  });

  it("fails a query whose load was aborted instead of attaching its project again", async () => {
    await query("d", "SELECT 'd' AS first");
    const stale = new AbortController();
    const read = query("e", "SELECT 'e' AS first");
    stale.abort();
    await expect(query("d", "SELECT 'd' AS second", stale.signal)).rejects.toThrow(/abort/i);
    await read;

    expect(
      session.attaches.map((secret) => secret.project),
      "the stale project is not attached again",
    ).toEqual(["d", "e"]);
    expect(session.queries.map(({ sql }) => sql)).toEqual([
      "SELECT 'd' AS first",
      "SELECT 'e' AS first",
    ]);
  });

  it("opens the session again when refreshing the token fails, and the query succeeds", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    session.rows = (sql) => (sql.includes("'c'") ? [{ n: 1 }] : []);
    await query("c", "SELECT 'c' AS project");
    vi.setSystemTime(Date.now() + 290_000);
    session.refuseAttach = () =>
      session.secret?.token === "quack-c-1" ? "HTTP 409 Conflict: the session stopped" : null;

    await expect(query("c", "SELECT 'c' AS project")).resolves.toEqual([{ n: 1 }]);

    expect(openSession, "opened once, then again after the refresh failed").toHaveBeenCalledTimes(
      2,
    );
    expect(session.attaches.map((secret) => secret.token)).toEqual(["quack-c-1", "quack-c-2"]);
    expect(session.queries.at(-1)).toEqual({ sql: "SELECT 'c' AS project", attached: "c" });
  });

  it("attaches a prepared session before the first query, which then runs without attaching again", async () => {
    prepareSession("f", new AbortController().signal);
    await settle();
    expect(
      session.attaches.map((secret) => secret.project),
      "attached before any query",
    ).toEqual(["f"]);

    await query("f", "SELECT 'f' AS first");

    expect(session.attaches.map((secret) => secret.project)).toEqual(["f"]);
    expect(session.queries).toEqual([{ sql: "SELECT 'f' AS first", attached: "f" }]);
  });

  it("leaves a failed preparation to the first query, which opens the session again", async () => {
    openSession.mockRejectedValueOnce(new Error("HTTP 503: the session did not become healthy"));
    openSession.mockRejectedValueOnce(new Error("HTTP 503: the session did not become healthy"));
    prepareSession("g", new AbortController().signal);
    await settle();
    expect(session.attaches, "nothing attached after the failed open").toEqual([]);

    await query("g", "SELECT 'g' AS first");

    expect(session.queries).toEqual([{ sql: "SELECT 'g' AS first", attached: "g" }]);
  });

  it("gives up a prepared attach when its load is left, so another project's query need not wait for that session", async () => {
    await query("k", "SELECT 'k' AS before");
    const opening = deferred<void>();
    const open = openSession.getMockImplementation()!;
    openSession.mockImplementation(async (project: string) => {
      if (project === "h") await opening.promise;
      return open(project);
    });
    const load = new AbortController();
    prepareSession("h", load.signal);
    await settle();
    load.abort();

    await expect(query("i", "SELECT 'i' AS first")).resolves.toEqual([]);

    expect(
      session.attaches.map((secret) => secret.project),
      "h's session never opened, so only i was attached after k",
    ).toEqual(["k", "i"]);
    expect(connectionStatus()).toBe("connected");
    opening.resolve();
  });

  it("attaches the project again for its own query when the load that prepared it was left", async () => {
    const opening = deferred<void>();
    const open = openSession.getMockImplementation()!;
    openSession.mockImplementation(async (project: string) => {
      if (project === "j") await opening.promise;
      return open(project);
    });
    const load = new AbortController();
    prepareSession("j", load.signal);
    await settle();
    const read = query("j", "SELECT 'j' AS first");
    await settle();
    load.abort();
    opening.resolve();

    await expect(read, "the query outlives the load that prepared its session").resolves.toEqual(
      [],
    );
    expect(session.queries.at(-1)).toEqual({ sql: "SELECT 'j' AS first", attached: "j" });
  });

  it("skips the attach when the load was left before DuckDB-Wasm was ready", async () => {
    const before = session.attaches.length;
    const load = new AbortController();
    load.abort();
    prepareSession("l", load.signal);
    await settle();

    expect(session.attaches.length, "nothing attached for a load already left").toBe(before);
  });
});
