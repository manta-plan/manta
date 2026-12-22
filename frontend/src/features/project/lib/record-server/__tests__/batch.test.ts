// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { combinedSql, splitRows } from "../batch";

describe("combinedSql", () => {
  it("answers each query in a row of its own, numbered in order", () => {
    const sql = combinedSql(["SELECT 1 AS a;", "FROM t ORDER BY x"]);
    expect(sql).toContain("SELECT 0 AS q");
    expect(sql).toContain("SELECT 1 AS q");
    expect(sql.match(/UNION ALL/g), "one UNION ALL between two queries").toHaveLength(1);
    expect(sql, "a trailing semicolon would end the subquery early").not.toContain(";");
  });

  it("collects each query's rows in the order the query returns them", () => {
    const sql = combinedSql(["FROM t ORDER BY x", "FROM u"]);
    expect(
      sql.match(/row_number\(\) OVER \(\) AS n/g),
      "each query's rows are numbered",
    ).toHaveLength(2);
    expect(
      sql.match(/list\(r ORDER BY n\)/g),
      "and collected by their number, which several threads would not keep otherwise",
    ).toHaveLength(2);
  });
});

describe("splitRows", () => {
  it("gives each query its rows, whatever order the result came in", () => {
    const result = [
      { q: 1, rows: '[{"b":2}]' },
      { q: 0, rows: '[{"a":1},{"a":3}]' },
    ];
    expect(splitRows(result, 2)).toEqual([[{ a: 1 }, { a: 3 }], [{ b: 2 }]]);
  });

  it("reads a query numbered as a bigint-turned-number", () => {
    expect(splitRows([{ q: Number(0n), rows: "[]" }], 1)).toEqual([[]]);
  });

  it("fails when a query has no answer", () => {
    expect(() => splitRows([{ q: 0, rows: "[]" }], 2)).toThrow("answered no query 1");
  });
});
