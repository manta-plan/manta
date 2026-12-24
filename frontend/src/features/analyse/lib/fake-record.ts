// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { createRequire } from "node:module";
import { createDuckDB, NODE_RUNTIME, VoidLogger } from "@duckdb/duckdb-wasm/blocking";
import {
  columnsOf,
  plainRows,
  type QueryTable,
} from "../../project/lib/record-server/arrow-columns";
import type { RecordHandle } from "../../project/lib/record-server/handle";
import type { StepSelection } from "../../../utils/playbookTypes";

// A small record in a real DuckDB-Wasm, which stands in for both the session and the browser's
// DuckDB, for the tests that compare the answers of the two.

export const duckdb = {
  query: (_sql: string): QueryTable => {
    throw new Error("openDuckDb was not called");
  },
  run: (sql: string): unknown[] => plainRows(duckdb.query(sql)),
  /** The SQL each request sent to the session, in order. */
  asked: [] as string[],
  /** The SQL of each table the session filled in the browser, in order. */
  filled: [] as string[],
};

/** What stands in for the functions of record-server/client.ts that run SQL. */
export const fakeClient = {
  browserQuery: async (sql: string) => duckdb.run(sql),
  browserColumns: async (sql: string) => columnsOf(duckdb.query(sql)),
  serverQuery: async (_project: string, sql: string) => {
    duckdb.asked.push(sql);
    return duckdb.run(sql);
  },
  fillBrowserTable: async (_project: string, name: string, sql: string) => {
    duckdb.filled.push(sql);
    duckdb.run(`CREATE TABLE ${name} AS ${sql}`);
  },
};

/** What the step that wrote each revision selected, by revision; a revision not named has no recorded run. */
export const stepSelections: Record<string, StepSelection> = {};

/** What stands in for record-server/api.ts. */
export const fakeApi = {
  onSessionOpened: () => () => {},
  getResultSelection: async (_project: string, _store: string, revision: string) => ({
    selection: stepSelections[revision] ?? null,
  }),
  putRegistration: async () => ({
    views: { attributes: ["p"] },
    manifest: { schema: { attributes: { p: {}, p_shed: {}, marginal_cost_shed: {} } } },
  }),
};

export async function openDuckDb() {
  const module = createRequire(import.meta.url).resolve(
    "@duckdb/duckdb-wasm/dist/duckdb-base.wasm",
  );
  const base = { mainModule: module, mainWorker: "" };
  const database = await createDuckDB({ base }, new VoidLogger(), NODE_RUNTIME);
  await database.instantiate(() => {});
  const connection = database.connect();
  duckdb.query = (sql) => connection.query(sql);
  duckdb.run("ATTACH ':memory:' AS manta");
}

interface RecordShape {
  /** SQL for the rows of period and timestep. */
  snapshots: string;
  /** SQL for the power, from the number `n` of the row, the `id` of the time step and the `entity`. */
  power: string;
  /** SQL for the rows that have no power. */
  missing: string;
}

export const FOUR_SNAPSHOTS: RecordShape = {
  snapshots: `VALUES (2030, TIMESTAMP '2030-01-02'), (2030, TIMESTAMP '2030-07-02'),
    (2040, TIMESTAMP '2040-07-02'), (2050, TIMESTAMP '2050-01-02')`,
  power: "n * (-1) ** id",
  missing: "entity IN ('roof', 'idle', 'spare', 'town') OR (entity = 'demand' AND id = 2)",
};

/**
 * A record of three periods, of which the result dispatched two. Location L1 has buses in two
 * countries, the gas bus is at a virtual location, and the link `plant` has outputs at two
 * locations. Only a store is at the H2 bus, beside links, so H2 is storage. Every port has power
 * of both signs, except where it is `missing`. The time steps are stored in no order.
 */
const recordSql = ({ snapshots, power, missing }: RecordShape) => `
CREATE TABLE dimensions.snapshot AS
  SELECT {'period': period, 'timestep': timestep} AS snapshot
  FROM (${snapshots}) v(period, timestep);
CREATE TABLE "pypsa-eur".snapshot AS
  SELECT row_number() OVER (ORDER BY snapshot) AS id, snapshot, snapshot.period::VARCHAR AS period,
    month(snapshot.timestep) * 1e6 AS duration, 1e0 AS objective_weight
  FROM dimensions.snapshot ORDER BY hash(snapshot);
CREATE TABLE properties.bus AS
  FROM (VALUES ('b1', 'DE'), ('b1 H2', 'FR'), ('b2', 'FR'), ('gas', NULL)) v(bus, country);
CREATE TABLE "pypsa-eur".bus_location AS
  FROM (VALUES ('b1', 'L1', 'AC', false), ('b1 H2', 'L1', 'H2', false), ('b2', 'L2', 'AC', false),
    ('gas', 'EU', 'gas', true)) v(bus, location, carrier, virtual);
CREATE TABLE properties.entity AS
  FROM (VALUES ('wind', 'Generator', NULL, 'onwind'), ('voll', 'Generator', 0.5, 'VOLL'),
    ('demand', 'Load', NULL, NULL), ('roof', 'Generator', NULL, 'solar'), ('town', 'Load', NULL, NULL), ('idle', 'Generator', NULL, 'nuclear'), ('spare', 'Generator', NULL, 'OCGT'), ('well', 'Generator', NULL, 'gas'),
    ('plant', 'Link', NULL, 'H2 plant'), ('tank', 'Store', NULL, 'H2 store'),
    ('battery', 'StorageUnit', NULL, 'battery'), ('dam', 'StorageUnit', NULL, 'hydro'),
    ('turbine', 'Link', NULL, 'CCGT'), ('cable', 'Link', NULL, 'DC')) v(entity, ctype, sign, carrier);
CREATE TABLE properties.connection AS
  SELECT {'entity': entity, 'port': port} AS connection, bus
  FROM (VALUES ('wind', 0, 'b1'), ('voll', 0, 'b1'), ('demand', 0, 'b2'), ('roof', 0, 'b2'), ('town', 0, 'b1'), ('idle', 0, 'b2'), ('spare', 0, 'b2'), ('well', 0, 'gas'),
    ('plant', 0, 'b1'), ('plant', 1, 'b1 H2'), ('plant', 2, 'b2'),
    ('tank', 0, 'b1 H2'), ('battery', 0, 'b1'), ('dam', 0, 'b2'), ('turbine', 0, 'gas'),
    ('turbine', 1, 'b2'), ('cable', 0, 'b1'), ('cable', 1, 'b2')) v(entity, port, bus);
CREATE TABLE "pypsa-eur".connection_site AS
  SELECT connection, entity, connection.port AS port, ctype, sign, e.carrier, location AS bus,
    country, b.carrier AS bus_carrier, virtual, bus AS bus_id
  FROM properties.connection c
  JOIN properties.entity e ON e.entity = c.connection.entity
  JOIN properties.bus USING (bus) JOIN "pypsa-eur".bus_location b USING (bus);
CREATE TABLE "pypsa-eur".branches AS
  SELECT entity, ctype, carrier, bus0, location0, location1, scope
  FROM (VALUES ('plant', 'b1', 'L1', 'L1', 'within'), ('plant', 'b1', 'L1', 'L2', 'between'),
    ('cable', 'b1', 'L1', 'L2', 'between')) v(entity, bus0, location0, location1, scope)
  JOIN properties.entity USING (entity);
CREATE TABLE "pypsa-eur".entity_site AS
  SELECT row_number() OVER (ORDER BY entity) AS id, dense_rank() OVER (ORDER BY bus, bus_carrier, carrier) AS site,
    connection, entity, ctype, sign, carrier, bus, bus_carrier, bus_id
  FROM "pypsa-eur".connection_site WHERE port = 0 AND NOT virtual;
CREATE TABLE attributes.p_nom_opt AS
  FROM (VALUES ('wind', 4.0::DOUBLE), ('voll', 'inf'), ('roof', 6), ('idle', 1e-50), ('well', 9), ('spare', 0), ('plant', 20),
    ('battery', 5), ('dam', 7), ('turbine', 8), ('cable', 10)) v(entity, value);
CREATE TABLE attributes.s_nom_opt AS SELECT '' AS entity, 0.0::DOUBLE AS value WHERE false;
CREATE TABLE attributes.e_nom_opt AS SELECT 'tank' AS entity, 50.0 AS value;
CREATE TABLE attributes.max_hours AS FROM (VALUES ('battery', 4), ('dam', 100)) v(entity, value);
CREATE TABLE attributes.build_year AS SELECT 'roof' AS entity, 2030 AS value;
CREATE TABLE attributes.lifetime AS SELECT 'roof' AS entity, 5 AS value;
CREATE TABLE attributes.active AS SELECT '' AS entity, true AS value WHERE false;
CREATE TABLE attributes.p_max_pu AS
  SELECT entity, snapshot, (1 + id % 3) / 4 AS value
  FROM "pypsa-eur".snapshot, (VALUES ('wind'), ('roof'), ('idle')) v(entity)
  WHERE id < (SELECT max(id) FROM "pypsa-eur".snapshot WHERE period < '2050');
CREATE TABLE attributes.state_of_charge AS
  SELECT entity, snapshot, 5 * id AS value
  FROM "pypsa-eur".snapshot, (VALUES ('battery'), ('dam')) v(entity)
  WHERE period < '2050' AND NOT (entity = 'dam' AND id = 1);
CREATE TABLE attributes.e AS
  SELECT 'tank' AS entity, snapshot, 40 - id AS value FROM "pypsa-eur".snapshot WHERE period < '2050';
CREATE TABLE attributes.p AS
  SELECT snapshot, connection, (${power})::DOUBLE AS value
  FROM (
    SELECT t.snapshot, id, connection, entity, row_number() OVER (ORDER BY entity IN ('roof', 'idle', 'spare', 'town'), entity, port, id) AS n
    FROM "pypsa-eur".snapshot t, "pypsa-eur".connection_site
    WHERE t.period < '2050'
  )
  WHERE NOT (${missing});
CREATE TABLE attributes.p_shed AS
  SELECT snapshot, 'b2' AS bus, 3.0 AS value FROM dimensions.snapshot;
CREATE TABLE attributes.marginal_cost_shed AS
  SELECT NULL::BIGINT AS period, NULL::VARCHAR AS bus, NULL::DOUBLE AS value WHERE false;`;

/** `sql`, which names the tables of a record by their schema, for the record that `result` reads. */
export const atRecord = (sql: string, result: RecordHandle) =>
  sql.replace(/(attributes|dimensions|properties|"pypsa-eur")\./g, `${result.prefix}.$1.`);

/** SQL that changes the properties of an entity, as in `carrier = 'OCGT'`, in every table that has them. */
export const changeEntity = (entity: string, change: string) =>
  ["properties.entity", '"pypsa-eur".connection_site', '"pypsa-eur".entity_site']
    .map((table) => `UPDATE ${table} SET ${change} WHERE entity = '${entity}';`)
    .join("\n");

/** Makes the record that `result` reads. */
export function createRecord(result: RecordHandle, shape = FOUR_SNAPSHOTS) {
  duckdb.run(`CREATE SCHEMA ${result.prefix}`);
  for (const schema of ["attributes", "dimensions", "properties", '"pypsa-eur"'])
    duckdb.run(`CREATE SCHEMA ${result.prefix}.${schema}`);
  duckdb.run(atRecord(recordSql(shape), result));
  duckdb.run(`CREATE VIEW ${result.prefix}.attribute_summary AS
    SELECT DISTINCT 'p' AS attribute, 'entity' AS dim, connection.entity AS label, bus, true AS is_series
    FROM ${result.prefix}.attributes.p JOIN ${result.prefix}.properties.connection USING (connection)
    UNION ALL
    SELECT DISTINCT 'p_shed', 'bus', bus, NULL, true FROM ${result.prefix}.attributes.p_shed
    UNION ALL
    SELECT DISTINCT 'p_max_pu', 'entity', entity, NULL, true FROM ${result.prefix}.attributes.p_max_pu`);
}
