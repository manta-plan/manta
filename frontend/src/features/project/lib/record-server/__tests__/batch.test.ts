// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, describe, expect, it } from "vitest";
import { duckdb, openDuckDb } from "../../../../analyse/lib/fake-record";
import { combinedSql, splitRows } from "../batch";

beforeAll(openDuckDb);

/** Each of `sqls` answered in one combined statement on a real DuckDB-Wasm. */
const combined = (sqls: string[]) =>
  splitRows(duckdb.run(combinedSql(sqls)) as Record<string, unknown>[], sqls.length);

describe("combinedSql", () => {
  it("answers each query with the rows it gives alone, whatever its columns are called", () => {
    const sqls = [
      "SELECT 1356998400000.0 AS t, 2.5 AS w",
      "SELECT 1 AS r, 2 AS n, 3 AS q0, 4 AS manta_order",
      "SELECT 'x' AS t;",
    ];
    expect(combined(sqls), "a column t is not read as the row").toEqual(
      sqls.map((sql) => duckdb.run(sql)),
    );
  });

  it("keeps the type of each value, as a query that goes alone does", () => {
    const sql = `SELECT TIMESTAMP '2013-01-01 00:00:00' AS timestep, DATE '2013-01-02' AS day,
      42::BIGINT AS count, [1, 2] AS list, {'a': 1} AS struct, NULL::DOUBLE AS missing,
      'NaN'::DOUBLE AS nan, 'inf'::DOUBLE AS inf`;
    const [rows] = combined([sql]);
    expect(rows, "a time is a number of milliseconds, not text").toEqual(duckdb.run(sql));
    expect(rows[0]).toMatchObject({ timestep: 1356998400000, count: 42 });
  });

  it("collects each query's rows in the order the query returns them", () => {
    const sql = "SELECT i FROM range(5000) r(i) ORDER BY i DESC";
    expect(combined([sql, sql])).toEqual([duckdb.run(sql), duckdb.run(sql)]);
  });

  it("gives a query with no rows none, and ends no subquery early at a comment", () => {
    expect(combined(["SELECT 1 AS a WHERE false", "SELECT 1 AS a -- last"])).toEqual([
      [],
      [{ a: 1 }],
    ]);
  });
});

describe("splitRows", () => {
  it("fails when a query has no answer", () => {
    expect(() => splitRows([{ q0: [] }], 2)).toThrow("answered no query 1");
    expect(() => splitRows([], 1)).toThrow("answered no query 0");
  });
});
