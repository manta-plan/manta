// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RecordHandle } from "../../project/lib/record-server/handle";
import { BUILT_IN_ELEMENT_SPECS, follow } from "./built-in-element-specs";
import { LATEST_PERIOD, type CustomQuery, type QueryResult } from "./custom-query";
import { atRecord, createRecord, duckdb, FOUR_SNAPSHOTS, openDuckDb } from "./fake-record";
import { EMPTY_FILTERS, type InspectFilters } from "./inspect-filters";
import {
  canThin,
  recordResultSource,
  reproducingSql,
  runResultSql,
  THINNED_LABELS,
} from "./record-result-source";

vi.mock("../../project/lib/record-server/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../project/lib/record-server/client")>()),
  ...(await import("./fake-record")).fakeClient,
}));
vi.mock("../../project/lib/record-server/api", async () => (await import("./fake-record")).fakeApi);

const record = new RecordHandle("project", "store", "base", new Map());
const result = record.withRevision("solved");
const hourly = record.withRevision("hourly");
const expanding = record.withRevision("expanding");
const roles = { variable: ["onwind", "solar"], shedding: "VOLL" };

const HOURS = 6000;
/**
 * Hours in two groups of neighbours. lttb keeps one hour of each group, the one furthest from the
 * hours around it: DIP and SPIKE, which are not the ends of any range.
 */
const [TALLEST, HIGHEST_SUPPLY, HIGHEST_DEMAND, DIP] = [1205, 1206, 1207, 1208];
const [LOWEST, SPIKE] = [4205, 4206];

beforeAll(async () => {
  await openDuckDb();
  createRecord(result, {
    ...FOUR_SNAPSHOTS,
    power:
      "CASE WHEN entity = 'idle' OR (entity = 'demand' AND id = 3) THEN 0 ELSE n * (-1) ** id END",
    missing: "(entity = 'demand' AND id = 2) OR (entity = 'wind' AND id = 1)",
  });
  createRecord(hourly, {
    snapshots: `SELECT 2030, TIMESTAMP '2030-01-01' + to_hours(hour::INT) FROM range(${HOURS}) t(hour)`,
    power: `CASE WHEN entity IN ('wind', 'demand') THEN 100 ELSE 0 END * CASE
      WHEN id = ${TALLEST} THEN 7 WHEN id = ${DIP} THEN 1
      WHEN id = ${HIGHEST_SUPPLY} AND entity = 'wind' THEN 7.5
      WHEN id = ${HIGHEST_DEMAND} AND entity = 'demand' THEN 7.5
      WHEN id = ${LOWEST} THEN 0.5 WHEN id = ${SPIKE} THEN 6.9
      WHEN id < ${HOURS / 2} THEN 6 ELSE 2 END`,
    missing:
      "CASE entity WHEN 'demand' THEN id < 500 WHEN 'wind' THEN id BETWEEN 2000 AND 2500 ELSE false END",
  });
  createRecord(expanding, {
    ...FOUR_SNAPSHOTS,
    power: "CASE entity WHEN 'spare' THEN 0 WHEN 'idle' THEN 2 ELSE n END",
    missing: "entity = 'idle' AND id < 3",
  });
  duckdb.run(
    atRecord(
      `UPDATE properties.entity SET carrier = 'OCGT' WHERE entity = 'idle';
      UPDATE "pypsa-eur".connection_site SET carrier = 'OCGT' WHERE entity = 'idle';
      UPDATE "pypsa-eur".entity_site SET carrier = 'OCGT' WHERE entity = 'idle';
      UPDATE attributes.p_nom_opt SET value = 4 WHERE entity = 'idle';
      DELETE FROM attributes.p_max_pu WHERE entity = 'idle';
      INSERT INTO attributes.build_year VALUES ('idle', 2040);
      INSERT INTO attributes.lifetime VALUES ('idle', 40);
      UPDATE properties.entity SET carrier = 'onwind' WHERE entity = 'roof';
      UPDATE "pypsa-eur".entity_site SET carrier = 'onwind', bus = 'L1', bus_carrier = 'H2', site = 99
        WHERE entity = 'roof';`,
      expanding,
    ),
  );
  await Promise.all(
    [result, hourly, expanding].map((handle) => recordResultSource.loadPeriods(handle)),
  );
});

beforeEach(() => {
  duckdb.asked.length = 0;
  duckdb.filled.length = 0;
});

const power = (
  groupBy: string[],
  change: Partial<CustomQuery> = {},
  table = "power_balance",
): CustomQuery => ({
  table,
  aggregate: "sum",
  groupBy,
  where: follow("period", "time_range", "week", "month", "buses", "bus_carriers", "carriers"),
  orderBy: null,
  limit: null,
  ...change,
});

const requestOf = (query: CustomQuery, filters: Partial<InspectFilters> = {}) => ({
  query,
  filters: { ...EMPTY_FILTERS, ...filters },
  roles,
});

interface Labelled {
  x?: string;
  s?: string;
  value: number | null;
}

const OVER_TIME = ["snapshot", "carrier"];

/** The values of an answer by their labels, without the labels that have none. */
const valuesOf = ({ xLabels, series }: QueryResult, hasSeries: boolean) =>
  Object.fromEntries(
    series.flatMap(({ name, values }) =>
      values.flatMap((value, index) =>
        value === null ? [] : [[`${xLabels[index]}|${hasSeries ? name : ""}`, value]],
      ),
    ),
  );

/** Expects the answer to `query` to have the values of the session's SQL, after `asked` requests to the session, and returns how many. */
async function expectSessionValues(
  query: CustomQuery,
  filters: Partial<InspectFilters> = {},
  asked = 0,
) {
  const request = requestOf(query, filters);
  const rows = duckdb.run(await reproducingSql(result, request)) as Labelled[];
  duckdb.asked.length = 0;
  const answer = await recordResultSource.runQuery(result, request);

  const values = valuesOf(answer, query.groupBy.length > 1);
  const expected = rows.flatMap(({ x, s, value }) =>
    value === null ? [] : [[`${x ?? ""}|${s ?? ""}`, value] as const],
  );
  expect(Object.keys(values).sort(), JSON.stringify(filters)).toEqual(
    expected.map(([label]) => label).sort(),
  );
  if (query.groupBy[0] !== "snapshot")
    expect(answer.xLabels.toSorted(), "a group without a value keeps its place").toEqual(
      [...new Set(rows.map(({ x }) => x ?? ""))].sort(),
    );
  for (const [label, value] of expected)
    expect(
      Math.abs(values[label] - value),
      `${label} is ${value}, to the three digits an answer has, under ${JSON.stringify(filters)}`,
    ).toBeLessThanOrEqual(0.00501 * Math.abs(value));
  expect(duckdb.asked, "beside the tables the session fills").toHaveLength(asked);
  return rows.length;
}

describe("a query over time read from the browser's hourly series", () => {
  it.each([
    "power-balance",
    "dispatch-stack",
    "load",
    "capacity-factor-over-time",
    "average-capacity-factor",
    "curtailed-energy",
    "curtailed-share-of-available",
    "storage-filling-level",
    "average-storage-filling-level",
    "residual-load-duration",
    "residual-load-by-hour-and-day",
    "load-shedding-over-time",
    "unserved-energy",
    "unserved-share-of-demand",
    "capacity-factor-remaining-assets",
  ])("has the session's values for %s under each filter", async (id) => {
    const { query } = BUILT_IN_ELEMENT_SPECS[id];
    expect(await expectSessionValues(query), "there are some").toBeGreaterThan(0);
    await expectSessionValues(query, { timeRange: [1, 31] });
    await expectSessionValues(query, { timeRange: [150, 250] });
    await expectSessionValues(query, { busCarriers: ["AC"] });
    await expectSessionValues(query, { carriers: ["wind", "hydro"] });
    await expectSessionValues(query, { period: "2030" });
    await expectSessionValues(query, { period: "2040" });
  });

  it.each<[string, CustomQuery, Partial<InspectFilters>]>([
    ["a week", power(OVER_TIME), { week: 1 }],
    ["a month", power(OVER_TIME), { month: 7 }],
    [
      "the record's latest period, which has no rows",
      power(OVER_TIME, { where: [{ column: "period", values: [LATEST_PERIOD] }] }),
      {},
    ],
    ["days", power(OVER_TIME, { resolution: "day" }), {}],
    ["an average over time", power(["component", "bus_carrier"]), {}],
    ["the highest hour", power(["carrier"], { aggregate: "max" }), {}],
    ["carriers by period", power(["carrier", "period"]), {}],
    [
      "sectors of the load, some without one",
      power(["bus_carrier", "quantity"], {}, "residual_load"),
      {},
    ],
    [
      "the energy unserved in an average hour",
      power([], { aggregate: "avg" }, "unserved_energy"),
      {},
    ],
    [
      "the energy curtailed per carrier and period",
      power(["carrier", "period"], {}, "variable_curtailment"),
      {},
    ],
  ])("has the session's values for %s", async (_name, query, filters) => {
    await expectSessionValues(query, filters);
  });

  it.each<[string, CustomQuery, Partial<InspectFilters>]>([
    ["a location filter", power(OVER_TIME), { buses: ["L1"] }],
    ["a country filter", power(OVER_TIME), { countries: ["DE"] }],
    ["a group per location", power(["snapshot", "bus"]), {}],
    ["a location picked", power(OVER_TIME, { where: [{ column: "bus", values: ["L1"] }] }), {}],
    ["the most used asset", power(["carrier"], { aggregate: "max" }, "utilisation"), {}],
  ])("is not used for %s", async (_name, query, filters) => {
    const count = await expectSessionValues(query, filters, 1);

    expect(count, "there are some").toBeGreaterThan(0);
    expect(duckdb.filled, "no table is filled for it").toEqual([]);
    expect(canThin(requestOf(query, filters))).toBe(false);
  });

  it("averages a capacity factor over the hours in which the carrier has capacity", async () => {
    const request = requestOf(BUILT_IN_ELEMENT_SPECS["average-capacity-factor"].query);
    const rows = duckdb.run(await reproducingSql(expanding, request)) as Labelled[];
    const session = Object.fromEntries(rows.map(({ x, s, value }) => [`${x}|${s}`, value]));
    const browser = valuesOf(await recordResultSource.runQuery(expanding, request), true);
    for (const values of [session, browser])
      expect(values["OCGT|Generated"], "2 of 4 MW from 2040, and no capacity in 2030").toBeCloseTo(
        50,
      );
  });

  it("has one curtailed share for a carrier on buses of two carriers at a location", async () => {
    const rows = (table: string) =>
      runResultSql<{ sources: number }>(
        expanding,
        `SELECT count(*)::INT AS sources FROM ${table}
          WHERE bus = 'L1' AND carrier = 'onwind' AND period = '2030' GROUP BY snapshot`,
        roles,
      );

    expect(await rows("variable_curtailment"), "from each of the two").toContainEqual({
      sources: 2,
    });
    for (const { sources } of await rows("variable_curtailment_share")) expect(sources).toBe(1);
  });

  it("fills again only what depends on a carrier role that changed", async () => {
    const ask = (variable: string[]) =>
      Promise.all(
        ["power-balance", "load-shedding-over-time", "storage-filling-level"].map((id) =>
          recordResultSource.runQuery(result, {
            ...requestOf(BUILT_IN_ELEMENT_SPECS[id].query),
            roles: { variable, shedding: "VOLL" },
          }),
        ),
      );
    await ask(["onwind"]);
    duckdb.filled.length = 0;
    await ask(["onwind"]);
    expect(duckdb.filled, "nothing, as no role changed").toEqual([]);
    await ask(["solar"]);

    expect(duckdb.filled, "the firm capacity and the load shed beside it").toHaveLength(1);
    expect(duckdb.filled[0]).toContain("firm");
  });
});

describe("a thinned chart", () => {
  const totalsOf = ({ series, xLabels }: QueryResult, sign: 1 | -1) =>
    xLabels.map((_, index) =>
      series.reduce((sum, { values }) => sum + Math.max(sign * (values[index] ?? 0), 0), 0),
    );

  it("keeps the hours that make the shape of its stack", async () => {
    const query = power(OVER_TIME);
    const every = await recordResultSource.runQuery(hourly, requestOf(query));
    const thinned = await recordResultSource.runQuery(hourly, {
      ...requestOf(query),
      thinnedFor: "area",
    });
    const kept = thinned.xLabels.map((label) => every.xLabels.indexOf(label));

    expect(every.xLabels.length).toBeGreaterThan(5 * THINNED_LABELS.area);
    expect(kept.length).toBeGreaterThanOrEqual(THINNED_LABELS.area);
    expect(kept.length).toBeLessThanOrEqual(THINNED_LABELS.area + 6);
    expect(kept, "in time order").toEqual([...kept].sort((a, b) => a - b));
    expect(
      Math.max(...kept.slice(1).map((hour, index) => hour - kept[index])),
      "one in each bucket of six hours, the whole time",
    ).toBeLessThanOrEqual(12);
    expect(thinned.series, "the true values of every series at the same hours").toEqual(
      every.series.map(({ name, values }) => ({ name, values: kept.map((hour) => values[hour]) })),
    );
    const supply = totalsOf(every, 1);
    const demand = totalsOf(every, -1);
    const height = supply.map((value, index) => value + demand[index]);
    const ends = [height, supply, demand].map((values) => values.indexOf(Math.max(...values)));
    for (const hour of [...ends, height.indexOf(Math.min(...height))])
      expect(kept, `hour ${hour} has the highest or lowest value`).toContain(hour);
  });

  it("keeps the same hours for all of its lines, with the ends of each", async () => {
    const query = power(OVER_TIME);
    const every = await recordResultSource.runQuery(hourly, requestOf(query));
    const thinned = await recordResultSource.runQuery(hourly, {
      ...requestOf(query),
      thinnedFor: "line",
    });
    const kept = thinned.xLabels.map((label) => every.xLabels.indexOf(label));

    expect(kept.length).toBeGreaterThanOrEqual(THINNED_LABELS.line);
    expect(kept.length).toBeLessThanOrEqual(THINNED_LABELS.line + 2 * every.series.length);
    expect(thinned.series, "the true values of every line at the same hours").toEqual(
      every.series.map(({ name, values }) => ({ name, values: kept.map((hour) => values[hour]) })),
    );
    for (const [index, { name, values }] of every.series.entries())
      for (const end of [Math.max, Math.min]) {
        const held = (line: (number | null)[]) => end(...line.filter((value) => value !== null));
        expect(held(thinned.series[index].values), name).toBe(held(values));
      }
  });

  it.each<[string, Partial<CustomQuery>, boolean]>([
    ["each hour", {}, true],
    ["days", { resolution: "day" }, false],
    ["the highest hours first", { orderBy: { by: "value", direction: "desc" } }, false],
    ["carriers", { groupBy: ["carrier"] }, false],
    ["another table", { table: "energy_balance" }, false],
  ])("is possible for %s: %#", (_name, change, isPossible) => {
    expect(canThin(requestOf(power(OVER_TIME, change)))).toBe(isPossible);
  });
});
