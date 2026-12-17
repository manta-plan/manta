// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { createRequire } from "node:module";
import { createDuckDB, NODE_RUNTIME, VoidLogger } from "@duckdb/duckdb-wasm/blocking";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RecordHandle } from "../../project/lib/record-server/handle";
import { BUILT_IN_ELEMENT_SPECS, follow } from "./built-in-element-specs";
import { LATEST_PERIOD, type Aggregate, type CustomQuery } from "./custom-query";
import { EMPTY_FILTERS, type InspectFilters } from "./inspect-filters";
import { recordResultSource, reproducingSql } from "./record-result-source";

const duckdb = vi.hoisted(() => ({
  run: (_sql: string): unknown[] => [],
  /** The SQL each request sent to the session, in order. */
  asked: [] as string[],
  /** The SQL of each table the session filled in the browser, in order. */
  filled: [] as string[],
}));

vi.mock("../../project/lib/record-server/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../project/lib/record-server/client")>()),
  browserQuery: async (sql: string) => duckdb.run(sql),
  serverQuery: async (_project: string, sql: string) => {
    duckdb.asked.push(sql);
    return duckdb.run(sql);
  },
  fillBrowserTable: async (_project: string, name: string, sql: string) => {
    duckdb.filled.push(sql);
    duckdb.run(`CREATE TABLE "${name}" AS ${sql}`);
  },
}));
vi.mock("../../project/lib/record-server/api", () => ({
  onSessionOpened: () => () => {},
  putRegistration: async () => ({
    manifest: { schema: { attributes: { p: {}, p_shed: {}, marginal_cost_shed: {} } } },
  }),
}));

/**
 * A record of three periods, of which the result dispatched two. Location L1 has buses in two
 * countries, the gas bus is at a virtual location, and the link `plant` has outputs at two
 * locations. Only a store is at the H2 bus, beside links, so H2 is storage. Every port has power
 * of both signs. A snapshot counts by other weights in hours and in the objective. The marginal
 * cost and the efficiency of `wind` vary over time, with a constant where they have no value, and
 * `voll` emits without an efficiency; from 2040 on, `dam` has an infinite capacity.
 */
const RECORD = `
CREATE TABLE dimensions.snapshot AS
  SELECT {'period': period, 'timestep': timestep} AS snapshot
  FROM (VALUES (2030, TIMESTAMP '2030-01-02'), (2030, TIMESTAMP '2030-07-02'),
    (2040, TIMESTAMP '2040-07-02'), (2050, TIMESTAMP '2050-01-02')) v(period, timestep);
CREATE TABLE "pypsa-eur".snapshot AS
  SELECT row_number() OVER () AS id, snapshot, snapshot.period::VARCHAR AS period,
    month(snapshot.timestep) * 1e6 AS duration, 1e6 + 3e5 * day(snapshot.timestep) * row_number() OVER () AS objective_weight
  FROM dimensions.snapshot;
CREATE TABLE properties.bus AS
  FROM (VALUES ('b1', 'DE'), ('b1 H2', 'FR'), ('b2', 'FR'), ('gas', NULL)) v(bus, country);
CREATE TABLE "pypsa-eur".bus_location AS
  FROM (VALUES ('b1', 'L1', 'AC', false), ('b1 H2', 'L1', 'H2', false), ('b2', 'L2', 'AC', false),
    ('gas', 'EU', 'gas', true)) v(bus, location, carrier, virtual);
CREATE TABLE properties.entity AS
  FROM (VALUES ('wind', 'Generator', NULL, 'onwind'), ('voll', 'Generator', 0.5, 'VOLL'),
    ('demand', 'Load', NULL, NULL), ('well', 'Generator', NULL, 'gas'),
    ('plant', 'Link', NULL, 'H2 plant'), ('tank', 'Store', NULL, 'H2 store'),
    ('battery', 'StorageUnit', NULL, 'battery'), ('dam', 'StorageUnit', NULL, 'hydro'),
    ('turbine', 'Link', NULL, 'CCGT'), ('cable', 'Link', NULL, 'DC')) v(entity, ctype, sign, carrier);
CREATE TABLE properties.connection AS
  SELECT {'entity': entity, 'port': port} AS connection, bus
  FROM (VALUES ('wind', 0, 'b1'), ('voll', 0, 'b1'), ('demand', 0, 'b2'), ('well', 0, 'gas'),
    ('plant', 0, 'b1'), ('plant', 1, 'b1 H2'), ('plant', 2, 'b2'),
    ('tank', 0, 'b1 H2'), ('battery', 0, 'b1'), ('dam', 0, 'b2'), ('turbine', 0, 'gas'),
    ('turbine', 1, 'b2'), ('cable', 0, 'b1'), ('cable', 1, 'b2')) v(entity, port, bus);
CREATE TABLE "pypsa-eur".connection_site AS
  SELECT connection, entity, connection.port AS port, ctype, sign, e.carrier, location AS bus,
    country, b.carrier AS bus_carrier, virtual
  FROM properties.connection c
  JOIN properties.entity e ON e.entity = c.connection.entity
  JOIN properties.bus USING (bus) JOIN "pypsa-eur".bus_location b USING (bus);
CREATE TABLE "pypsa-eur".branches AS
  SELECT entity, ctype, carrier, location0, location1, scope
  FROM (VALUES ('plant', 'L1', 'L1', 'within'), ('plant', 'L1', 'L2', 'between'))
    v(entity, location0, location1, scope)
  JOIN properties.entity USING (entity);
CREATE TABLE attributes.p AS
  SELECT t.snapshot, connection,
    (row_number() OVER (ORDER BY entity, port, id) * (-1) ** id)::DOUBLE AS value
  FROM "pypsa-eur".snapshot t, "pypsa-eur".connection_site
  WHERE t.period < '2050';
CREATE TABLE attributes.p_shed AS
  SELECT snapshot, 'b2' AS bus, 3.0 AS value FROM dimensions.snapshot;
CREATE TABLE "pypsa-eur".entity_site AS
  SELECT row_number() OVER (ORDER BY entity) AS id,
    dense_rank() OVER (ORDER BY bus, bus_carrier, carrier) AS site,
    connection, entity, ctype, sign, carrier, bus, bus_carrier
  FROM "pypsa-eur".connection_site WHERE port = 0 AND NOT virtual;
CREATE TABLE attributes.p_dispatch AS
  SELECT connection.entity AS entity, snapshot, greatest(value, 0) AS value
  FROM attributes.p WHERE connection.entity IN ('battery', 'dam');
CREATE TABLE attributes.marginal_cost AS
  SELECT 'wind' AS entity, snapshot, 10.0 * id AS value FROM "pypsa-eur".snapshot WHERE id <> 2
  UNION ALL SELECT 'battery', snapshot, 5.0 * id FROM "pypsa-eur".snapshot
  UNION ALL SELECT entity, NULL, value
  FROM (VALUES ('wind', 7.0), ('voll', 900.0), ('plant', 3.0), ('tank', 2.0)) v(entity, value);
CREATE TABLE attributes.marginal_cost_shed AS
  FROM (VALUES (2030, 'b2', 800.0), (2040, 'b2', 950.0)) v(period, bus, value);
CREATE TABLE attributes.marginal_price AS
  SELECT bus, snapshot, 20.0 * id + ascii(bus[2]) AS value
  FROM "pypsa-eur".snapshot, properties.bus;
CREATE TABLE attributes.efficiency AS
  SELECT {'entity': 'wind', 'port': 0} AS connection, snapshot, 0.1 * id AS value
  FROM "pypsa-eur".snapshot WHERE id <> 3
  UNION ALL SELECT {'entity': 'wind', 'port': 0}, NULL, 0.8;
CREATE TABLE attributes.co2_emissions AS
  FROM (VALUES ('onwind', 0.2), ('VOLL', 0.3), ('hydro', 0.4)) v(carrier, value);
CREATE TABLE attributes.period_weighting_years AS
  FROM (VALUES (2030, 10.0), (2040, 5.0), (2050, 10.0)) v(period, value);
CREATE TABLE attributes.capital_cost AS
  SELECT entity, 1e5 * length(entity) AS value FROM properties.entity WHERE ctype <> 'Load';
CREATE TABLE attributes.p_nom_opt AS
  SELECT entity, CASE entity WHEN 'dam' THEN 'inf'::DOUBLE ELSE 40.0 END AS value
  FROM properties.entity WHERE ctype NOT IN ('Load', 'Store');
CREATE TABLE attributes.s_nom_opt AS FROM attributes.p_nom_opt WHERE false;
CREATE TABLE attributes.e_nom_opt AS SELECT 'tank' AS entity, 60.0 AS value;
CREATE TABLE attributes.build_year AS
  FROM (VALUES ('dam', 2040), ('tank', 2030)) v(entity, value);
CREATE TABLE attributes.lifetime AS SELECT 'tank' AS entity, 15.0 AS value;
CREATE TABLE attributes.active AS SELECT 'wind' AS entity, true AS value;`;

const result = new RecordHandle("project", "store", "base", new Map()).withRevision("solved");
const roles = { variable: ["onwind"], shedding: "VOLL" };

beforeAll(async () => {
  const module = createRequire(import.meta.url).resolve(
    "@duckdb/duckdb-wasm/dist/duckdb-base.wasm",
  );
  const base = { mainModule: module, mainWorker: "" };
  const database = await createDuckDB({ base }, new VoidLogger(), NODE_RUNTIME);
  await database.instantiate(() => {});
  const connection = database.connect();
  duckdb.run = (sql) =>
    connection
      .query(sql)
      .toArray()
      .map((row) => row.toJSON());
  duckdb.run("ATTACH ':memory:' AS manta");
  duckdb.run(`CREATE SCHEMA ${result.prefix}`);
  for (const schema of ["attributes", "dimensions", "properties", '"pypsa-eur"'])
    duckdb.run(`CREATE SCHEMA ${result.prefix}.${schema}`);
  duckdb.run(
    RECORD.replace(/(attributes|dimensions|properties|"pypsa-eur")\./g, `${result.prefix}.$1.`),
  );
  await recordResultSource.loadPeriods(result);
});

beforeEach(() => {
  duckdb.asked.length = 0;
  duckdb.filled.length = 0;
});

const total = (
  groupBy: string[],
  where: CustomQuery["where"] = follow(
    "period",
    "time_range",
    "week",
    "month",
    "buses",
    "bus_carriers",
    "carriers",
  ),
): CustomQuery => ({
  table: "energy_balance",
  aggregate: "sum",
  groupBy,
  where,
  orderBy: null,
  limit: null,
});

/** A total of one of the other tables of energies. */
const totalOf = (
  table: string,
  groupBy: string[],
  where = follow("period", "buses", "carriers"),
): CustomQuery => ({ ...total(groupBy, where), table });

const sharesOf = (aggregate: Aggregate, groupBy: string[]): CustomQuery => ({
  ...totalOf("electricity_shares", groupBy, follow("period", "buses")),
  aggregate,
});
const IN_2040 = { period: "2040" };

const ask = (query: CustomQuery, filters: Partial<InspectFilters> = {}) =>
  recordResultSource.runQuery(result, {
    query,
    filters: { ...EMPTY_FILTERS, ...filters },
    roles,
  });

/** Expects the element of `query` to show what its session SQL returns. */
async function expectSessionRows(query: CustomQuery, filters: Partial<InspectFilters>) {
  const request = { query, filters: { ...EMPTY_FILTERS, ...filters }, roles };
  const expected = duckdb.run(await reproducingSql(result, request)) as {
    x?: string;
    s?: string;
    value: number | null;
  }[];

  const { xLabels, series } = await ask(query, filters);

  const shown = series.flatMap(({ name, values }) =>
    values.flatMap((value, index) =>
      value === null
        ? []
        : [[xLabels[index], query.groupBy.length > 1 ? name : "", value.toPrecision(3)]],
    ),
  );
  const computed = expected.flatMap(({ x, s, value }) =>
    value === null ? [] : [[x ?? "", s ?? "", value.toPrecision(3)]],
  );
  expect(shown.sort()).toEqual(computed.sort());
}

const IN_LATEST = { column: "period", values: [LATEST_PERIOD] };

describe("an energy total read from the browser's table", () => {
  it.each<[string, CustomQuery, Partial<InspectFilters>]>([
    [
      "the average per period, over periods without rows too",
      total(["bus_carrier", "carrier"]),
      {},
    ],
    ["one number", total([]), {}],
    ["a group per period", total(["period", "component"]), {}],
    ["the period filter", total(["bus", "carrier"]), { period: "2030" }],
    [
      "a bus and a carrier of the buses",
      total(["carrier"]),
      { buses: ["L2"], busCarriers: ["AC"] },
    ],
    ["a carrier group", total(["bus"]), { carriers: ["wind"] }],
    ["a country with one bus of a location", total(["bus", "country"]), { countries: ["DE"] }],
    ["the rows' own country", total(["bus"], follow("countries")), { countries: ["FR"] }],
    [
      "two periods picked",
      total(["carrier"], [{ column: "period", values: ["2030", "2040"] }]),
      {},
    ],
    ["the record's latest period, which has no rows", total(["carrier"], [IN_LATEST]), {}],
    ["supply, without the gas well at no real place", totalOf("supply", ["bus", "carrier"]), {}],
    ["supply in a country", totalOf("supply", ["period", "carrier"]), { countries: ["DE"] }],
    ["both shares per period", sharesOf("sum", ["period", "measure"]), {}],
    ["the shares' average over periods", sharesOf("avg", ["measure"]), {}],
    ["the largest share", sharesOf("max", []), {}],
    ["the shares in a country", sharesOf("avg", ["period", "measure"]), { countries: ["DE"] }],
    [
      "the shares at a bus in a period",
      sharesOf("avg", ["measure"]),
      { buses: ["L2"], ...IN_2040 },
    ],
    ["withdrawal", totalOf("withdrawal", ["bus", "carrier"]), { period: "2040" }],
    ["withdrawal at a bus without loads", totalOf("withdrawal", ["carrier"]), { buses: ["L1"] }],
    [
      "branch flow, from a link's input to its far output only",
      totalOf("branch_flow", ["bus0", "bus1"], follow("period", "carriers")),
      {},
    ],
    [
      "branch flow in a period",
      totalOf("branch_flow", ["component", "carrier"], follow("period")),
      { period: "2030" },
    ],
  ])("has the session's rows for %s", async (_name, query, filters) => {
    await expectSessionRows(query, filters);
  });

  it("asks the session only to fill the table, whatever the filters on it", async () => {
    await ask(total(["carrier"]));
    duckdb.asked.length = 0;
    duckdb.filled.length = 0;

    await ask(total(["bus"]), { period: "2030", buses: ["L1"], countries: ["DE"] });

    expect([...duckdb.asked, ...duckdb.filled], "the table it filled before answers").toEqual([]);
  });

  it.each<[string, Partial<CustomQuery>, Partial<InspectFilters>]>([
    ["a time series", { groupBy: ["snapshot", "carrier"] }, {}],
    ["an average", { aggregate: "avg" }, {}],
    ["an extreme", { aggregate: "max" }, {}],
    ["power", { table: "power_balance" }, {}],
    ["a time range", {}, { timeRange: [1, 31] }],
    ["a week", {}, { week: 1 }],
    ["a month", {}, { month: 7 }],
    ["emissions in a month", { table: "emissions", where: follow("month") }, { month: 7 }],
  ])("is not used for %s", async (_name, change, filters) => {
    await ask({ ...total(["carrier"]), ...change }, filters);

    expect(duckdb.filled, "no table is filled for it").toEqual([]);
    expect(duckdb.asked, "the session answers it").toHaveLength(1);
  });
});

describe("a yearly total of costs, sales or emissions read from the browser's table", () => {
  const YEARLY: CustomQuery[] = [
    totalOf("component_costs", ["component", "cost_type"], follow("period", "buses")),
    totalOf("carrier_costs", ["carrier", "cost_type"]),
    { ...totalOf("cost_per_mwh", ["period"], follow("period")), aggregate: "avg" },
    totalOf("lcoe", ["carrier", "cost_type"], follow("period", "carriers")),
    totalOf("revenue", ["bus", "carrier"]),
    { ...totalOf("capture_price", ["carrier"]), aggregate: "avg" },
    totalOf("emissions", ["period", "carrier"]),
    totalOf("cumulative_emissions", ["bus", "carrier"], follow("buses", "carriers")),
  ];
  const FILTERS: Partial<InspectFilters>[] = [
    {},
    { buses: ["L1"] },
    { countries: ["DE"] },
    { carriers: ["onwind"] },
    { period: "2030" },
  ];

  it.each(
    YEARLY.flatMap((query) => FILTERS.map((filters) => [query.table, filters, query] as const)),
  )("has the session's rows of %s under %o", async (_table, filters, query) => {
    await expectSessionRows(query, filters);

    expect((await ask(query, filters)).series, "there is something to compare").not.toEqual([]);
  });

  it("keeps an infinite cost, where its filters do not leave it out", async () => {
    const cost = totalOf("component_costs", [], follow("period", "buses"));

    expect((await ask(cost)).series[0].values).toEqual([Infinity]);
    expect((await ask(cost, { buses: ["L1"] })).series[0].values[0]).toBeLessThan(Infinity);
  });

  it("is filled again for another shedding carrier, except the emissions", async () => {
    const askAll = (shedding: string) =>
      Promise.all(
        YEARLY.map((query) =>
          recordResultSource.runQuery(result, {
            query,
            filters: EMPTY_FILTERS,
            roles: { variable: [], shedding },
          }),
        ),
      );
    await askAll("VOLL");
    duckdb.filled.length = 0;
    await askAll("another carrier of this test only");

    expect(duckdb.filled, "once for costs and once for sales").toHaveLength(2);
  });

  /**
   * In 2030 the tank has a power of -25 and 26 MW, at an objective weight of 1.6e6 and 2.2e6: at
   * 2 €/MWh it costs 34.4 M€. Its 60 MWh cost 4e5 € each.
   */
  it("charges the dispatch by the weights of the objective, and the capacity once", async () => {
    const tank = { column: "carrier", values: ["H2 store"] };
    const query = {
      ...totalOf("carrier_costs", ["cost_type"]),
      where: [...follow("period"), tank],
    };
    const { xLabels, series } = await ask(query, { period: "2030" });
    const costs = Object.fromEntries(xLabels.map((label, i) => [label, series[0].values[i]]));

    expect(costs, "in billion € a year").toEqual({ Capex: 0.024, Opex: 0.0344 });
  });

  /**
   * `wind` (0.2 t/MWh) runs at an efficiency of 0.1 and 0.2 in 2030, and at its constant of 0.8 in
   * 2040; `voll` (0.3 t/MWh, half its power) has none. Their power × hours in 2030 are -40 × 1e6 and
   * 41 × 7e6, and -34 × 1e6 and 35 × 7e6; in 2040 they are -42 × 7e6 and -36 × 7e6.
   */
  it("divides the power by the efficiency of the snapshot, else the constant, else 1", async () => {
    const { xLabels, series } = await ask(totalOf("emissions", ["period", "carrier"]));
    const emitted = Object.fromEntries(series.map(({ name, values }) => [name, values]));

    expect(xLabels).toEqual(["2030", "2040"]);
    expect(emitted, "in Mt, to three digits").toEqual({
      onwind: [207, -73.5],
      VOLL: [31.6, -37.8],
    });
  });
});

describe("the electricity shares", () => {
  /**
   * Delivered in 2030, power × hours: at L1 wind 287, VOLL 122.5, the battery 14 and the plant 16;
   * at L2 the dam 77, the turbine 31, load shed 24 and the plant 22.
   */
  it.each<[string, Partial<InspectFilters>, number[]]>([
    ["the whole system", {}, [67.2, 12]],
    ["a country", { countries: ["DE"] }, [70.1, 7.33]],
    ["a location", { buses: ["L2"] }, [58.3, 91.7]],
  ])("of %s are of what is generated there", async (_place, filters, shares) => {
    const { xLabels, series } = await ask(sharesOf("avg", ["measure"]), {
      period: "2030",
      ...filters,
    });

    expect(xLabels).toEqual(["Renewable share", "Storage reliance"]);
    expect(series[0].values).toEqual(shares);
  });
});

describe("the table of a result", () => {
  it("is filled once for all charts of a tab that ask together", async () => {
    const roles = { variable: [], shedding: "a carrier of this test only" };
    await Promise.all(
      [["bus"], ["carrier"], ["period"]].map((group) =>
        recordResultSource.runQuery(result, { query: total(group), filters: EMPTY_FILTERS, roles }),
      ),
    );

    expect(duckdb.filled).toHaveLength(1);
  });

  it("follows the project's load shedding carrier", async () => {
    const asked = { query: total(["carrier"]), filters: EMPTY_FILTERS };
    const label = async (shedding: string) =>
      (await recordResultSource.runQuery(result, { ...asked, roles: { variable: [], shedding } }))
        .xLabels;

    expect(await label("VOLL")).not.toContain("VOLL");
    expect(await label("load"), "VOLL is a carrier like others now").toContain("VOLL");
  });

  it.each([
    "energy_balance",
    "supply",
    "withdrawal",
    "branch_flow",
    "electricity_shares",
    "component_costs",
    "carrier_costs",
    "cost_per_mwh",
    "lcoe",
    "revenue",
    "capture_price",
    "emissions",
    "cumulative_emissions",
  ])("answers the built-in totals of %s", async (table) => {
    const charts = Object.values(BUILT_IN_ELEMENT_SPECS)
      .flatMap(({ query, overlay }) => (overlay ? [query, overlay] : [query]))
      .filter((query) => query.table === table && !query.groupBy.includes("snapshot"));
    await Promise.all(charts.map((query) => ask(query)));

    expect(charts.length, "there are some").toBeGreaterThan(0);
    expect(duckdb.asked, "none of them asks the session").toEqual([]);
  });
});
