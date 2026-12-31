// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";
import { coalescer } from "../coalesce";

const rowsOf = (sql: string) => [{ sql }];

describe("coalescer", () => {
  it("answers the queries asked in one turn with one request, each with its own rows", async () => {
    const many = vi.fn(async (sqls: string[]) => sqls.map(rowsOf));
    const one = vi.fn(async (sql: string) => rowsOf(sql));
    const { ask } = coalescer(many, one);
    const answers = await Promise.all([ask("a"), ask("b"), ask("c")]);
    expect(answers).toEqual([rowsOf("a"), rowsOf("b"), rowsOf("c")]);
    expect(many, "the three share one request").toHaveBeenCalledTimes(1);
    expect(many).toHaveBeenCalledWith(["a", "b", "c"]);
    expect(one).not.toHaveBeenCalled();
  });

  it("sends at most `limit` queries in one request, and the rest in more", async () => {
    const many = vi.fn(async (sqls: string[]) => sqls.map(rowsOf));
    const one = vi.fn(async (sql: string) => rowsOf(sql));
    const { ask } = coalescer(many, one, () => {}, 2);
    const answers = await Promise.all(["a", "b", "c", "d", "e"].map(ask));
    expect(answers, "each still gets its own rows").toEqual(["a", "b", "c", "d", "e"].map(rowsOf));
    expect(many.mock.calls.map(([sqls]) => sqls)).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
    expect(one, "the fifth went alone").toHaveBeenCalledWith("e");
  });

  it("asks a lone query on its own, not as a combined statement", async () => {
    const many = vi.fn(async (sqls: string[]) => sqls.map(rowsOf));
    const one = vi.fn(async (sql: string) => rowsOf(sql));
    expect(await coalescer(many, one).ask("a")).toEqual(rowsOf("a"));
    expect(many).not.toHaveBeenCalled();
    expect(one).toHaveBeenCalledWith("a");
  });

  it("starts a request of its own for a query asked after the first went out", async () => {
    const many = vi.fn(async (sqls: string[]) => sqls.map(rowsOf));
    const one = vi.fn(async (sql: string) => rowsOf(sql));
    const { ask } = coalescer(many, one);
    await Promise.all([ask("a"), ask("b")]);
    await ask("c");
    expect(many).toHaveBeenCalledTimes(1);
    expect(one).toHaveBeenCalledWith("c");
  });

  it("asks each on its own when the combined request fails, so only the bad one fails", async () => {
    const many = vi.fn(async () => {
      throw new Error("combined failed");
    });
    const one = vi.fn(async (sql: string) => {
      if (sql === "bad") throw new Error("bad query");
      return rowsOf(sql);
    });
    const { ask } = coalescer(many, one);
    const results = await Promise.allSettled([ask("a"), ask("bad"), ask("c")]);
    expect(results.map((result) => result.status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
    expect(one, "each was asked again alone").toHaveBeenCalledTimes(3);
  });

  it("rejects an ask whose query throws at once, and keeps answering the others", async () => {
    const many = vi.fn(async () => {
      throw new Error("combined failed");
    });
    const one = vi.fn((sql: string): Promise<unknown[]> => {
      if (sql === "bad") throw new Error("refused before any request");
      return Promise.resolve(rowsOf(sql));
    });
    const { ask } = coalescer(many, one);
    const together = await Promise.allSettled([ask("a"), ask("bad"), ask("c")]);
    expect(
      together.map((result) => result.status),
      "the throwing query rejects and the others settle",
    ).toEqual(["fulfilled", "rejected", "fulfilled"]);
    const [lone] = await Promise.allSettled([ask("bad")]);
    expect(lone.status, "a lone query that throws rejects too").toBe("rejected");
  });

  it("says when it is idle after a request, not while another ask is waiting", async () => {
    const onIdle = vi.fn();
    const { ask } = coalescer(
      async (sqls) => sqls.map(rowsOf),
      async (sql) => rowsOf(sql),
      onIdle,
    );
    const later = () => new Promise((resolve) => setTimeout(resolve, 0));
    await Promise.all([ask("a"), ask("b")]);
    await later();
    expect(onIdle).toHaveBeenCalledTimes(1);
    await ask("c");
    await later();
    expect(onIdle, "idle again after the next request").toHaveBeenCalledTimes(2);
  });
});
