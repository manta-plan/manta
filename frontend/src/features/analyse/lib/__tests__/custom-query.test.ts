// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  defaultQuery,
  parseQuerySql,
  querySql,
  readElementSql,
  type CustomQuery,
} from "../custom-query";
import { queryTableInfo } from "../record-result-source";
import { BUILT_IN_QUERIES } from "../result-queries";
import type { ResultTableInfo } from "../result-source";

const table: ResultTableInfo = {
  name: "supply",
  label: "Supply",
  description: "",
  unit: "TWh",
  valueLabel: "Supply",
  columns: ["carrier", "bus", "snapshot"],
  kind: "energy",
  builtIn: true,
  defaultAggregate: "sum",
};

const queryWith = (values: string[]): CustomQuery => ({
  table: "supply",
  aggregate: "sum",
  groupBy: ["carrier"],
  where: [{ column: "bus", values }],
  orderBy: null,
  limit: null,
});

describe("the week and country placeholders", () => {
  it.each([
    ["week", "snapshot"],
    ["countries", "country"],
  ])("read back {{%s}} on the %s column", (placeholder, column) => {
    const sql = `SELECT carrier, SUM(value) AS value\nFROM power_balance\nWHERE ${column} IN {{${placeholder}}}\nGROUP BY carrier`;
    const parsed = parseQuerySql(sql, [
      { ...table, name: "power_balance", columns: ["carrier", "snapshot", "country"] },
    ]);
    expect(parsed).toMatchObject({ ok: true, query: { where: [{ column, placeholder }] } });
    expect(querySql((parsed as { ok: true; query: CustomQuery }).query)).toBe(sql);
  });

  it.each([
    ["bus IN {{buses}}", true],
    ["bus IN ('L1')", false],
    ["snapshot IN {{week}}", false],
  ])("take %s without its column only where the table follows places inside: %s", (clause, ok) => {
    const shares = { ...table, columns: ["period"], followsPlacesInside: true };
    const sql = `SELECT AVG(value) AS value\nFROM supply\nWHERE ${clause}`;

    expect(parseQuerySql(sql, [shares]).ok).toBe(ok);
    expect(parseQuerySql(sql, [{ ...shares, followsPlacesInside: false }]).ok).toBe(false);
  });

  it("refuse {{countries}} on another column", () => {
    const sql =
      "SELECT carrier, SUM(value) AS value\nFROM supply\nWHERE bus IN {{countries}}\nGROUP BY carrier";
    expect(parseQuerySql(sql, [table])).toMatchObject({
      ok: false,
      error: expect.stringContaining("country column"),
    });
  });
});

describe("parseQuerySql", () => {
  it.each(["wind--offshore", "North  Hub", "it's -- here"])(
    "reads back a quoted value that looks like a comment or has spacing: %s",
    (value) => {
      const parsed = parseQuerySql(querySql(queryWith([value])), [table]);
      expect(parsed).toEqual({ ok: true, query: queryWith([value]) });
    },
  );

  it("still drops comments outside quotes", () => {
    const parsed = parseQuerySql(
      "SELECT carrier, SUM(value) AS value -- the total\nFROM supply\nGROUP BY carrier",
      [table],
    );
    expect(parsed.ok).toBe(true);
  });

  it("accepts the time filter on snapshots and refuses a snapshot value", () => {
    const sql =
      "SELECT carrier, SUM(value) AS value\nFROM supply\nWHERE snapshot IN {{time_range}}\nGROUP BY carrier";
    const parsed = parseQuerySql(sql, [table]);
    expect(parsed).toMatchObject({
      ok: true,
      query: { where: [{ column: "snapshot", placeholder: "time_range" }] },
    });
    expect(querySql((parsed as { ok: true; query: CustomQuery }).query)).toBe(sql);
    expect(parseQuerySql(sql.replace("{{time_range}}", "('x')"), [table])).toMatchObject({
      ok: false,
      error: expect.stringContaining("{{time_range}}"),
    });
  });
});

describe("readElementSql", () => {
  const hourly: CustomQuery = {
    ...queryWith(["North"]),
    groupBy: ["snapshot"],
    resolution: "week",
  };

  it.each<[string, CustomQuery]>([
    ["a chart on a column its table lacks", { ...queryWith([]), groupBy: ["source", "target"] }],
    [
      "a filter on a column its table lacks",
      { ...queryWith([]), where: [{ column: "country", placeholder: "countries" }] },
    ],
    ["a table this result lacks", { ...queryWith([]), table: "removed_table" }],
    ["a value with SQL words in it", queryWith(["North GROUP BY South"])],
    ["a condition with nothing picked", queryWith([])],
    [
      "a label order without an X axis",
      { ...queryWith([]), groupBy: [], orderBy: { by: "label", direction: "asc" } },
    ],
    ["a weekly snapshot axis", hourly],
  ])("keeps the query of untouched SQL: %s", (_, query) => {
    expect(
      readElementSql(`${querySql(query)}\n`, query, [table]),
      "untouched SQL always leads back to its query",
    ).toEqual({ ok: true, query });
  });

  it("reads edited SQL and keeps the resolution of a snapshot axis", () => {
    const sql = querySql(hourly).replace("SUM", "MAX");
    expect(readElementSql(sql, hourly, [table])).toEqual({
      ok: true,
      query: { ...hourly, aggregate: "max" },
    });
  });

  it.each([
    ["", "Expected SELECT"],
    ["SELECT * FROM supply", `Can't read "*"`],
  ])("says why it can't read edited SQL: %j", (sql, error) => {
    expect(readElementSql(sql, hourly, [table])).toMatchObject({
      ok: false,
      error: expect.stringContaining(error),
    });
  });
});

describe("the SQL of a table's default query", () => {
  it.each(BUILT_IN_QUERIES.map((query) => [query.name, queryTableInfo(query)] as const))(
    "reads back for %s",
    (_, info) => {
      const query = defaultQuery(info);
      expect(parseQuerySql(querySql(query), [info])).toEqual({ ok: true, query });
    },
  );
});
