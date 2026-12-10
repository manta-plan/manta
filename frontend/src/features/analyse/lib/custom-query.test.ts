// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  defaultQuery,
  exceptedFields,
  LOADED_SQL,
  parseQuerySql,
  querySql,
  togglePlaceholderCondition,
  type CustomQuery,
  type PlaceholderCondition,
  type QueryCondition,
  type SqlSource,
} from "./custom-query";
import type { ResultTableInfo } from "./result-source";

const table: ResultTableInfo = {
  name: "supply",
  label: "Supply",
  description: "",
  unit: "TWh",
  valueLabel: "Supply",
  columns: ["carrier", "bus"],
  fields: [],
  kind: "energy",
  periodWeighting: "years",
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

describe("parseQuerySql", () => {
  it.each(["wind--offshore", "North  Hub", "it's -- here"])(
    "reads back a quoted value that looks like a comment or has spacing: %s",
    (value) => {
      const parsed = parseQuerySql(querySql(queryWith([value])), [table], LOADED_SQL);
      expect(parsed).toEqual({ ok: true, query: queryWith([value]) });
    },
  );

  it("still drops comments outside quotes", () => {
    const parsed = parseQuerySql(
      "SELECT carrier, SUM(value) AS value -- the total\nFROM supply\nGROUP BY carrier",
      [table],
      LOADED_SQL,
    );
    expect(parsed.ok).toBe(true);
  });
});

describe("snapshot field placeholders", () => {
  const timed: ResultTableInfo = {
    ...table,
    columns: ["period", "weather_year", "snapshot", "carrier", "bus"],
    fields: ["period", "weather_year"],
  };
  const following = (column: string): CustomQuery => ({
    ...queryWith([]),
    where: [{ column, placeholder: "snapshot" }],
  });

  it.each([
    ["period IN {{snapshot}}", "period"],
    ["weather_year IN {{snapshot}}", "weather_year"],
    ["snapshot IN {{snapshot}}", "snapshot"],
    ["period IN {{period}}", "period"],
  ])("reads %s as following the %s filter", (condition, column) => {
    const parsed = parseQuerySql(
      `SELECT carrier, SUM(value) AS value FROM supply WHERE ${condition} GROUP BY carrier`,
      [timed],
      LOADED_SQL,
    );
    expect(parsed).toEqual({ ok: true, query: following(column) });
  });

  it("writes a field's placeholder back as {{snapshot}}", () => {
    expect(querySql(following("weather_year"))).toContain("WHERE weather_year IN {{snapshot}}");
  });

  const noFields: ResultTableInfo = {
    ...timed,
    columns: ["snapshot", "carrier", "bus"],
    fields: [],
  };
  const where = (condition: string) =>
    `SELECT carrier, SUM(value) AS value FROM supply WHERE ${condition} GROUP BY carrier`;

  const typed = (...carried: string[]): SqlSource => ({ typed: true, carried });

  describe.each([LOADED_SQL, typed()])("from %o SQL", (source) => {
    it.each<[string, ResultTableInfo, string, string]>([
      [where("carrier IN {{snapshot}}"), timed, "carrier", "period, weather_year"],
      [where("weather_yr IN {{snapshot}}"), timed, "weather_yr", "period, weather_year"],
      [
        where("planning_horizon IN {{snapshot}}"),
        timed,
        "planning_horizon",
        "period, weather_year",
      ],
      [where("period IN {{period}}"), noFields, "period", "(snapshot)"],
      [where("weather_yr = '2010'"), timed, "weather_yr", "Snapshot fields: period, weather_year"],
      [where("period = '2030'"), noFields, "period", "Snapshot fields: none"],
      [
        where("snapshot EXCEPT (carrier) IN {{snapshot}}"),
        timed,
        "carrier",
        "Snapshot fields: period, weather_year",
      ],
      [
        where("snapshot EXCEPT (period, timestep) IN {{snapshot}}"),
        timed,
        "timestep",
        "Snapshot fields: period, weather_year",
      ],
      [where("snapshot EXCEPT () IN {{snapshot}}"), noFields, "EXCEPT ()", "Snapshot fields: none"],
      [where("period EXCEPT (weather_year) IN {{snapshot}}"), timed, "period", "EXCEPT"],
      [
        "SELECT weather_yr, SUM(value) AS value FROM supply GROUP BY weather_yr",
        timed,
        "weather_yr",
        "Snapshot fields: period, weather_year",
      ],
    ])("refuses %s, naming the column and the snapshot fields", (sql, on, column, fields) => {
      const parsed = parseQuerySql(sql, [on], source);
      expect(parsed.ok).toBe(false);
      const { error } = parsed as { error: string };
      expect(error).toContain(column);
      expect(error).toContain(fields);
    });
  });

  it.each<[string, SqlSource, ResultTableInfo]>([
    ["planning_horizon", LOADED_SQL, timed],
    ["weather_yr", LOADED_SQL, timed],
    ["period", LOADED_SQL, noFields],
    ["weather_year", typed(), timed],
    ["weather_yr", typed("weather_yr"), timed],
    ["period", typed("weather_year", "period"), noFields],
  ])(
    "reads EXCEPT (%s) from %o SQL, a field the record lacks leaving nothing out",
    (name, source, on) => {
      const parsed = parseQuerySql(
        where(`snapshot EXCEPT (${name}) IN {{snapshot}}`),
        [on],
        source,
      );
      expect(parsed.ok && parsed.query.where).toEqual([
        { column: "snapshot", placeholder: "snapshot", except: [name] },
      ]);
    },
  );

  it.each<[string, string[], ResultTableInfo, string]>([
    ["weather_yr", [], timed, "Snapshot fields: period, weather_year"],
    ["planning_horizon", ["weather_yr"], timed, "Snapshot fields: period, weather_year"],
    ["period", [], noFields, "Snapshot fields: none"],
  ])(
    "refuses typed EXCEPT (%s) the element's query didn't except (%o), naming the record's fields",
    (name, carried, on, fields) => {
      const parsed = parseQuerySql(
        where(`snapshot EXCEPT (${name}) IN {{snapshot}}`),
        [on],
        typed(...carried),
      );
      expect(parsed.ok).toBe(false);
      const { error } = parsed as { error: string };
      expect(error).toContain(`"${name}"`);
      expect(error).toContain(fields);
    },
  );

  it("runs the SQL of a query saved on another record, unedited, as typed", () => {
    const saved: CustomQuery = {
      ...queryWith([]),
      where: [{ column: "snapshot", placeholder: "snapshot", except: ["weather_year"] }],
    };
    const parsed = parseQuerySql(querySql(saved), [noFields], typed(...exceptedFields(saved)));
    expect(parsed).toEqual({ ok: true, query: saved });
  });

  it.each([timed, noFields])(
    "starts a table's query following all of its snapshot fields in one condition",
    (on) => {
      expect(defaultQuery(on).where).toEqual([
        { column: "snapshot", placeholder: "snapshot" },
        { column: "bus", placeholder: "buses" },
        { column: "carrier", placeholder: "carriers" },
      ]);
      expect(defaultQuery(on).groupBy).toEqual(["carrier"]);
    },
  );

  const every: QueryCondition = { column: "snapshot", placeholder: "snapshot" };
  const allBut = (...except: string[]): QueryCondition => ({ ...every, except });
  const field = (column: string): PlaceholderCondition => ({ column, placeholder: "snapshot" });
  const carriers: QueryCondition = { column: "carrier", placeholder: "carriers" };

  it.each<[string, QueryCondition[], string, boolean, QueryCondition[]]>([
    [
      "unticks a field of every field",
      [every, carriers],
      "weather_year",
      false,
      [allBut("weather_year"), carriers],
    ],
    ["ticks every field back", [allBut("weather_year")], "weather_year", true, [every]],
    [
      "unticks the last field",
      [allBut("weather_year"), carriers],
      "period",
      false,
      [allBut("period", "weather_year"), carriers],
    ],
    ["ticks a field of none", [], "period", true, [allBut("weather_year")]],
    [
      "rewrites legacy per-field conditions",
      [field("period"), field("weather_year")],
      "period",
      false,
      [allBut("period")],
    ],
    [
      "keeps fields of other records left out",
      [allBut("planning_horizon")],
      "weather_year",
      false,
      [allBut("planning_horizon", "weather_year")],
    ],
  ])("%s, and reads it back from its SQL", (_name, start, column, on, expected) => {
    const where = togglePlaceholderCondition(
      { ...queryWith([]), where: start },
      timed.fields,
      field(column),
      on,
    );
    expect(where).toEqual(expected);
    expect(parseQuerySql(querySql({ ...queryWith([]), where }), [timed], LOADED_SQL)).toEqual({
      ok: true,
      query: { ...queryWith([]), where },
    });
  });
});
