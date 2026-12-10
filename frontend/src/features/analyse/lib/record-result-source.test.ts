// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it, vi } from "vitest";
import { RecordHandle } from "../../project/lib/record-server/handle";
import { viewRegistrationName } from "../../project/lib/record-server/registrations";
import type { CustomQuery } from "./custom-query";
import { EMPTY_FILTERS, type FieldFilter } from "./inspect-filters";
import {
  fitQuery,
  queryTableInfo,
  reproducingSql,
  runResultSql,
  snapshotContext,
} from "./record-result-source";
import type { SnapshotSpans } from "../../level/snapshots";
import { builtInQuery } from "./result-queries";

const api = vi.hoisted(() => ({ putRegistration: vi.fn() }));
vi.mock("../../project/lib/record-server/api", () => api);

const record = new RecordHandle("project", "store", "base", new Map());

/** The server's answers: a snapshot with these fields (none: a plain timestamp) and combinations of their values; every other read is empty. */
function serve(fields: string[], combinations: string[][] = []): string[] {
  const sqls: string[] = [];
  api.putRegistration.mockImplementation(async (_project: string, name: string) => ({
    name,
    prefix: "rec",
    kind: "view",
    views: {},
    manifest: { schema: {} },
  }));
  vi.spyOn(RecordHandle.prototype, "serverQuery").mockImplementation(async (sql: string) => {
    sqls.push(sql);
    if (sql.includes("typeof(snapshot)"))
      return [{ type: fields.length > 0 ? "STRUCT(timestep TIMESTAMP)" : "TIMESTAMP" }];
    if (sql.includes("DESCRIBE")) return [...fields, "timestep"].map((name) => ({ name }));
    if (sql.includes("AS snapshots"))
      return combinations.map((values) =>
        Object.fromEntries(values.map((value, index) => [`f${index}`, value])),
      );
    return [];
  });
  return sqls;
}

describe("result reads", () => {
  it("register and read the revision of the result handle they are given", async () => {
    const handle = record.withRevision("solved");
    const order: string[] = [];
    api.putRegistration.mockImplementation(async (_project: string, name: string) => {
      order.push(`register ${name}`);
      return { name, prefix: handle.prefix, kind: "view", views: {}, manifest: { schema: {} } };
    });
    const sqls: string[] = [];
    vi.spyOn(RecordHandle.prototype, "serverQuery").mockImplementation(async (sql: string) => {
      order.push("query");
      sqls.push(sql);
      return [{ type: "TIMESTAMP" }];
    });

    await runResultSql(handle, "SELECT * FROM attributes.p");

    expect(order[0], "the result is registered before it is read").toBe(
      `register ${viewRegistrationName("solved")}`,
    );
    expect(api.putRegistration).toHaveBeenCalledWith(
      "project",
      viewRegistrationName("solved"),
      expect.objectContaining({ kind: "view", store: "store", revision: "solved" }),
    );
    expect(sqls.at(-1)).toContain(`${handle.prefix}.attributes.p`);
  });
});

/** An element made on a record with period and weather_year fields. */
const madeOnPeriods: CustomQuery = {
  table: "supply",
  aggregate: "sum",
  groupBy: ["period", "carrier"],
  where: [
    { column: "period", placeholder: "snapshot" },
    { column: "weather_year", values: ["2009"] },
    { column: "snapshot", placeholder: "snapshot" },
    { column: "carrier", values: ["solar"] },
  ],
  orderBy: null,
  limit: null,
};

/** An element saved before snapshot fields, when every table had a period column. */
const legacyPeriod: CustomQuery = {
  ...madeOnPeriods,
  where: [
    { column: "period", placeholder: "snapshot" },
    { column: "carrier", values: ["solar"] },
  ],
};

describe("fitQuery", () => {
  const supply = (fields: string[]) => queryTableInfo(builtInQuery("supply")!, fields);

  it.each<[string[], string[]]>([
    [[], []],
    [["planning_horizon"], []],
    [["period"], ["period"]],
  ])(
    "keeps the legacy period column only on a record with fields %j that has it",
    (fields, kept) => {
      const fitted = fitQuery(legacyPeriod, supply(fields));
      expect(fitted.groupBy).toEqual([...kept, "carrier"]);
      expect(fitted.where.map((condition) => condition.column)).toEqual([...kept, "carrier"]);
    },
  );

  it("keeps placeholders on their own columns on a table without them", () => {
    const following: CustomQuery = {
      ...madeOnPeriods,
      table: "component_costs",
      groupBy: ["cost_type"],
      where: [
        { column: "snapshot", placeholder: "snapshot" },
        { column: "carrier", placeholder: "carriers" },
      ],
    };
    const costs = queryTableInfo(builtInQuery("component_costs")!, ["weather_year"]);
    expect(fitQuery(following, costs)).toEqual(following);
  });

  it("keeps every column of a record with the fields it reads", () => {
    expect(fitQuery(madeOnPeriods, supply(["period", "weather_year"]))).toEqual(madeOnPeriods);
  });

  it.each<[string[], CustomQuery, string]>([
    [
      [],
      madeOnPeriods,
      `"weather_year" is not a snapshot field of this record. Snapshot fields: none.`,
    ],
    [
      ["period"],
      { ...legacyPeriod, groupBy: ["weather_yr"] },
      `"weather_yr" is not a snapshot field of this record. Snapshot fields: period.`,
    ],
    [
      ["planning_horizon"],
      { ...legacyPeriod, where: [{ column: "weather_year", placeholder: "snapshot" }] },
      `"weather_year" is not a snapshot field of this record. Snapshot fields: planning_horizon.`,
    ],
    [
      ["period"],
      { ...legacyPeriod, where: [{ column: "component", values: ["Generator"] }] },
      `"component" is not a column of supply. Columns: period, snapshot, bus, carrier.`,
    ],
  ])("refuses a column a record with fields %j lacks", (fields, query, error) => {
    expect(() => fitQuery(query, supply(fields))).toThrow(error);
  });
});

const spans = (fields: string[], combinations: string[][]): SnapshotSpans => ({
  fields,
  spans: combinations.map((values) => ({
    snapshot: Object.fromEntries(fields.map((field, index) => [field, values[index]])),
    start: "",
    end: "",
    snapshots: 1,
  })),
});

/** The sample records' snapshot fields: none, BEL's periods, CBA's planning horizons, HRV's periods × weather years, and periods with weather years of their own. */
const RECORDS: Record<string, SnapshotSpans> = {
  none: spans([], []),
  period: spans(["period"], [["2030"], ["2040"], ["2050"]]),
  horizon: spans(["planning_horizon"], [["2030"], ["2040"]]),
  weather: spans(
    ["period", "weather_year"],
    ["2030", "2040"].flatMap((period) => ["wy2010", "wy2020"].map((year) => [period, year])),
  ),
  uneven: spans(
    ["period", "weather_year"],
    [
      ["2030", "wy2010"],
      ["2030", "wy2012"],
      ["2040", "wy2013"],
      ["2040", "wy2019"],
    ],
  ),
};

const sum: FieldFilter = { mode: "sum" };
const average: FieldFilter = { mode: "average" };
const value = (picked: string): FieldFilter => ({ mode: "value", value: picked });

const element = (table: string, groupBy: string[]): CustomQuery => ({
  table,
  aggregate: "sum",
  groupBy,
  where: [{ column: "snapshot", placeholder: "snapshot" }],
  orderBy: null,
  limit: null,
});

const allBut = (...except: string[]): CustomQuery => ({
  ...element("supply", ["carrier"]),
  where: [{ column: "snapshot", placeholder: "snapshot", except }],
});

type Case = [
  string,
  keyof typeof RECORDS,
  CustomQuery,
  Record<string, FieldFilter>,
  { context: string | null; contains: string[]; lacks: string[] },
];

const YEARS = ".attributes.period_weighting_years";
const OBJECTIVE = ".attributes.period_weighting_objective";
const PERIOD_WEIGHT = "coalesce(_pw.value, CASE";

const CASES: Case[] = [
  [
    "a record without fields as it is",
    "none",
    element("supply", ["carrier"]),
    {},
    { context: null, contains: ["FROM supply GROUP BY ALL"], lacks: ["_r.", "_pw", "period"] },
  ],
  [
    "a period's first value by default",
    "period",
    element("supply", ["carrier"]),
    {},
    { context: "2030", contains: [`"period" = '2030'`], lacks: ["_r.", "_pw"] },
  ],
  [
    "a picked period",
    "period",
    element("supply", ["carrier"]),
    { period: value("2040") },
    { context: "2040", contains: [`"period" = '2040'`], lacks: ["_r.", "_pw"] },
  ],
  [
    "every period of a grouped period, whatever its filter",
    "period",
    element("supply", ["period", "carrier"]),
    { period: value("2040") },
    { context: null, contains: [], lacks: [`"period" =`, "_r.", "_pw"] },
  ],
  [
    "the sum over periods, by years",
    "period",
    element("supply", ["carrier"]),
    { period: sum },
    {
      context: "sum of 2030–2050, weighted by years",
      contains: [`SELECT _r."carrier", sum(_r.value * ${PERIOD_WEIGHT}`, YEARS],
      lacks: [OBJECTIVE, "nullif(sum(coalesce"],
    },
  ],
  [
    "the sum of costs over periods, discounted",
    "period",
    element("carrier_costs", ["carrier"]),
    { period: sum },
    {
      context: "sum of 2030–2050, discounted",
      contains: [`sum(_r.value * ${PERIOD_WEIGHT}`, OBJECTIVE],
      lacks: [YEARS],
    },
  ],
  [
    "the average over periods, by years",
    "period",
    element("prices", ["carrier"]),
    { period: average },
    {
      context: "average of 2030–2050, weighted by years",
      contains: [`/ nullif(sum(${PERIOD_WEIGHT}`, YEARS, "sum(v * w) / nullif(sum(w), 0)"],
      lacks: [OBJECTIVE],
    },
  ],
  [
    "the sum of capacities over periods, unweighted",
    "period",
    element("capacity", ["carrier"]),
    { period: sum },
    {
      context: "sum of 2030–2050, unweighted",
      contains: [`SELECT _r."carrier", sum(_r.value * 1) AS value`],
      lacks: ["_pw", "period_weighting"],
    },
  ],
  [
    "the average of capacities over periods, unweighted",
    "period",
    element("energy_capacity", ["carrier"]),
    { period: average },
    {
      context: "average of 2030–2050, unweighted",
      contains: [
        `SELECT _r."carrier", sum(_r.value * 1) / nullif(any_value(_d.d), 0) AS value`,
        `CROSS JOIN (SELECT sum(1) AS d FROM (VALUES ('2030'), ('2040'), ('2050')) _k("period")) _d`,
      ],
      lacks: ["_pw", "period_weighting"],
    },
  ],
  [
    "the sum over planning horizons, each the same",
    "horizon",
    element("supply", ["carrier"]),
    { planning_horizon: sum },
    {
      context: "sum of 2030–2040",
      contains: [`SELECT _r."carrier", sum(_r.value * 1) AS value`],
      lacks: ["_pw", "period_weighting"],
    },
  ],
  [
    "the average over weather years, then the sum over periods",
    "weather",
    element("supply", []),
    { period: sum, weather_year: average },
    {
      context: "sum of 2030–2040, weighted by years · average of wy2010–wy2020",
      contains: [
        `SELECT _r."period", sum(_r.value * 1) / nullif(any_value(_d.d), 0) AS value`,
        `JOIN (SELECT _k."period", sum(1) AS d FROM (VALUES ('2030', 'wy2010'), ('2030', 'wy2020'), ('2040', 'wy2010'), ('2040', 'wy2020')) _k("period", "weather_year") GROUP BY ALL) _d ON _d."period" = _r."period"`,
        `SELECT sum(_r.value * ${PERIOD_WEIGHT}`,
        YEARS,
      ],
      lacks: [`"weather_year" =`],
    },
  ],
  [
    "one weather year of the average over periods",
    "weather",
    element("withdrawal", ["carrier"]),
    { period: average, weather_year: value("wy2020") },
    {
      context: "average of 2030–2040, weighted by years · wy2020",
      contains: [
        `"weather_year" = 'wy2020'`,
        `(SELECT sum(${PERIOD_WEIGHT}`,
        `FROM (VALUES ('2030'), ('2040')) _k("period") LEFT JOIN`,
      ],
      lacks: [`"period" =`],
    },
  ],
  [
    "the average over the weather years a period has",
    "uneven",
    element("supply", ["carrier"]),
    { period: value("2030"), weather_year: average },
    {
      context: "2030 · average of wy2010, wy2012",
      contains: [
        `"period" = '2030'`,
        `CROSS JOIN (SELECT sum(1) AS d FROM (VALUES ('wy2010'), ('wy2012')) _k("weather_year")) _d`,
      ],
      lacks: ["wy2013", "wy2019"],
    },
  ],
  [
    "a period's first weather year by default",
    "uneven",
    element("supply", ["carrier"]),
    { period: value("2040") },
    {
      context: "2040 · wy2013",
      contains: [`"period" = '2040'`, `"weather_year" = 'wy2013'`],
      lacks: ["wy2010", "_r."],
    },
  ],
  [
    "the sum over periods of the average over each one's weather years",
    "uneven",
    element("supply", []),
    { period: sum, weather_year: average },
    {
      context: "sum of 2030–2040, weighted by years · average of wy2010–wy2019",
      contains: [
        `FROM (VALUES ('2030', 'wy2010'), ('2030', 'wy2012'), ('2040', 'wy2013'), ('2040', 'wy2019')) _k("period", "weather_year") GROUP BY ALL) _d ON _d."period" = _r."period"`,
      ],
      lacks: [`"weather_year" =`],
    },
  ],
  [
    "the largest over periods",
    "period",
    { ...element("capacity", ["carrier"]), aggregate: "max" },
    { period: sum },
    {
      context: "maximum over 2030–2050",
      contains: [
        `SELECT "carrier", max(value) AS value FROM (SELECT "carrier", "period", max(value)`,
      ],
      lacks: ["_pw", "_r."],
    },
  ],
  [
    "every field but weather years on a record without fields",
    "none",
    allBut("weather_year"),
    {},
    { context: null, contains: ["FROM supply GROUP BY ALL"], lacks: ["_r.", "weather_year"] },
  ],
  [
    "every field but weather years on a record with periods",
    "period",
    allBut("weather_year"),
    { period: sum },
    {
      context: "sum of 2030–2050, weighted by years",
      contains: [`sum(_r.value * ${PERIOD_WEIGHT}`],
      lacks: ["weather_year"],
    },
  ],
  [
    "every field but weather years on a record with planning horizons",
    "horizon",
    allBut("weather_year"),
    { planning_horizon: value("2040") },
    { context: "2040", contains: [`"planning_horizon" = '2040'`], lacks: ["weather_year"] },
  ],
  [
    "the first weather year, which every field but weather years leaves out",
    "weather",
    allBut("weather_year"),
    { period: sum, weather_year: average },
    {
      context: "sum of 2030–2040, weighted by years · wy2010",
      contains: [`"weather_year" = 'wy2010'`, `sum(_r.value * ${PERIOD_WEIGHT}`],
      lacks: ["wy2020"],
    },
  ],
  [
    "the first value of every field, when every field is left out",
    "weather",
    allBut("period", "planning_horizon", "weather_year"),
    { period: sum, weather_year: average },
    {
      context: "2030 · wy2010",
      contains: [`"period" = '2030'`, `"weather_year" = 'wy2010'`],
      lacks: [PERIOD_WEIGHT, "wy2020"],
    },
  ],
];

describe("snapshot field filters", () => {
  const request = (query: CustomQuery, snapshot: Record<string, FieldFilter> = {}) => ({
    query: { ...query, where: query.where.filter((c) => c.column !== "component") },
    filters: { ...EMPTY_FILTERS, snapshot },
  });

  it.each([[[]], [["planning_horizon"]]])(
    "run a legacy period element on a record with fields %j, without the period",
    async (fields) => {
      serve(
        fields,
        fields.map(() => ["2030"]),
      );
      const sql = await reproducingSql(
        record.withRevision(`fit-${fields.join("-")}`),
        request(legacyPeriod, { period: value("2030") }),
      );
      expect(sql).not.toMatch(/"period"/);
    },
  );

  it.each<[keyof typeof RECORDS, CustomQuery, Record<string, FieldFilter>, string]>([
    ["period", element("prices", ["carrier"]), { period: sum }, "investment periods"],
    ["weather", element("prices", []), { period: average, weather_year: sum }, "weather years"],
  ])(
    "refuse the sum over %s's field values of an element in a unit per something",
    async (records, query, picked, plural) => {
      const snapshots = RECORDS[records];
      serve(
        snapshots.fields,
        snapshots.spans.map((span) => snapshots.fields.map((field) => span.snapshot[field])),
      );
      await expect(
        reproducingSql(record.withRevision(`unsummable-${records}`), request(query, picked)),
      ).rejects.toThrow(`Bus prices is in €/MWh, which doesn't add up over ${plural}`);
    },
  );

  it.each(CASES)("show %s", async (name, records, query, picked, expected) => {
    const snapshots = RECORDS[records];
    serve(
      snapshots.fields,
      snapshots.spans.map((span) => snapshots.fields.map((field) => span.snapshot[field])),
    );
    const sql = await reproducingSql(record.withRevision(name), request(query, picked));
    for (const part of expected.contains) expect(sql).toContain(part);
    for (const part of expected.lacks) expect(sql).not.toContain(part);
    const table = queryTableInfo(builtInQuery(query.table)!, snapshots.fields);
    expect(snapshotContext(query, table, picked, snapshots)).toBe(expected.context);
  });

  it("orders time by snapshot and adds nothing up over field combinations when grouping by snapshot", async () => {
    serve(["period"], [["2030"], ["2040"]]);
    const sql = await reproducingSql(
      record.withRevision("by-snapshot"),
      request(element("supply", ["snapshot"]), { period: sum }),
    );
    expect(sql).not.toContain("_r.");
    expect(sql).toContain("dense_rank() OVER (ORDER BY snapshot)");
    const table = queryTableInfo(builtInQuery("supply")!, ["period"]);
    const snapshots = spans(["period"], [["2030"], ["2040"]]);
    expect(
      snapshotContext(element("supply", ["snapshot"]), table, { period: sum }, snapshots),
    ).toBe("2030–2040");
  });
});
