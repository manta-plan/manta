// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { sqlName, sqlString } from "./client";
import type { RecordScope } from "./scope";
import type {
  AttributeSpec,
  Carrier,
  EntityAttribute,
  EntityConnection,
  EntityCount,
  EntityDetail,
  EntityPlace,
  LabelDetail,
  Location,
  LocationZone,
  Manifest,
  RecordInfo,
  ScenarioChange,
  ScenarioChangeSummary,
  ScenarioChangeValue,
} from "./types";

// Typed reads of the record, in a revision's registration (its RecordScope).
// Every read runs in the session (serverQuery), so only the result travels.

export function getCarriers(rs: RecordScope): Promise<Carrier[]> {
  return rs.serverQuery<Carrier>(
    `SELECT carrier, color, nice_name AS "niceName" FROM ${rs.name("properties.carrier")}`,
  );
}

export function getEntityCounts(rs: RecordScope): Promise<EntityCount[]> {
  return rs.serverQuery<EntityCount>(
    `SELECT ctype, carrier, count(*) AS entities FROM ${rs.name("properties.entity")} GROUP BY ALL ORDER BY ALL`,
  );
}

export function getLocations(rs: RecordScope): Promise<Location[]> {
  return rs.serverQuery<Location>(`FROM ${rs.name("manta.locations")} ORDER BY location`);
}

export function getLocationZones(rs: RecordScope): Promise<LocationZone[]> {
  return rs.serverQuery<LocationZone>(`FROM ${rs.name("manta.location_zones")}`);
}

// Entities with where each is: its bus's location, a branch's input location
// (and its outputs), or a Shape's.
export async function getEntityListItem(
  rs: RecordScope,
  entity: string,
): Promise<EntityPlace | null> {
  const rows = await rs.serverQuery<EntityPlace>(`
    SELECT e.entity, e.ctype, e.carrier,
           coalesce(a.location, b.location0, g.location) AS location,
           coalesce(b.outputs, []) AS outputs
    FROM ${rs.name("properties.entity")} e
    LEFT JOIN ${rs.name("manta.attached")} a USING (entity)
    LEFT JOIN (SELECT entity, any_value(location0) AS location0, list(DISTINCT location1 ORDER BY location1) AS outputs
               FROM ${rs.name("manta.branches")} GROUP BY entity) b USING (entity)
    LEFT JOIN (SELECT entity, any_value(location) AS location FROM ${rs.name("manta.regions")} GROUP BY entity) g USING (entity)
    WHERE e.entity = ${sqlString(entity)}`);
  return rows[0] ?? null;
}

// The manifest default for one entity: a `default_by` rule on its ctype wins.
export function defaultFor(spec: AttributeSpec, ctype: string): unknown {
  const byCtype = spec.default_by["entity.ctype"];
  return byCtype && ctype in byCtype ? byCtype[ctype] : spec.default;
}

const usedByCtype = new Map<string, Promise<Set<string>>>();

// Attributes this ctype has values for somewhere in the record: where an
// entity without a value reads the default, rather than the attribute not
// applying to it at all (the manifest doesn't say which ctype uses what).
// Per scenario: a scenario may store values the base case leaves default.
function attributesUsedBy(rs: RecordScope, ctype: string): Promise<Set<string>> {
  const key = `${rs.project}\n${rs.prefix}\n${ctype}`;
  let used = usedByCtype.get(key);
  if (!used) {
    used = rs
      .serverQuery<{ attribute: string }>(
        `SELECT attribute FROM ${rs.name("manta.ctype_attributes")} WHERE ctype = ${sqlString(ctype)}`,
      )
      .then((rows) => new Set(rows.map((row) => row.attribute)));
    usedByCtype.set(key, used);
  }
  return used;
}

export async function getEntity(
  rs: RecordScope,
  entity: string,
  manifest: Manifest,
): Promise<EntityDetail | null> {
  const id = sqlString(entity);
  const [[properties], connections, values] = await Promise.all([
    rs.serverQuery<Record<string, unknown>>(
      `FROM ${rs.name("properties.entity")} WHERE entity = ${id}`,
    ),
    rs.serverQuery<EntityConnection>(`
      SELECT c.bus, c.connection.port AS port, b.location, b.carrier AS "busCarrier"
      FROM ${rs.name("properties.connection")} c JOIN ${rs.name("manta.bus_location")} b ON b.bus = c.bus
      WHERE c.connection.entity = ${id}
      ORDER BY port`),
    rs.serverQuery<{
      attribute: string;
      bus: string | null;
      constant: string | null;
      seriesRows: number;
    }>(`
      SELECT attribute, bus, constant, series_rows AS "seriesRows"
      FROM ${rs.name("manta.attribute_summary")} WHERE dim = 'entity' AND label = ${id}`),
  ]);
  if (!properties) return null;

  const ctype = String(properties.ctype);
  const used = await attributesUsedBy(rs, ctype);
  const stored = new Set(values.map((row) => row.attribute));
  const attributes: EntityAttribute[] = values
    .filter((row) => manifest.attributes[row.attribute])
    .map((row) => ({
      name: row.attribute,
      spec: manifest.attributes[row.attribute],
      bus: row.bus,
      value: row.constant,
      isDefault: false,
      seriesRows: row.seriesRows,
    }));
  for (const name of used) {
    const spec = manifest.attributes[name];
    if (stored.has(name) || !spec) continue;
    const fallback = defaultFor(spec, ctype);
    attributes.push({
      name,
      spec,
      bus: null,
      value: fallback == null ? null : String(fallback),
      isDefault: true,
      seriesRows: 0,
    });
  }
  attributes.sort(
    (a, b) => a.name.localeCompare(b.name) || (a.bus ?? "").localeCompare(b.bus ?? ""),
  );
  return { entity, properties, connections, attributes };
}

function summaryAttributes(
  rows: { attribute: string; bus: string | null; constant: string | null; seriesRows: number }[],
  manifest: Manifest,
): EntityAttribute[] {
  return rows
    .filter((row) => manifest.attributes[row.attribute])
    .map((row) => ({
      name: row.attribute,
      spec: manifest.attributes[row.attribute],
      bus: row.bus,
      value: row.constant,
      isDefault: false,
      seriesRows: row.seriesRows,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// The changes of the scenarios that have a base, one table per scenario: its
// diff registration.
function changesOf(rs: RecordScope, scenarios: string[], columns: string, where = ""): string {
  return scenarios
    .map(
      (scenario) =>
        `SELECT ${sqlString(scenario)} AS scenario, ${columns} FROM ${rs.diff(scenario)}.changes c ${where}`,
    )
    .join("\nUNION ALL\n");
}

// Per scenario, the attributes it changes: what the Scenarios panel lists.
export function getScenarioChanges(
  rs: RecordScope,
  scenarios: string[],
): Promise<ScenarioChangeSummary[]> {
  if (scenarios.length === 0) return Promise.resolve([]);
  return rs.serverQuery<ScenarioChangeSummary>(`
    SELECT scenario, attribute, dim, count(DISTINCT (label, bus)) AS subjects,
           sum(series_rows) AS "seriesRows", median(ratio) AS ratio
    FROM (${changesOf(rs, scenarios, "c.attribute, c.dim, c.label, c.bus, c.series_rows, c.ratio")})
    GROUP BY ALL ORDER BY scenario, attribute`);
}

// One change in full: each entity or bus, with where it is. The joins read the
// shown scenario's network.
export function getScenarioChange(
  rs: RecordScope,
  scenario: string,
  attribute: string,
): Promise<ScenarioChange[]> {
  return rs.serverQuery<ScenarioChange>(`
    SELECT c.dim, c.label, c.bus, c.before, c.after, c.series_rows AS "seriesRows", c.ratio,
           e.ctype, e.carrier, coalesce(a.location, br.location0, bl.location) AS location
    FROM ${rs.diff(scenario)}.changes c
    LEFT JOIN ${rs.name("properties.entity")} e ON c.dim = 'entity' AND e.entity = c.label
    LEFT JOIN ${rs.name("manta.attached")} a ON c.dim = 'entity' AND a.entity = c.label
    LEFT JOIN (SELECT entity, any_value(location0) AS location0 FROM ${rs.name("manta.branches")} GROUP BY entity) br
      ON c.dim = 'entity' AND br.entity = c.label
    LEFT JOIN ${rs.name("manta.bus_location")} bl ON c.dim = 'bus' AND bl.bus = c.label
    WHERE c.attribute = ${sqlString(attribute)}
    ORDER BY c.label, c.bus`);
}

// Every value one scenario changes, keyed by changeKey: the markers in the
// drawers and the entity table.
export async function getScenarioChangeValues(
  rs: RecordScope,
  scenario: string,
): Promise<Map<string, ScenarioChangeValue>> {
  // A scenario without a base, and a run result, change nothing.
  const prefix = rs.findDiff(scenario);
  if (!prefix) return new Map();
  const rows = await rs.serverQuery<
    ScenarioChangeValue & { attribute: string; dim: string; label: string; bus: string | null }
  >(`
    SELECT attribute, dim, label, bus, before, after, series_rows AS "seriesRows", ratio
    FROM ${prefix}.changes`);
  return new Map(
    rows.map(({ attribute, dim, label, bus, ...value }) => [
      changeKey(attribute, dim, label, bus),
      value,
    ]),
  );
}

export function changeKey(
  attribute: string,
  dim: string,
  label: string,
  bus: string | null,
): string {
  return [attribute, dim, label, bus ?? ""].join("\n");
}

// A label of a dimension other than entity (a bus, a carrier, a snapshot, …):
// its properties and the attributes stored over it.
export async function getLabelDetail(
  rs: RecordScope,
  dim: string,
  label: string,
  info: RecordInfo,
): Promise<LabelDetail> {
  const [labels, values] = await Promise.all([
    info.views.properties?.includes(dim)
      ? rs.serverQuery<Record<string, unknown>>(
          `FROM ${rs.name(`properties.${sqlName(dim)}`)} WHERE ${sqlName(dim)}::VARCHAR = ${sqlString(label)}`,
        )
      : Promise.resolve([]),
    rs.serverQuery<{
      attribute: string;
      bus: string | null;
      constant: string | null;
      seriesRows: number;
    }>(`
      SELECT attribute, bus, constant, series_rows AS "seriesRows"
      FROM ${rs.name("manta.attribute_summary")} WHERE dim = ${sqlString(dim)} AND label = ${sqlString(label)}`),
  ]);
  const { [dim]: value, ...properties } = labels[0] ?? {};
  // A connection's values are summarised per entity and bus, not per label.
  if (dim === "connection" && value && typeof value === "object") {
    const { entity, bus } = value as { entity: string; bus: string };
    const rows = await rs.serverQuery<{
      attribute: string;
      bus: string | null;
      constant: string | null;
      seriesRows: number;
    }>(`
      SELECT attribute, bus, constant, series_rows AS "seriesRows"
      FROM ${rs.name("manta.attribute_summary")} WHERE dim = 'entity' AND label = ${sqlString(entity)} AND bus = ${sqlString(bus)}`);
    return {
      dim,
      label,
      properties: { entity, bus, ...properties },
      attributes: summaryAttributes(rows, info.manifest),
    };
  }
  return { dim, label, properties, attributes: summaryAttributes(values, info.manifest) };
}
