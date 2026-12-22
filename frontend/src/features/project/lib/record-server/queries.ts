// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { sqlName, sqlString } from "./client";
import type { RecordHandle } from "./handle";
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

// Typed reads of the record, in a revision's registration (its RecordHandle).
// Every read runs in the session (serverQuery), so only the result travels.

const carriersSql = (handle: RecordHandle) =>
  `SELECT carrier, color, nice_name AS "niceName" FROM ${handle.name("properties.carrier")}`;
const entityCountsSql = (handle: RecordHandle) =>
  `SELECT ctype, carrier, count(*) AS entities FROM ${handle.name("properties.entity")} GROUP BY ALL ORDER BY ALL`;
const locationsSql = (handle: RecordHandle) =>
  `FROM ${handle.name("manta.locations")} ORDER BY location`;
const locationZonesSql = (handle: RecordHandle) => `FROM ${handle.name("manta.location_zones")}`;

/** What a scenario's page needs at once: its carriers, entity counts, locations and zones, in one request. */
export async function getSetup(handle: RecordHandle): Promise<{
  carriers: Carrier[];
  entityCounts: EntityCount[];
  locations: Location[];
  zones: LocationZone[];
}> {
  const [carriers, entityCounts, locations, zones] = await handle.serverQueries([
    carriersSql(handle),
    entityCountsSql(handle),
    locationsSql(handle),
    locationZonesSql(handle),
  ]);
  return {
    carriers: carriers as Carrier[],
    entityCounts: entityCounts as EntityCount[],
    locations: locations as Location[],
    zones: zones as LocationZone[],
  };
}

// Entities with where each is: its bus's location, a branch's input location
// (and its outputs), or a Shape's.
export async function getEntityListItem(
  handle: RecordHandle,
  entity: string,
): Promise<EntityPlace | null> {
  const rows = await handle.serverQuery<EntityPlace>(`
    SELECT e.entity, e.ctype, e.carrier,
           coalesce(a.location, b.location0, g.location) AS location,
           coalesce(b.outputs, []) AS outputs
    FROM ${handle.name("properties.entity")} e
    LEFT JOIN ${handle.name("manta.attached")} a USING (entity)
    LEFT JOIN (SELECT entity, any_value(location0) AS location0, list(DISTINCT location1 ORDER BY location1) AS outputs
               FROM ${handle.name("manta.branches")} GROUP BY entity) b USING (entity)
    LEFT JOIN (SELECT entity, any_value(location) AS location FROM ${handle.name("manta.regions")} GROUP BY entity) g USING (entity)
    WHERE e.entity = ${sqlString(entity)}`);
  return rows[0] ?? null;
}

// The manifest default for one entity: a `default_by` rule on its ctype wins.
export function defaultFor(spec: AttributeSpec, ctype: string): unknown {
  const byCtype = spec.default_by["entity.ctype"];
  return byCtype && ctype in byCtype ? byCtype[ctype] : spec.default;
}

const usedByCtype = new Map<string, Set<string>>();

// Attributes this ctype has values for somewhere in the record: where an
// entity without a value reads the default, rather than the attribute not
// applying to it at all (the manifest doesn't say which ctype uses what).
// Per scenario: a scenario may store values the base case leaves default.
async function attributesUsedBy(handle: RecordHandle, ctype: string): Promise<Set<string>> {
  const key = `${handle.project}\n${handle.prefix}\n${ctype}`;
  const known = usedByCtype.get(key);
  if (known) return known;
  const rows = await handle.serverQuery<{ attribute: string }>(
    `SELECT attribute FROM ${handle.name("manta.ctype_attributes")} WHERE ctype = ${sqlString(ctype)}`,
  );
  const used = new Set(rows.map((row) => row.attribute));
  usedByCtype.set(key, used);
  return used;
}

export async function getEntity(
  handle: RecordHandle,
  entity: string,
  manifest: Manifest,
): Promise<EntityDetail | null> {
  const id = sqlString(entity);
  const [[properties], connections, values] = await Promise.all([
    handle.serverQuery<Record<string, unknown>>(
      `FROM ${handle.name("properties.entity")} WHERE entity = ${id}`,
    ),
    handle.serverQuery<EntityConnection>(`
      SELECT c.bus, c.connection.port AS port, b.location, b.carrier AS "busCarrier"
      FROM ${handle.name("properties.connection")} c JOIN ${handle.name("manta.bus_location")} b ON b.bus = c.bus
      WHERE c.connection.entity = ${id}
      ORDER BY port`),
    handle.serverQuery<{
      attribute: string;
      bus: string | null;
      constant: string | null;
      isSeries: boolean;
    }>(`
      SELECT attribute, bus, constant, is_series AS "isSeries"
      FROM ${handle.name("manta.attribute_summary")} WHERE dim = 'entity' AND label = ${id}`),
  ]);
  if (!properties) return null;

  const ctype = String(properties.ctype);
  const used = await attributesUsedBy(handle, ctype);
  const stored = new Set(values.map((row) => row.attribute));
  const attributes: EntityAttribute[] = values
    .filter((row) => manifest.attributes[row.attribute])
    .map((row) => ({
      name: row.attribute,
      spec: manifest.attributes[row.attribute],
      bus: row.bus,
      value: row.constant,
      isDefault: false,
      isSeries: row.isSeries,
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
      isSeries: false,
    });
  }
  attributes.sort(
    (a, b) => a.name.localeCompare(b.name) || (a.bus ?? "").localeCompare(b.bus ?? ""),
  );
  return { entity, properties, connections, attributes };
}

function summaryAttributes(
  rows: { attribute: string; bus: string | null; constant: string | null; isSeries: boolean }[],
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
      isSeries: row.isSeries,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// The changes of the scenarios that have a base, one table per scenario: its
// diff registration.
function changesOf(handle: RecordHandle, scenarios: string[], columns: string, where = ""): string {
  return scenarios
    .map(
      (scenario) =>
        `SELECT ${sqlString(scenario)} AS scenario, ${columns} FROM ${handle.diff(scenario)}.changes c ${where}`,
    )
    .join("\nUNION ALL\n");
}

// A changes row's `before_varies`: one flag per dimension of the schema.
type Varies = Record<string, boolean>;

// The dimensions any of `varies` flags, sorted.
export function variedAlong(varies: Varies[]): string[] {
  return [...new Set(varies.flatMap((flags) => Object.keys(flags).filter((d) => flags[d])))].sort();
}

// Per scenario, the attributes it changes: what the Scenarios panel lists.
export async function getScenarioChanges(
  handle: RecordHandle,
  scenarios: string[],
): Promise<ScenarioChangeSummary[]> {
  if (scenarios.length === 0) return [];
  const rows = await handle.serverQuery<
    Omit<ScenarioChangeSummary, "beforeVaries"> & { beforeVaries: Varies[] }
  >(`
    SELECT scenario, attribute, dim, count(DISTINCT (label, bus)) AS subjects,
           sum(series_rows) AS "seriesRows", median(ratio) AS ratio,
           min(before) AS "onlyBefore", min(after) AS "onlyAfter",
           count(DISTINCT after) + CASE WHEN count(*) > count(after) THEN 1 ELSE 0 END AS afters,
           CASE WHEN count(try_cast(after AS DOUBLE) - try_cast(before AS DOUBLE)) = count(*)
                THEN min(try_cast(after AS DOUBLE) - try_cast(before AS DOUBLE)) END AS "shiftMin",
           CASE WHEN count(try_cast(after AS DOUBLE) - try_cast(before AS DOUBLE)) = count(*)
                THEN max(try_cast(after AS DOUBLE) - try_cast(before AS DOUBLE)) END AS "shiftMax",
           CASE WHEN count(ratio) = count(*) THEN min(ratio) END AS "ratioMin",
           CASE WHEN count(ratio) = count(*) THEN max(ratio) END AS "ratioMax",
           list(before_varies) AS "beforeVaries"
    FROM (${changesOf(handle, scenarios, "c.attribute, c.dim, c.label, c.bus, c.series_rows, c.ratio, c.before, c.after, c.before_varies")})
    GROUP BY ALL ORDER BY scenario, attribute`);
  return rows.map((row) => ({ ...row, beforeVaries: variedAlong(row.beforeVaries) }));
}

// One change in full: each entity or bus, with where it is. The joins read the
// shown scenario's network.
export async function getScenarioChange(
  handle: RecordHandle,
  scenario: string,
  attribute: string,
): Promise<ScenarioChange[]> {
  const rows = await handle.serverQuery<
    Omit<ScenarioChange, "beforeVaries"> & { beforeVaries: Varies }
  >(`
    SELECT c.dim, c.label, c.bus, c.before, c.after, c.series_rows AS "seriesRows", c.ratio,
           c.before_varies AS "beforeVaries", e.ctype, e.carrier, coalesce(a.location, br.location0, bl.location) AS location
    FROM ${handle.diff(scenario)}.changes c
    LEFT JOIN ${handle.name("properties.entity")} e ON c.dim = 'entity' AND e.entity = c.label
    LEFT JOIN ${handle.name("manta.attached")} a ON c.dim = 'entity' AND a.entity = c.label
    LEFT JOIN (SELECT entity, any_value(location0) AS location0 FROM ${handle.name("manta.branches")} GROUP BY entity) br
      ON c.dim = 'entity' AND br.entity = c.label
    LEFT JOIN ${handle.name("manta.bus_location")} bl ON c.dim = 'bus' AND bl.bus = c.label
    WHERE c.attribute = ${sqlString(attribute)}
    ORDER BY c.label, c.bus`);
  return rows.map((row) => ({ ...row, beforeVaries: variedAlong([row.beforeVaries]) }));
}

// Every value one scenario changes, keyed by changeKey: the markers in the
// drawers and the entity table.
export async function getScenarioChangeValues(
  handle: RecordHandle,
  scenario: string,
): Promise<Map<string, ScenarioChangeValue>> {
  // A scenario without a base, and a run result, change nothing.
  if (!handle.diffs.has(scenario)) return new Map();
  const prefix = handle.diff(scenario);
  const rows = await handle.serverQuery<
    Omit<ScenarioChangeValue, "beforeVaries"> & {
      attribute: string;
      dim: string;
      label: string;
      bus: string | null;
      beforeVaries: Varies;
    }
  >(`
    SELECT attribute, dim, label, bus, before, after, series_rows AS "seriesRows", ratio,
           before_varies AS "beforeVaries"
    FROM ${prefix}.changes`);
  return new Map(
    rows.map(({ attribute, dim, label, bus, beforeVaries, ...value }) => [
      changeKey(attribute, dim, label, bus),
      { ...value, beforeVaries: variedAlong([beforeVaries]) },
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
  handle: RecordHandle,
  dim: string,
  label: string,
  info: RecordInfo,
): Promise<LabelDetail> {
  const [labels, values] = await Promise.all([
    info.views.properties?.includes(dim)
      ? handle.serverQuery<Record<string, unknown>>(
          `FROM ${handle.name(`properties.${sqlName(dim)}`)} WHERE ${sqlName(dim)}::VARCHAR = ${sqlString(label)}`,
        )
      : Promise.resolve([]),
    handle.serverQuery<{
      attribute: string;
      bus: string | null;
      constant: string | null;
      isSeries: boolean;
    }>(`
      SELECT attribute, bus, constant, is_series AS "isSeries"
      FROM ${handle.name("manta.attribute_summary")} WHERE dim = ${sqlString(dim)} AND label = ${sqlString(label)}`),
  ]);
  const { [dim]: value, ...properties } = labels[0] ?? {};
  // A connection's values are summarised per entity and bus, not per label.
  if (dim === "connection" && value && typeof value === "object") {
    const { entity, bus } = value as { entity: string; bus: string };
    const rows = await handle.serverQuery<{
      attribute: string;
      bus: string | null;
      constant: string | null;
      isSeries: boolean;
    }>(`
      SELECT attribute, bus, constant, is_series AS "isSeries"
      FROM ${handle.name("manta.attribute_summary")} WHERE dim = 'entity' AND label = ${sqlString(entity)} AND bus = ${sqlString(bus)}`);
    return {
      dim,
      label,
      properties: { entity, bus, ...properties },
      attributes: summaryAttributes(rows, info.manifest),
    };
  }
  return { dim, label, properties, attributes: summaryAttributes(values, info.manifest) };
}
