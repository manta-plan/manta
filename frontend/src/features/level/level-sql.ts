// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { sqlName, sqlString } from "../project/lib/record-server/client";
import type { RecordHandle } from "../project/lib/record-server/handle";
import { levelFilter, type Level, type LevelFilter } from "./level";
import type { CrossFilter } from "./level-pick";
import type { TimeWindow } from "./level-store";

// The shared SQL fragments every level query starts from (see the handover's
// SQL tab, "Shared fragments"): CTEs to put after WITH.
//
//   entities     each entity once: bus(es), location(s), capacity attribute
//                and value, optimised capacity, and whether it's active in
//                the selected period (build_year ≤ Y < build_year + lifetime;
//                without both, or without a period field, it always is)
//   members      the active entities at the level, narrowed by the
//                cross-tree filter and the map's selection (locations and
//                lines), if any (a selection replaces a location, see
//                narrowingFilters)
//   span         the selection's snapshots inside the time window
//
// Every relation is in the revision a RecordHandle names (handle.name). Values are written in
// with sqlString / numbers, never interpolated raw.

/**
 * A value (as text) per field of the `snapshot` struct but timestep, in struct order:
 * `{ period: "2030", weather_year: "2013" }`. Empty when `snapshot` is a plain datetime.
 */
export type SnapshotSelection = Readonly<Record<string, string>>;

/** In ` in 2030, 2013`: the selection as a phrase, empty for a plain datetime snapshot. */
export function inSelection(snapshot: SnapshotSelection): string {
  const values = Object.values(snapshot);
  return values.length === 0 ? "" : ` in ${values.join(", ")}`;
}

export interface LevelQueryScope {
  level: Level;
  /** The snapshot fields' values shown. */
  snapshot: SnapshotSelection;
  /** The time window; null is the selection's full span. */
  timeWindow: TimeWindow | null;
  /** Locations selected on the map; empty (with no `lines`) is all. */
  locations?: readonly string[];
  /** Lines and links selected on the map; empty (with no `locations`) is all. */
  lines?: readonly string[];
  /** A level of the other tree that narrows this one (see level-pick); null or absent is none. */
  filter?: CrossFilter | null;
}

/** The context of a level read: what to read (scope) and the revision to read it in (handle). */
export interface QueryContext {
  handle: RecordHandle;
  scope: LevelQueryScope;
}

const literal = (value: string | null) => (value === null ? "NULL::VARCHAR" : sqlString(value));

/** The period as a number for build_year arithmetic; no period, or one that isn't a number (a label), makes every entity active. */
function periodNumber(period: string | undefined): string {
  if (period === undefined) return "NULL::DOUBLE";
  const value = Number(period);
  return Number.isFinite(value) ? String(value) : "NULL::DOUBLE";
}

/** The `entities` CTE body. */
export function entitiesSql(handle: RecordHandle, snapshot: SnapshotSelection): string {
  const y = periodNumber(snapshot.period);
  return `
    SELECT e.entity, e.ctype, e.carrier,
           coalesce(a.bus, b.bus0) AS bus,
           coalesce(a.location, b.location0) AS location,
           b.bus1, b.location1,
           list_filter(list_distinct([coalesce(a.bus, b.bus0)] || coalesce(b.outputs, [])), lambda x: x IS NOT NULL) AS buses,
           list_filter(list_distinct([coalesce(a.location, b.location0)] || coalesce(b.output_locations, [])), lambda x: x IS NOT NULL) AS locations,
           CASE e.ctype WHEN 'Store' THEN 'e_nom' WHEN 'Line' THEN 's_nom' WHEN 'Transformer' THEN 's_nom'
                        WHEN 'Load' THEN NULL ELSE 'p_nom' END AS cap_attribute,
           CASE WHEN e.ctype <> 'Load' THEN coalesce(s.capacity, 0) END AS capacity,
           s.capacity_opt,
           coalesce(s.build_year, 0) AS build_year,
           coalesce(s.lifetime, 'inf'::DOUBLE) AS lifetime,
           coalesce(${y} IS NULL OR (coalesce(s.build_year, 0) <= ${y} AND ${y} < coalesce(s.build_year, 0) + coalesce(s.lifetime, 'inf'::DOUBLE)), true)
             AND coalesce(s.active, true) AS in_period
    FROM ${handle.name("properties.entity")} e
    LEFT JOIN ${handle.name("manta.attached")} a USING (entity)
    LEFT JOIN (
        SELECT entity, any_value(bus0) AS bus0, any_value(location0) AS location0,
               min(bus1) AS bus1, min(location1) AS location1,
               list(DISTINCT bus1 ORDER BY bus1) AS outputs,
               list(DISTINCT location1 ORDER BY location1) AS output_locations
        FROM ${handle.name("manta.branches")} GROUP BY entity
    ) b USING (entity)
    LEFT JOIN (
        SELECT label AS entity,
               max(TRY_CAST(constant AS DOUBLE)) FILTER (WHERE attribute IN ('p_nom', 's_nom', 'e_nom')) AS capacity,
               max(TRY_CAST(constant AS DOUBLE)) FILTER (WHERE attribute IN ('p_nom_opt', 's_nom_opt', 'e_nom_opt')) AS capacity_opt,
               max(TRY_CAST(constant AS DOUBLE)) FILTER (WHERE attribute = 'build_year') AS build_year,
               max(TRY_CAST(constant AS DOUBLE)) FILTER (WHERE attribute = 'lifetime') AS lifetime,
               bool_and(TRY_CAST(constant AS BOOLEAN)) FILTER (WHERE attribute = 'active') AS active
        FROM ${handle.name("manta.attribute_summary")}
        WHERE dim = 'entity' AND bus IS NULL
          AND attribute IN ('p_nom', 's_nom', 'e_nom', 'p_nom_opt', 's_nom_opt', 'e_nom_opt', 'build_year', 'lifetime', 'active')
        GROUP BY label
    ) s USING (entity)`;
}

/**
 * What the level and the cross-tree filter narrow by. A selection (of
 * locations or lines) replaces their location rather than adding to it: on
 * location A, selecting B shows the entities at B, not only the lines from A
 * to B. The rest (type, carrier, bus, entity) still applies.
 */
export function narrowingFilters(
  level: Level,
  locations: readonly string[] = [],
  filter: CrossFilter | null = null,
  lines: readonly string[] = [],
): LevelFilter[] {
  const filters = [levelFilter(level), ...(filter ? [levelFilter(filter)] : [])];
  return locations.length > 0 || lines.length > 0
    ? filters.map((f) => ({ ...f, location: null }))
    : filters;
}

/**
 * The selection as one condition on `entities` rows: at a selected location
 * or a selected line, only the parts that are set; null for no selection.
 */
export function selectionCondition(
  locations: readonly string[],
  lines: readonly string[],
): string | null {
  const parts: string[] = [];
  if (locations.length > 0)
    parts.push(`list_has_any(locations, [${locations.map(sqlString).join(", ")}])`);
  if (lines.length > 0) parts.push(`entity IN (${lines.map(sqlString).join(", ")})`);
  if (parts.length === 0) return null;
  return parts.length === 1 ? parts[0] : `(${parts.join(" OR ")})`;
}

/** Conditions on `entities` rows: the level's, the cross-tree filter's and the selection's. */
export function levelConditions(
  level: Level,
  locations: readonly string[] = [],
  filter: CrossFilter | null = null,
  lines: readonly string[] = [],
): string[] {
  const conditions: string[] = [];
  for (const f of narrowingFilters(level, locations, filter, lines)) {
    if (f.ctype !== null) conditions.push(`ctype = ${literal(f.ctype)}`);
    if (f.carrier !== null) conditions.push(`carrier IS NOT DISTINCT FROM ${literal(f.carrier)}`);
    if (f.location !== null) conditions.push(`list_contains(locations, ${literal(f.location)})`);
    if (f.bus !== null) conditions.push(`list_contains(buses, ${literal(f.bus)})`);
    if (f.entity !== null) conditions.push(`entity = ${literal(f.entity)}`);
  }
  const selection = selectionCondition(locations, lines);
  if (selection) conditions.push(selection);
  return conditions;
}

/** The `members` CTE body (needs `entities`). */
export function membersSql(
  level: Level,
  locations: readonly string[] = [],
  filter: CrossFilter | null = null,
  lines: readonly string[] = [],
): string {
  const conditions = ["in_period", ...levelConditions(level, locations, filter, lines)];
  return `SELECT * FROM entities WHERE ${conditions.join(" AND ")}`;
}

/** The timestep of a `snapshot` column: a field of the struct, or the column itself when it is a plain datetime. */
export function timestepSql(column: string, snapshot: SnapshotSelection): string {
  return Object.keys(snapshot).length === 0 ? column : `${column}.timestep`;
}

/** A condition on a `snapshot` column: in the selection (every field's value) and the window. */
export function spanCondition(
  column: string,
  snapshot: SnapshotSelection,
  timeWindow: TimeWindow | null,
): string {
  const timestep = timestepSql(column, snapshot);
  const conditions = Object.entries(snapshot).map(
    ([field, value]) => `${column}.${sqlName(field)}::VARCHAR = ${sqlString(value)}`,
  );
  if (timeWindow) {
    conditions.push(`${timestep} >= ${sqlString(timeWindow.start)}::TIMESTAMP`);
    conditions.push(`${timestep} < ${sqlString(timeWindow.end)}::TIMESTAMP`);
    if (timeWindow.months)
      conditions.push(`month(${timestep}) IN (${timeWindow.months.map((m) => m + 1).join(", ")})`);
  }
  return conditions.length > 0 ? conditions.join(" AND ") : "true";
}

/** The `span` CTE body: the selection's snapshots in the window. */
export function spanSql(
  handle: RecordHandle,
  snapshot: SnapshotSelection,
  timeWindow: TimeWindow | null,
): string {
  return `SELECT snapshot FROM ${handle.name("dimensions.snapshot")} WHERE ${spanCondition("snapshot", snapshot, timeWindow)}`;
}

/** `entities AS (…), members AS (…), span AS (…)`: put after WITH, then the query. */
export function levelCtes({ handle, scope }: QueryContext): string {
  return [
    `entities AS (${entitiesSql(handle, scope.snapshot)})`,
    `members AS (${membersSql(scope.level, scope.locations, scope.filter ?? null, scope.lines)})`,
    `span AS (${spanSql(handle, scope.snapshot, scope.timeWindow)})`,
  ].join(",\n");
}

/** A stable cache key part for a time window. */
export function windowKey(timeWindow: TimeWindow | null): (string | null)[] {
  return [
    timeWindow?.start ?? null,
    timeWindow?.end ?? null,
    timeWindow?.months?.join(",") ?? null,
  ];
}

/** A stable cache key part for a scope (SWR args). */
export function scopeKey(scope: LevelQueryScope): string {
  return JSON.stringify([
    scope.level,
    scope.snapshot,
    ...windowKey(scope.timeWindow),
    scope.locations ?? [],
    scope.lines ?? [],
    scope.filter ?? null,
  ]);
}
