// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { createRequire } from "node:module";
import { createDuckDB, NODE_RUNTIME, VoidLogger } from "@duckdb/duckdb-wasm/blocking";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { DEFAULT_CARRIER_ROLES } from "../../../analyse/lib/carrier-roles";
import { RecordHandle } from "../../../project/lib/record-server/handle";
import { ALL_LOCATIONS } from "../../level";
import { loadLocationRows } from "../../table/table-queries";
import { treeBuses, treeLocations } from "../tree-queries";

const handle = new RecordHandle("project", "store", "counts", new Map());
const { prefix } = handle;

/**
 * L1 has an AC and an H2 bus, L2 an AC bus and L3 a bus with nothing attached. The link `plant` has
 * two ports at L1 and one at L2, the gas well is at a virtual location, `adrift` has no bus, and
 * `old` is retired before 2030.
 */
const RECORD = `
CREATE TABLE ${prefix}.dimensions.snapshot AS SELECT {'timestep': TIMESTAMP '2030-01-01'} AS snapshot;
CREATE TABLE ${prefix}.properties.entity AS SELECT *, NULL::DOUBLE AS sign
  FROM (VALUES ('wind', 'Generator', 'onwind'), ('old', 'Generator', 'coal'), ('well', 'Generator', 'gas'),
    ('adrift', 'Generator', 'gas'), ('demand', 'Load', NULL), ('plant', 'Link', 'H2 plant'),
    ('cable', 'Line', 'AC')) v(entity, ctype, carrier);
CREATE TABLE ${prefix}."pypsa-eur".bus_location AS
  FROM (VALUES ('b1', 'AC', 'L1', false), ('b1 H2', 'H2', 'L1', false), ('b2', 'AC', 'L2', false),
    ('b3', 'AC', 'L3', false), ('gas', 'gas', 'EU', true)) v(bus, carrier, location, virtual);
CREATE TABLE ${prefix}."pypsa-eur".locations AS
  SELECT DISTINCT location FROM ${prefix}."pypsa-eur".bus_location WHERE NOT virtual;
CREATE TABLE ${prefix}."pypsa-eur".attached AS
  FROM (VALUES ('wind', 'b1', 'L1'), ('old', 'b1', 'L1'), ('well', 'gas', 'EU'),
    ('demand', 'b2', 'L2')) v(entity, bus, location);
CREATE TABLE ${prefix}."pypsa-eur".branches AS
  FROM (VALUES ('plant', 'b1', 'b1 H2', 'L1', 'L1'), ('plant', 'b1', 'b2', 'L1', 'L2'),
    ('cable', 'b1', 'b2', 'L1', 'L2')) v(entity, bus0, bus1, location0, location1);
CREATE TABLE ${prefix}."pypsa-eur".entity_geometry AS SELECT 'wind' AS entity, 'point' AS kind;
CREATE TABLE ${prefix}.attribute_summary AS
  SELECT *, 'entity' AS dim, NULL::VARCHAR AS bus, false AS is_series
  FROM (VALUES ('wind', 'p_nom', '5'), ('old', 'p_nom', '3'), ('old', 'build_year', '1980'),
    ('old', 'lifetime', '40')) v(label, attribute, constant);`;

/** A DuckDB-Wasm connection, which stands in for the session. */
async function openDuckDb() {
  const mainModule = createRequire(import.meta.url).resolve(
    "@duckdb/duckdb-wasm/dist/duckdb-base.wasm",
  );
  const bundles = { base: { mainModule, mainWorker: "" } };
  const database = await createDuckDB(bundles, new VoidLogger(), NODE_RUNTIME);
  await database.instantiate(() => {});
  return database.connect();
}

beforeAll(async () => {
  const connection = await openDuckDb();
  connection.query("ATTACH ':memory:' AS manta");
  for (const schema of ["", ".properties", ".dimensions", '."pypsa-eur"'])
    connection.query(`CREATE SCHEMA ${prefix}${schema}`);
  connection.query(RECORD);
  vi.spyOn(handle, "serverQuery").mockImplementation(async (sql) =>
    connection
      .query(sql)
      .toArray()
      .map((row) => row.toJSON()),
  );
});

describe("the active entities at each place", () => {
  it.each([
    ["2030", 3],
    ["2010", 4],
  ])(
    "in %s are counted once per location, however many ports they have there",
    async (period, atL1) => {
      expect(await treeLocations(handle, period)).toEqual([
        { location: "L1", entities: atL1 },
        { location: "L2", entities: 3 },
        { location: "L3", entities: 0 },
      ]);
    },
  );

  it.each([
    [
      "L1",
      [
        { bus: "b1", carrier: "AC", entities: 3 },
        { bus: "b1 H2", carrier: "H2", entities: 1 },
      ],
    ],
    ["L3", [{ bus: "b3", carrier: "AC", entities: 0 }]],
  ])("are counted at each bus of %s", async (location, buses) => {
    expect(await treeBuses(handle, "2030", location)).toEqual(buses);
  });

  it.each([
    [[], ["L1", "L2", "L3"]],
    [
      ["L2", "L3"],
      ["L2", "L3"],
    ],
  ])("add up in the locations table with %j selected", async (locations, shown) => {
    const scope = { level: ALL_LOCATIONS, period: "", timeWindow: null, locations };
    const rows = await loadLocationRows(
      { handle, scope, roles: DEFAULT_CARRIER_ROLES },
      () => false,
    );

    const all = [
      { location: "L1", entities: 4, located: 1, lines: 1, gen_capacity: 8 },
      { location: "L2", entities: 3, located: 0, lines: 1, gen_capacity: null },
      { location: "L3", entities: 0, located: 0, lines: 0, gen_capacity: null },
    ];
    expect(rows).toMatchObject(all.filter(({ location }) => shown.includes(location)));
  });
});
