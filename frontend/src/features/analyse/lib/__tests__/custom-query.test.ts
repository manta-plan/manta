// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { parseQuerySql, querySql, type CustomQuery } from "../custom-query";
import type { ResultTableInfo } from "../result-source";

const table: ResultTableInfo = {
  name: "supply",
  label: "Supply",
  description: "",
  unit: "TWh",
  valueLabel: "Supply",
  columns: ["carrier", "location", "snapshot"],
  kind: "energy",
  builtIn: true,
  defaultAggregate: "sum",
};

const queryWith = (values: string[]): CustomQuery => ({
  table: "supply",
  aggregate: "sum",
  groupBy: ["carrier"],
  where: [{ column: "location", values }],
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
    ["location IN {{locations}}", true],
    ["location IN ('L1')", false],
    ["snapshot IN {{week}}", false],
  ])("take %s without its column only where the table follows places inside: %s", (clause, ok) => {
    const shares = { ...table, columns: ["period"], followsPlacesInside: true };
    const sql = `SELECT AVG(value) AS value\nFROM supply\nWHERE ${clause}`;

    expect(parseQuerySql(sql, [shares]).ok).toBe(ok);
    expect(parseQuerySql(sql, [{ ...shares, followsPlacesInside: false }]).ok).toBe(false);
  });

  it("refuse {{countries}} on another column", () => {
    const sql =
      "SELECT carrier, SUM(value) AS value\nFROM supply\nWHERE location IN {{countries}}\nGROUP BY carrier";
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
