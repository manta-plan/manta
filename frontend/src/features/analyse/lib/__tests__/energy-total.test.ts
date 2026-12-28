// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { RecordHandle } from "../../../project/lib/record-server/handle";
import { BUILT_IN_ELEMENT_SPECS, follow } from "../built-in-element-specs";
import { LATEST_PERIOD, type Aggregate, type CustomQuery } from "../custom-query";
import { EMPTY_FILTERS, type InspectFilters } from "../inspect-filters";
import { expectSessionAnswer, valuesOf } from "../expect-session-answer";
import { atRecord, createRecord, duckdb, openDuckDb, stepSelections } from "../fake-record";
import { recordResultSource } from "../record-result-source";
import { BUILT_IN_QUERIES } from "../result-queries";

vi.mock("../../../project/lib/record-server/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../project/lib/record-server/client")>()),
  ...(await import("../fake-record")).fakeClient,
}));
vi.mock(
  "../../../project/lib/record-server/api",
  async () => (await import("../fake-record")).fakeApi,
);

const result = new RecordHandle("project", "store", "base", new Map()).withRevision("solved");
const roles = { variable: ["onwind"], shedding: "VOLL" };

/**
 * What the costs and sales read beside the shared record. A snapshot counts by other weights in
 * hours and in the objective. The marginal cost and the efficiency of `wind` vary over time, with a
 * constant where they have no value, and `voll` emits without an efficiency; from 2040 on, `dam`
 * has an infinite capacity.
 */
const COSTS = `
UPDATE "pypsa-eur".snapshot SET objective_weight = 1e6 + 3e5 * day(snapshot.timestep) * id;
CREATE TABLE attributes.p_dispatch AS
  SELECT connection.entity AS entity, snapshot, greatest(value, 0) AS value
  FROM attributes.p WHERE connection.entity IN ('battery', 'dam');
CREATE TABLE attributes.marginal_cost AS
  SELECT 'wind' AS entity, snapshot, 10.0 * id AS value FROM "pypsa-eur".snapshot WHERE id <> 2
  UNION ALL SELECT 'battery', snapshot, 5.0 * id FROM "pypsa-eur".snapshot
  UNION ALL SELECT entity, NULL, value
  FROM (VALUES ('wind', 7.0), ('voll', 900.0), ('plant', 3.0), ('tank', 2.0)) v(entity, value);
CREATE OR REPLACE TABLE attributes.marginal_cost_shed AS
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
CREATE OR REPLACE TABLE attributes.p_nom_opt AS
  SELECT entity, CASE entity WHEN 'dam' THEN 'inf'::DOUBLE ELSE 40.0 END AS value
  FROM properties.entity WHERE ctype NOT IN ('Load', 'Store');
CREATE OR REPLACE TABLE attributes.s_nom_opt AS FROM attributes.p_nom_opt WHERE false;
CREATE OR REPLACE TABLE attributes.e_nom_opt AS SELECT 'tank' AS entity, 60.0 AS value;
CREATE OR REPLACE TABLE attributes.build_year AS
  FROM (VALUES ('dam', 2040), ('tank', 2030)) v(entity, value);
CREATE OR REPLACE TABLE attributes.lifetime AS SELECT 'tank' AS entity, 15.0 AS value;
CREATE OR REPLACE TABLE attributes.active AS SELECT 'wind' AS entity, true AS value;`;

beforeAll(async () => {
  await openDuckDb();
  createRecord(result);
  duckdb.run(atRecord(COSTS, result));
  await recordResultSource.loadSolvedPeriods(result);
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

/** The values to three significant digits, as Analyse shows them. */
const toThreeDigits = (values: (number | null)[]) =>
  values.map((value) => (value === null ? null : Number(value.toPrecision(3))));

/** Expects the element of `query` to show what its session SQL returns. */
const expectSessionRows = (query: CustomQuery, filters: Partial<InspectFilters>) =>
  expectSessionAnswer(result, { query, filters: { ...EMPTY_FILTERS, ...filters }, roles });

const IN_LATEST = { column: "period", values: [LATEST_PERIOD] };

describe("an energy total read from the browser's table", () => {
  it.each<[string, CustomQuery, Partial<InspectFilters>]>([
    ["the average of the periods the run solved", total(["bus_carrier", "carrier"]), {}],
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
    ["the latest period the run solved", total(["carrier"], [IN_LATEST]), {}],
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

describe("a result that solved two of the record's three periods", () => {
  const valuesBy = async (query: CustomQuery, filters: Partial<InspectFilters> = {}) =>
    valuesOf(await ask(query, filters), query.groupBy.length > 1);

  it("lists only the periods it solved, beside the record's", async () => {
    expect(await recordResultSource.loadSolvedPeriods(result)).toEqual(["2030", "2040"]);
    expect(await recordResultSource.loadPeriods(result)).toEqual(["2030", "2040", "2050"]);
  });

  it.each<[string, Partial<InspectFilters>]>([
    ["from the browser's table", {}],
    ["from the session", { timeRange: [1, 366] }],
  ])("averages a year over those periods only, %s", async (_name, filters) => {
    const year = await valuesBy(total(["carrier"]), filters);
    const perPeriod = await valuesBy(total(["carrier", "period"]), filters);

    expect(Object.keys(year), "there are some").not.toEqual([]);
    for (const [label, value] of Object.entries(year)) {
      const carrier = label.split("|")[0];
      const solved =
        ((perPeriod[`${carrier}|2030`] ?? 0) + (perPeriod[`${carrier}|2040`] ?? 0)) / 2;
      expect(
        Math.abs(value - solved),
        `${carrier} is ${value}, the average of 2030 and 2040 (${solved}), not of 2050 too`,
      ).toBeLessThanOrEqual(0.01 * Math.abs(solved));
    }
  });

  it("divides two picked periods by the one of them it solved", async () => {
    const picked = total(["carrier"], [{ column: "period", values: ["2040", "2050"] }]);

    expect(await valuesBy(picked)).toEqual(await valuesBy(total(["carrier"]), IN_2040));
  });

  it("reads the latest period as the last it solved", async () => {
    const latest = await valuesBy(total(["carrier"], [IN_LATEST]));

    expect(Object.keys(latest), "2040 has rows").not.toEqual([]);
    expect(latest).toEqual(await valuesBy(total(["carrier"]), IN_2040));
  });

  it.each(["capacity", "carrier_costs"])(
    "shows no value of %s in a period it did not solve",
    async (table) => {
      const { xLabels } = await ask(totalOf(table, ["period"], follow("period")));

      expect(xLabels, "2050 was not solved").toEqual(["2030", "2040"]);
    },
  );
});

describe("a dispatch of 2050 alone, after an expansion over 2030, 2040 and 2050", () => {
  const dispatch = result.withRevision("dispatch");
  const valuesIn = async (filters: Partial<InspectFilters>) => {
    const request = { query: total(["carrier"]), filters: { ...EMPTY_FILTERS, ...filters }, roles };
    return valuesOf(await recordResultSource.runQuery(dispatch, request), false);
  };

  beforeAll(() => {
    createRecord(dispatch);
    duckdb.run(
      atRecord(
        `INSERT INTO attributes.p
          SELECT t.snapshot, connection, 7.0 * (1 + port)
          FROM "pypsa-eur".snapshot t, "pypsa-eur".connection_site
          WHERE t.period = '2050'`,
        dispatch,
      ),
    );
    stepSelections.dispatch = { period: 2050 };
  });

  it("lists 2050 alone, though its p has the expansion's 2030 and 2040 too", async () => {
    const held = duckdb.run(
      atRecord("SELECT DISTINCT snapshot.period::VARCHAR AS period FROM attributes.p", dispatch),
    ) as { period: string }[];

    expect(
      held.map(({ period }) => period).toSorted(),
      "the revision keeps the p of every period the expansion solved",
    ).toEqual(["2030", "2040", "2050"]);
    expect(
      await recordResultSource.loadSolvedPeriods(dispatch),
      "only the period the dispatch step selected is solved",
    ).toEqual(["2050"]);
  });

  it.each<[string, Partial<InspectFilters>]>([
    ["from the browser's table", {}],
    ["from the session", { timeRange: [1, 366] }],
  ])(
    "reads a year as 2050, not as the average of the three periods, %s",
    async (_name, filters) => {
      const year = await valuesIn(filters);

      expect(Object.keys(year), "2050 has rows").not.toEqual([]);
      expect(year, "the year is the one period the step solved").toEqual(
        await valuesIn({ ...filters, period: "2050" }),
      );
      expect(
        await valuesIn({ ...filters, period: "2040" }),
        "2040 is the expansion's, not the dispatch's",
      ).toEqual({});
    },
  );

  it("shows no capacity in the periods that only the expansion solved", async () => {
    const capacity = totalOf("capacity", ["period"], follow("period"));
    const request = { query: capacity, filters: EMPTY_FILTERS, roles };
    const { xLabels } = await recordResultSource.runQuery(dispatch, request);

    expect(xLabels, "2030 and 2040 were solved by the expansion step").toEqual(["2050"]);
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
    const emitted = Object.fromEntries(
      series.map(({ name, values }) => [name, toThreeDigits(values)]),
    );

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
    expect(toThreeDigits(series[0].values), "to three digits").toEqual(shares);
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

  it.each(BUILT_IN_QUERIES.filter((query) => query.total).map((query) => query.name))(
    "answers the built-in totals of %s",
    async (table) => {
      const charts = Object.values(BUILT_IN_ELEMENT_SPECS)
        .flatMap(({ query, overlay }) => (overlay ? [query, overlay] : [query]))
        .filter((query) => query.table === table && !query.groupBy.includes("snapshot"));
      await Promise.all(charts.map((query) => ask(query)));

      expect(charts.length, "there are some").toBeGreaterThan(0);
      expect(duckdb.asked, "none of them asks the session").toEqual([]);
    },
  );
});
