// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { CarrierRoles } from "../analyse/lib/carrier-roles";
import type { PeriodScope } from "../project/lib/draft-scenarios";
import { sqlString } from "../project/lib/record-server/client";
import type { RecordHandle } from "../project/lib/record-server/handle";
import { ONE_PORTS, oneportSign } from "../project/lib/record-server/power-sql";
import { ALL_ENTITIES, levelFilter, type Level, type LevelFilter } from "./level";
import type { CrossFilter } from "./level-pick";
import type { TimeWindow } from "./level-store";

// The shared SQL fragments every level query starts from (see the handover's
// SQL tab, "Shared fragments"): CTEs to put after WITH.
//
//   entities     each entity once: bus(es), location(s), capacity attribute
//                and value, optimised capacity, and whether it's active in
//                the period (build_year ≤ Y < build_year + lifetime; without
//                both it always is)
//   members      the active entities at the level, narrowed by the
//                cross-tree filter and the map's selection (locations and
//                lines), if any (a selection replaces a location, see
//                narrowingFilters)
//   span         the period's snapshots inside the time window
//
// Every relation is in the revision a RecordHandle names (handle.name). Values are written in
// with sqlString / numbers, never interpolated raw.

/**
 * The period of a record whose `snapshot` is over `timestep` alone: it has no investment
 * periods, so every entity is active and the one "period" spans every snapshot.
 */
export const NO_PERIOD = "";

/** One row of `snapshots` (a `dimensions.snapshot` view): whether its snapshot is over a `period`; no row when it has no snapshots. */
export function hasPeriodsSql(snapshots: string): string {
  return `SELECT list_contains(struct_keys(snapshot), 'period') AS periods FROM ${snapshots} LIMIT 1`;
}

/** In ` in 2030`: the period as a phrase, empty for a record without periods. */
export function inPeriod(period: string): string {
  return period === NO_PERIOD ? "" : ` in ${period}`;
}

export interface LevelQueryScope {
  level: Level;
  /** The investment period (a snapshot period, as text), or NO_PERIOD when the record has none. */
  period: string;
  /** The time window; null is the period's full span. */
  timeWindow: TimeWindow | null;
  /** Locations selected on the map; empty (with no `lines`) is all. */
  locations?: readonly string[];
  /** Lines and links selected on the map; empty (with no `locations`) is all. */
  lines?: readonly string[];
  /** A level of the other tree that narrows this one (see level-pick); null or absent is none. */
  filter?: CrossFilter | null;
}

/** The context of a level read: what to read (scope), the revision to read it in (handle) and the parts the project gives its carriers (roles). */
export interface QueryContext {
  handle: RecordHandle;
  scope: LevelQueryScope;
  roles: CarrierRoles;
}

const literal = (value: string | null) => (value === null ? "NULL::VARCHAR" : sqlString(value));

/** The period as a number for build_year arithmetic; a period that isn't one (a label) makes every entity active. */
function periodNumber(period: string): string {
  if (period === NO_PERIOD) return "NULL::DOUBLE";
  const value = Number(period);
  return Number.isFinite(value) ? String(value) : "NULL::DOUBLE";
}

/** Whether the record's periods are years, for build_year arithmetic; NO_PERIOD is none. */
function allYears(periods: readonly string[]): boolean {
  return (
    periods.length > 0 &&
    periods.every((period) => period !== NO_PERIOD && Number.isFinite(Number(period)))
  );
}

/** Whether the record has more than one period and they are years: what "built in" needs to tell periods apart. */
export function periodsAreYears(periods: readonly string[]): boolean {
  return periods.length > 1 && allYears(periods);
}

function checkPeriods(periods: readonly string[], selected: readonly string[]) {
  const unknown = selected.filter((period) => !periods.includes(period));
  if (unknown.length > 0)
    throw new Error(`Not investment periods of the record: ${unknown.join(", ")}`);
}

/** The entry, among a filter's investment periods, for what was built before the first one. */
export const BEFORE_PERIODS = "before";

/**
 * A condition on an `entities` row (alias e) that it was built in one of `selected`, of the
 * record's `periods`, and is active in it: after the period before and by that period
 * (build_year in (previous, Y], the first period taking build_year = Y). BEFORE_PERIODS takes
 * what was built before the first period and is still active in it. A candidate without a build
 * year can be built in any period, so it counts as built in each, but not before the first.
 * True when `periodsAreYears` is false.
 */
export function builtInSql(periods: readonly string[], selected: readonly string[]): string {
  checkPeriods(
    periods,
    selected.filter((period) => period !== BEFORE_PERIODS),
  );
  if (!periodsAreYears(periods)) return "true";
  const ordered = periods.map(Number).sort((a, b) => a - b);
  const unset = "(e.extendable AND e.build_year_unset)";
  const years = selected.filter((period) => period !== BEFORE_PERIODS).map(Number);
  const parts = years.map((year) => {
    const previous = ordered[ordered.indexOf(year) - 1];
    const built =
      previous === undefined
        ? `e.build_year = ${year}`
        : `e.build_year > ${previous} AND e.build_year <= ${year}`;
    return `(${built} AND ${year} < e.build_year + e.lifetime)`;
  });
  if (parts.length > 0) parts.unshift(unset);
  if (selected.includes(BEFORE_PERIODS))
    parts.push(
      `(NOT ${unset} AND e.build_year < ${ordered[0]} AND ${ordered[0]} < e.build_year + e.lifetime)`,
    );
  if (parts.length === 0) return "false";
  return parts.length === 1 ? parts[0] : `(${parts.join(" OR ")})`;
}

/**
 * A condition on an `entities` row (alias e) that it is active in one of `selected`, of the
 * record's `periods`. True when the periods aren't years.
 */
export function activeInSql(periods: readonly string[], selected: readonly string[]): string {
  checkPeriods(periods, selected);
  if (!allYears(periods)) return "true";
  const spans = selected.map(
    (period) =>
      `(e.build_year <= ${Number(period)} AND ${Number(period)} < e.build_year + e.lifetime)`,
  );
  if (spans.length === 0) return "false";
  return spans.length === 1 ? spans[0] : `(${spans.join(" OR ")})`;
}

/**
 * The `scope` condition (built in, or active in, one of `selected`) on an `entities` row. With
 * a single period, "built in" it is "active in" it: there is no period before to tell apart.
 */
export function periodScopeSql(
  scope: PeriodScope,
  periods: readonly string[],
  selected: readonly string[],
): string {
  return scope === "built" && periodsAreYears(periods)
    ? builtInSql(periods, selected)
    : activeInSql(
        periods,
        selected.filter((period) => period !== BEFORE_PERIODS),
      );
}

/** The entries a filter of `scope` offers among its periods: for "built", BEFORE_PERIODS first. */
export function periodEntries(scope: PeriodScope, periods: readonly string[]): string[] {
  return scope === "built" ? [BEFORE_PERIODS, ...periods] : [...periods];
}

/** The `entities` CTE body. */
export function entitiesSql(handle: RecordHandle, period: string): string {
  const y = periodNumber(period);
  return `
    SELECT e.entity, e.ctype, e.carrier,
           CASE WHEN e.ctype IN (${ONE_PORTS}) THEN ${oneportSign("e")} END AS sign,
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
           s.build_year IS NULL AS build_year_unset,
           coalesce(s.extendable, false) AS extendable,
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
               bool_and(TRY_CAST(constant AS BOOLEAN)) FILTER (WHERE attribute = 'active') AS active,
               bool_or(TRY_CAST(constant AS BOOLEAN)) FILTER (WHERE attribute IN ('p_nom_extendable', 's_nom_extendable', 'e_nom_extendable')) AS extendable
        FROM ${handle.name("manta.attribute_summary")}
        WHERE dim = 'entity' AND bus IS NULL
          AND attribute IN ('p_nom', 's_nom', 'e_nom', 'p_nom_opt', 's_nom_opt', 'e_nom_opt', 'build_year', 'lifetime', 'active',
                            'p_nom_extendable', 's_nom_extendable', 'e_nom_extendable')
        GROUP BY label
    ) s USING (entity)`;
}

/**
 * The active entities as a relation with one row for each entry of their list `column`, named
 * `place` (needs `entities`). A join on `place` hashes the places, where one on list_contains
 * compares every place with every entity.
 */
export const entitiesAtSql = (column: "locations" | "buses"): string =>
  `(SELECT *, unnest(${column}) AS place FROM entities WHERE in_period)`;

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

/** A condition on a `snapshot` column: in the period (when the record has any) and the window. */
export function spanCondition(
  column: string,
  period: string,
  timeWindow: TimeWindow | null,
): string {
  const timestep = `${column}.timestep`;
  const conditions =
    period === NO_PERIOD ? [] : [`${column}.period::VARCHAR = ${sqlString(period)}`];
  if (timeWindow) {
    conditions.push(`${timestep} >= ${sqlString(timeWindow.start)}::TIMESTAMP`);
    conditions.push(`${timestep} < ${sqlString(timeWindow.end)}::TIMESTAMP`);
    if (timeWindow.months)
      conditions.push(`month(${timestep}) IN (${timeWindow.months.map((m) => m + 1).join(", ")})`);
  }
  return conditions.length > 0 ? conditions.join(" AND ") : "true";
}

/** The `span` CTE body: the period's snapshots in the window. */
export function spanSql(
  handle: RecordHandle,
  period: string,
  timeWindow: TimeWindow | null,
): string {
  return `SELECT snapshot FROM ${handle.name("dimensions.snapshot")} WHERE ${spanCondition("snapshot", period, timeWindow)}`;
}

/** True for every entity of `relation` but the generators of the shedding carrier, which stand for shed load and not for a plant. */
export const isPlant = ({ roles }: QueryContext, relation: string) =>
  `(${relation}.ctype <> 'Generator' OR ${relation}.carrier IS DISTINCT FROM ${sqlString(roles.shedding)})`;

/** `entities AS (…), members AS (…), span AS (…)`: put after WITH, then the query. */
export function levelCtes({ handle, scope }: QueryContext): string {
  return [
    `entities AS (${entitiesSql(handle, scope.period)})`,
    `members AS (${membersSql(scope.level, scope.locations, scope.filter ?? null, scope.lines)})`,
    `span AS (${spanSql(handle, scope.period, scope.timeWindow)})`,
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

/** The scope with the level's own filters (and the cross-tree filter) off: what the whole map reads. */
export function baseScope(scope: LevelQueryScope): LevelQueryScope {
  return {
    level: ALL_ENTITIES,
    period: scope.period,
    timeWindow: scope.timeWindow,
    locations: [],
    lines: [],
    filter: null,
  };
}

/** A stable cache key part for a scope (SWR args). */
export function scopeKey(scope: LevelQueryScope): string {
  return JSON.stringify([
    scope.level,
    scope.period,
    ...windowKey(scope.timeWindow),
    scope.locations ?? [],
    scope.lines ?? [],
    scope.filter ?? null,
  ]);
}
