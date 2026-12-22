// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeAll, describe, expect, it, vi } from "vitest";
import { RecordHandle } from "../../../project/lib/record-server/handle";
import { atRecord, changeEntity, createRecord, duckdb, openDuckDb } from "../fake-record";
import { runResultSql } from "../result-sql";

vi.mock("../../../project/lib/record-server/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../project/lib/record-server/client")>()),
  ...(await import("../fake-record")).fakeClient,
}));
vi.mock(
  "../../../project/lib/record-server/api",
  async () => (await import("../fake-record")).fakeApi,
);

const result = new RecordHandle("project", "store", "base", new Map()).withRevision("priced");
const roles = { variable: ["onwind"], shedding: "VOLL" };

/**
 * What the expected values below are worked out from. 2030 has two snapshots, of 1 and 2 hours,
 * which count 10 and 40 times in the objective; 2040 has one of 3 hours. 2050 was not dispatched.
 *
 * At L1, `wind` has 4 MW at a sign of 0.5, so 2 MW. It could produce 1 and 1.5 MW and produces 0.5
 * and 1 MW. `voll` sheds 4 MW × 0.5. `battery` has 5 MW × 0.5, charges at 2 and discharges at 4 MW.
 * `plant` draws 4 MW for 3 MW of H2. `cable` has the carrier of `spare`.
 *
 * At L2, `spare` (OCGT) produces 3 MW of 5, `demand` draws 6 MW, `idle` has a capacity of 2 MW at a
 * sign of -1, `roof` one of 6 MW and `dam` one of 7 MW: 20 MW, as only wind is variable. Beside
 * `voll`, 3 MW are shed at L2 and 1 MW at L1.
 */
const PRICED = `
UPDATE "pypsa-eur".snapshot SET duration = id, objective_weight = 10 * id * id;
${changeEntity("wind", "sign = 0.5")}
${changeEntity("battery", "sign = 0.5")}
${changeEntity("idle", "sign = -1")}
${changeEntity("cable", "carrier = 'OCGT'")}
UPDATE attributes.p_nom_opt SET value = CASE entity WHEN 'spare' THEN 5 ELSE 2 END WHERE entity IN ('spare', 'idle');
DELETE FROM attributes.p_max_pu WHERE entity = 'idle';
INSERT INTO attributes.p_shed SELECT snapshot, 'b1', 1 FROM dimensions.snapshot;
INSERT INTO attributes.marginal_cost_shed VALUES (2030, 'b2', 100), (2040, 'b2', 200), (NULL, 'b1', 50);
CREATE TABLE attributes.p_dispatch AS
  SELECT connection.entity AS entity, snapshot, greatest(value, 0) AS value
  FROM attributes.p WHERE connection.entity = 'battery';
CREATE TABLE attributes.marginal_cost AS
  SELECT 'wind' AS entity, snapshot, 3.0 AS value FROM "pypsa-eur".snapshot WHERE id = 1
  UNION ALL SELECT entity, NULL, value
  FROM (VALUES ('wind', 5.0), ('spare', 7.0), ('voll', 2.0), ('battery', 1.0)) v(entity, value);
CREATE TABLE attributes.capital_cost AS
  FROM (VALUES ('spare', 100.0), ('cable', 1000.0), ('voll', 1.0)) v(entity, value);
CREATE TABLE attributes.marginal_price AS
  SELECT bus, snapshot, CASE bus WHEN 'b1 H2' THEN 10.0 ELSE 50.0 END AS value
  FROM dimensions.snapshot, properties.bus;
CREATE TABLE attributes.efficiency AS
  SELECT {'entity': 'plant', 'port': 1} AS connection, NULL::STRUCT(period INT, timestep TIMESTAMP) AS snapshot, 0.7 AS value;`;

beforeAll(async () => {
  await openDuckDb();
  createRecord(result, {
    snapshots: `VALUES (2030, TIMESTAMP '2030-01-02'), (2030, TIMESTAMP '2030-07-02'),
      (2040, TIMESTAMP '2040-07-02'), (2050, TIMESTAMP '2050-01-02')`,
    power: `CASE entity WHEN 'wind' THEN id WHEN 'voll' THEN 4 WHEN 'spare' THEN 3 WHEN 'demand' THEN 6
      WHEN 'battery' THEN CASE id WHEN 1 THEN -2 ELSE 4 END
      WHEN 'plant' THEN CASE connection.port WHEN 0 THEN 4 WHEN 1 THEN -3 ELSE 0 END ELSE 0 END`,
    missing:
      "entity NOT IN ('wind', 'voll', 'spare', 'idle', 'demand', 'battery', 'plant') OR (entity = 'battery' AND id = 3)",
  });
  duckdb.run(atRecord(PRICED, result));
});

/** `value` per `label` of the rows of a query that are not 0, to four digits. */
async function valuesBy(query: string, label: string, value: string, where: string, as = roles) {
  const rows = await runResultSql<{ label: string | null; value: number | null }>(
    result,
    `SELECT ${label} AS label, (${value})::DOUBLE AS value FROM ${query} WHERE ${where} GROUP BY ALL`,
    as,
  );
  return Object.fromEntries(
    rows.flatMap(({ label, value }) =>
      value === 0 ? [] : [[String(label), value && Number(value.toPrecision(4))]],
    ),
  );
}

const MWH = "sum(value) * 1e6";
const EUR = "sum(value) * 1e9";
const MW = "sum(value) * 1e3";
const MWH_OF_GW = "sum(value * duration) * 1e3";
const AVERAGE = "sum(value * duration) / sum(duration)";

describe("the values of a built-in query", () => {
  it.each<[string, string, string, Record<string, number | null>]>([
    ["supply", "carrier", MWH, { onwind: 2.5, OCGT: 9, "Load shedding": 18 }],
    ["withdrawal", "carrier", MWH, { null: 18 }],
    [
      "dispatch",
      "carrier || ' at ' || bus_carrier",
      MWH_OF_GW,
      { "onwind at AC": 2.5, "OCGT at AC": 9, "Load shedding at AC": 18, "battery at AC": 3 },
    ],
    ["load", "bus_carrier", MWH_OF_GW, { AC: 18 }],
    [
      "energy_balance",
      "component || ' ' || bus_carrier",
      MWH,
      {
        "Generator AC": 17.5,
        "Bus AC": 12,
        "Load AC": -18,
        "StorageUnit AC": 3,
        "Link AC": -12,
        "Link H2": 9,
      },
    ],
    [
      "energy_flow",
      "source || ' → ' || target",
      MWH,
      {
        "onwind → AC": 2.5,
        "OCGT → AC": 9,
        "Load shedding → AC": 18,
        "battery → AC": 3,
        "AC → demand": 18,
      },
    ],
    ["demand_weighted_price", "location", "any_value(weight)", { L2: 18 }],
    ["revenue", "carrier", MWH, { onwind: 2250, OCGT: 7500, battery: 4000 }],
    ["capture_price", "carrier", "sum(weight)", { onwind: 2.5, OCGT: 9, battery: 4 }],
    [
      "capacity",
      "component || ' ' || carrier",
      MW,
      {
        "Generator onwind": 2,
        "Generator solar": 6,
        "Generator OCGT": 5,
        "Generator nuclear": 2,
        "StorageUnit battery": 2.5,
        "StorageUnit hydro": 7,
        "Link H2 plant": 20,
        "Link OCGT": 10,
      },
    ],
    ["energy_capacity", "carrier", MW, { "H2 store": 50 }],
    ["storage_level", "carrier", AVERAGE, { battery: 41.67, hydro: 1.429, "H2 store": 76.67 }],
    ["curtailment", "carrier", MWH, { onwind: 1.5 }],
    ["variable_curtailment", "carrier", MWH, { onwind: 1.5 }],
    [
      "capacity_factor",
      "carrier || ' ' || share",
      AVERAGE,
      { "onwind Generated": 41.67, "onwind Curtailed": 25, "OCGT Generated": 60 },
    ],
    [
      "utilisation",
      "carrier",
      AVERAGE,
      { "battery charging": 13.33, "battery discharging": 53.33, "H2 plant": 20 },
    ],
    ["residual_load", "quantity", MWH_OF_GW, { Load: 18, Residual: 14 }],
    [
      "shedding_balance",
      "location || ' ' || quantity",
      "max(value) * 1e3",
      {
        "L1 Firm capacity": 2.5,
        "L1 Load shed": 3,
        "L1 Residual load": -1,
        "L2 Firm capacity": 20,
        "L2 Load shed": 3,
        "L2 Residual load": 6,
      },
    ],
    ["unserved_energy", "location", "sum(value) * 1e3", { L2: 9 }],
    ["unserved_share", "location", "max(value)", { L2: 50 }],
    [
      "merit_order",
      "coalesce(carrier, '') || ' ' || quantity",
      MWH_OF_GW,
      {
        "onwind Available": 4,
        "onwind Generated": 2.5,
        "onwind Available × cost": 18,
        "OCGT Available": 15,
        "OCGT Generated": 9,
        "OCGT Available × cost": 105,
        "nuclear Available": -6,
        "load Demand": 18,
        "load Demand × price": 126,
        "H2 plant Demand": 12,
        "H2 plant Demand × price": 84,
      },
    ],
    [
      "carrier_costs",
      "cost_type || ' ' || carrier",
      EUR,
      {
        "Capex OCGT": 10500,
        "Opex onwind": 430,
        "Opex OCGT": 1050,
        "Opex battery": 160,
        "Opex Load shedding": 17900,
      },
    ],
    [
      "component_costs",
      "component",
      EUR,
      { Generator: 2380, StorageUnit: 160, Bus: 17500, Link: 10000 },
    ],
    ["cost_per_mwh", "'all'", "sum(value)", { all: 1669 }],
    [
      "lcoe",
      "cost_type || ' ' || carrier",
      "sum(value)",
      { "Capex OCGT": 55.56, "Opex OCGT": 116.7, "Opex onwind": 172, "Opex nuclear": null },
    ],
  ])("%s of 2030, by %s", async (query, label, value, expected) => {
    expect(await valuesBy(query, label, value, "period = '2030'")).toEqual(expected);
  });

  it("are shares of 0 where nothing that qualifies generates", async () => {
    const shares = runResultSql(
      result,
      "SELECT measure, value FROM electricity_shares WHERE period = '2040' ORDER BY measure",
      { variable: [], shedding: "VOLL" },
    );
    expect(await shares).toEqual([
      { measure: "Renewable share", value: 0 },
      { measure: "Storage reliance", value: 0 },
    ]);
  });

  it("have no period that was not dispatched, though it has rows of p_shed", async () => {
    expect(Object.keys(await valuesBy("energy_balance", "period", MWH, "true")).sort()).toEqual([
      "2030",
      "2040",
    ]);
  });

  it.each<[string, string, string, Record<string, number>]>([
    ["capacity", "component", MW, { Link: 10 }],
    ["carrier_costs", "cost_type", EUR, { Capex: 10000 }],
  ])("of %s leave out the shedding generators, not the cable of their carrier", async (...row) => {
    const [query, label, value, expected] = row;
    const shown = await valuesBy(query, label, value, "period = '2030' AND carrier = 'OCGT'", {
      variable: [],
      shedding: "OCGT",
    });
    expect(shown).toEqual(expected);
  });
});
