// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";
import { coalescer } from "./coalesce";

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
});
