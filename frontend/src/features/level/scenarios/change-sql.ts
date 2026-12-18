// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import {
  filterPeriods,
  filterScope,
  type DraftChange,
  type DraftFilterTarget,
  type DraftGroupTarget,
  type DraftListTarget,
  type PeriodScope,
} from "../../project/lib/draft-scenarios";
import { sqlName, sqlString } from "../../project/lib/record-server/client";
import type { RecordHandle } from "../../project/lib/record-server/handle";
import { entitiesSql, NO_PERIOD, periodEntries, periodScopeSql } from "../level-sql";

// Reads for draft changes, in the shown handle (the draft's parent when a
// draft is shown). A filter matches the entities of its type, carrier and
// location built in, or active in, the periods it applies to (SQL doc 10.2
// to 10.4, over `entities`); a list matches the entities it names that the
// scenario has, whatever their periods.

/**
 * A condition on an `entities` row (alias e) for a filter or list target. `periods` are the
 * record's investment periods; `shown` stands in for the periods of a filter that holds none.
 */
function matchCondition(
  target: DraftGroupTarget,
  periods: readonly string[],
  shown: string,
): string {
  if (target.kind === "entities")
    return `e.entity IN (${target.entities.map(sqlString).join(", ")})`;
  const conditions = [
    "e.in_period",
    `e.ctype = ${sqlString(target.ctype)}`,
    periodScopeSql(filterScope(target), periods, filterPeriods(target, shown)),
  ];
  if (target.carrier !== null) conditions.push(`e.carrier = ${sqlString(target.carrier)}`);
  if (target.location !== null)
    conditions.push(`list_contains(e.locations, ${sqlString(target.location)})`);
  return conditions.filter((condition) => condition !== "true").join(" AND ");
}

/**
 * Rows (id, entity): the entities each filter or list matches, ordered by id and entity.
 * `entities` is read with no period, so its `in_period` says only whether the entity is active
 * at all.
 */
export function matchesSql(
  handle: RecordHandle,
  groups: { id: string; target: DraftGroupTarget }[],
  periods: readonly string[],
  shown: string,
): string {
  return `
    WITH entities AS (${entitiesSql(handle, NO_PERIOD)})
    ${groups.map(({ id, target }) => `SELECT ${sqlString(id)} AS id, e.entity FROM entities e WHERE ${matchCondition(target, periods, shown)}`).join("\n    UNION ALL ")}
    ORDER BY id, entity`;
}

/** The entries of `entries` (see `periodEntries`) for which some row passes `condition(entry)`. */
async function entriesWith(
  handle: RecordHandle,
  entries: readonly string[],
  condition: (entry: string) => string,
): Promise<string[]> {
  const rows = await handle.serverQuery<{ period: string }>(`
    WITH entities AS (${entitiesSql(handle, NO_PERIOD)})
    ${entries.map((entry) => `SELECT ${sqlString(entry)} AS period WHERE EXISTS (SELECT 1 FROM entities e WHERE ${condition(entry)})`).join("\n    UNION ALL ")}`);
  return entries.filter((entry) => rows.some((row) => row.period === entry));
}

/** The entries an entity counts under `scope`: when it was built (every period for a candidate without a build year), or where it is active. */
export function loadEntityPeriods(
  handle: RecordHandle,
  entity: string,
  periods: readonly string[],
  scope: PeriodScope,
): Promise<string[]> {
  return entriesWith(
    handle,
    periodEntries(scope, periods),
    (entry) => `e.entity = ${sqlString(entity)} AND ${periodScopeSql(scope, periods, [entry])}`,
  );
}

/** The entries in which a filter (its periods aside) matches some entity. */
export function loadPeriodOptions(
  handle: RecordHandle,
  target: DraftFilterTarget,
  periods: readonly string[],
): Promise<string[]> {
  return entriesWith(handle, periodEntries(filterScope(target), periods), (entry) =>
    matchCondition({ ...target, periods: [entry] }, periods, NO_PERIOD),
  );
}

/** A component type, carrier and location that some entity of the periods has. */
export interface FilterOption {
  ctype: string;
  carrier: string | null;
  location: string | null;
}

/** The type, carrier and location combinations of the entities a filter's periods and scope match. */
export async function loadFilterOptions(
  handle: RecordHandle,
  periods: readonly string[],
  chosen: { periods: string[]; scope: PeriodScope },
): Promise<FilterOption[]> {
  return handle.serverQuery<FilterOption>(`
    WITH entities AS (${entitiesSql(handle, NO_PERIOD)})
    SELECT DISTINCT e.ctype, e.carrier,
           unnest(CASE WHEN coalesce(len(e.locations), 0) = 0 THEN [NULL::VARCHAR] ELSE e.locations END) AS location
    FROM entities e
    WHERE e.in_period AND ${periodScopeSql(chosen.scope, periods, chosen.periods)}
    ORDER BY ALL`);
}

export interface MatchAttribute {
  attribute: string;
  /** Matching entities that store it (others take the default). */
  entities: number;
  /** Of those, how many hold a time series. */
  withSeries: number;
}

export interface Matches {
  matching: number;
  /** The distinct locations of the matching entities. */
  locations: number;
  attributes: MatchAttribute[];
}

/**
 * 10.3: how many entities a filter or list matches, and the numeric or series attributes they
 * store.
 */
export async function loadMatches(
  handle: RecordHandle,
  target: (DraftFilterTarget & { periods: string[] }) | DraftListTarget,
  periods: readonly string[],
): Promise<Matches> {
  const rows = await handle.serverQuery<{
    matching: number;
    locations: number;
    attribute: string | null;
    entities: number | null;
    withSeries: number | null;
  }>(`
    WITH entities AS (${entitiesSql(handle, NO_PERIOD)}),
    members AS (SELECT e.entity, e.locations FROM entities e WHERE ${matchCondition(target, periods, NO_PERIOD)}),
    attrs AS (
      SELECT s.attribute, count(DISTINCT s.label)::INTEGER AS entities,
             (count(DISTINCT s.label) FILTER (WHERE s.is_series))::INTEGER AS "withSeries"
      FROM members m
      JOIN ${handle.name("manta.attribute_summary")} s ON s.dim = 'entity' AND s.label = m.entity AND s.bus IS NULL
      WHERE TRY_CAST(s.constant AS DOUBLE) IS NOT NULL OR s.is_series
      GROUP BY s.attribute
    )
    SELECT (SELECT count(*) FROM members)::INTEGER AS matching,
           (SELECT count(DISTINCT location) FROM (SELECT unnest(locations) AS location FROM members))::INTEGER AS locations,
           a.attribute, a.entities, a."withSeries"
    FROM (SELECT 1) one LEFT JOIN attrs a ON true
    ORDER BY a.attribute`);
  return {
    matching: rows[0]?.matching ?? 0,
    locations: rows[0]?.locations ?? 0,
    attributes: rows
      .filter((row) => row.attribute !== null)
      .map((row) => ({
        attribute: row.attribute!,
        entities: row.entities ?? 0,
        withSeries: row.withSeries ?? 0,
      })),
  };
}

/** How many values an entity's series of an attribute has. */
export async function loadSeriesLength(
  handle: RecordHandle,
  entity: string,
  attribute: string,
): Promise<number> {
  const [{ n }] = await handle.serverQuery<{ n: number }>(`
    SELECT count(*)::INTEGER AS n FROM ${handle.name(`attributes.${sqlName(attribute)}`)}
    WHERE entity = ${sqlString(entity)} AND snapshot IS NOT NULL`);
  return n;
}

/** One entity's stored value of an attribute: a constant, or whether it is a series. */
export interface StoredValue {
  value: number | null;
  isSeries: boolean;
}

export interface DraftFigures {
  /** Per filter or list change id: the entities it matches. */
  matches: Record<string, number>;
  /** Per filter or list change id: the entities of the draft's single-entity changes that it matches. */
  matchedSingles: Record<string, string[]>;
  /** Per `${entity}\n${attribute}` of a single-entity change: its stored value before the draft. */
  values: Record<string, StoredValue>;
}

export const valueKey = (entity: string, attribute: string) => `${entity}\n${attribute}`;

/** How many entities each filter or list change matches, and which of `singles` (entity names) it matches. */
async function countMatches(
  handle: RecordHandle,
  groups: { id: string; target: DraftGroupTarget }[],
  periods: readonly string[],
  shown: string,
  singles: readonly string[],
): Promise<Pick<DraftFigures, "matches" | "matchedSingles">> {
  const matches: Record<string, number> = Object.fromEntries(groups.map(({ id }) => [id, 0]));
  const matchedSingles: Record<string, string[]> = Object.fromEntries(
    groups.map(({ id }) => [id, []]),
  );
  if (groups.length === 0) return { matches, matchedSingles };
  const named = singles.length > 0 ? `entity IN (${singles.map(sqlString).join(", ")})` : "false";
  const rows = await handle.serverQuery<{ id: string; n: number; singles: string[] }>(`
    SELECT id, count(*)::INTEGER AS n,
           coalesce(list(entity ORDER BY entity) FILTER (WHERE ${named}), []::VARCHAR[]) AS singles
    FROM (${matchesSql(handle, groups, periods, shown)}) GROUP BY id`);
  for (const row of rows) {
    matches[row.id] = row.n;
    matchedSingles[row.id] = row.singles;
  }
  return { matches, matchedSingles };
}

/**
 * 10.2 for a draft: each filter or list change's matched count and the single-change entities
 * among its matches, and each single-entity change's value before. `periods` are the record's
 * investment periods, `shown` the one shown.
 */
export async function loadDraftFigures(
  handle: RecordHandle,
  changes: DraftChange[],
  periods: readonly string[],
  shown: string,
): Promise<DraftFigures> {
  const groups = changes.flatMap((change) =>
    change.kind === "attribute" && change.target.kind !== "entity"
      ? [{ id: change.id, target: change.target }]
      : [],
  );
  const singles = changes.flatMap((change) =>
    change.kind === "attribute" && change.target.kind === "entity"
      ? [{ entity: change.target.entity, attribute: change.attribute }]
      : [],
  );
  const [counted, stored] = await Promise.all([
    countMatches(handle, groups, periods, shown, [...new Set(singles.map((item) => item.entity))]),
    singles.length === 0
      ? Promise.resolve([])
      : handle.serverQuery<{
          entity: string;
          attribute: string;
          value: number | null;
          isSeries: boolean;
        }>(`
          WITH t(entity, attribute) AS (VALUES ${singles.map((item) => `(${sqlString(item.entity)}, ${sqlString(item.attribute)})`).join(", ")})
          SELECT s.label AS entity, s.attribute, TRY_CAST(s.constant AS DOUBLE) AS value, s.is_series AS "isSeries"
          FROM ${handle.name("manta.attribute_summary")} s
          JOIN t ON s.label = t.entity AND s.attribute = t.attribute
          WHERE s.dim = 'entity' AND s.bus IS NULL`),
  ]);
  return {
    ...counted,
    values: Object.fromEntries(
      stored.map((row) => [
        valueKey(row.entity, row.attribute),
        { value: row.value, isSeries: row.isSeries },
      ]),
    ),
  };
}

/** An entity's type, carrier and location: what a single-entity change records. */
export async function loadEntityPlace(
  handle: RecordHandle,
  entity: string,
): Promise<{ ctype: string; carrier: string | null; location: string | null } | null> {
  const rows = await handle.serverQuery<{
    ctype: string;
    carrier: string | null;
    location: string | null;
  }>(`
    SELECT e.ctype, e.carrier, coalesce(a.location, b.location0) AS location
    FROM ${handle.name("properties.entity")} e
    LEFT JOIN ${handle.name("manta.attached")} a USING (entity)
    LEFT JOIN (SELECT entity, any_value(location0) AS location0 FROM ${handle.name("manta.branches")} GROUP BY entity) b USING (entity)
    WHERE e.entity = ${sqlString(entity)}
    LIMIT 1`);
  return rows[0] ?? null;
}
