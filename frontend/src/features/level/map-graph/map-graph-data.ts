// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useMemo } from "react";
import { useShownData } from "../../project/lib/record-data";
import { countryName } from "../../project/lib/record-format";
import { sqlString } from "../../project/lib/record-server/client";
import type { RecordHandle } from "../../project/lib/record-server/handle";
import { parseWktLineString, parseWktPolygonal, type WktPolygonal } from "../../project/lib/wkt";
import { ALL_ENTITIES, levelPageId, type Level } from "../level";
import { levelCtes, scopeKey, type QueryContext, type LevelQueryScope } from "../level-sql";
import { NO_SELECTION, type Selection } from "../level-store";

// What the map and the graph read: the record's places (buses, regions,
// branches between locations, active in the period), what the level
// highlights, and the entities that have a location of their own.

export interface BusRow {
  bus: string;
  carrier: string | null;
  location: string;
  x: number;
  y: number;
}

export interface RegionRow {
  entity: string;
  /** 'onshore' or 'offshore' (or another the record names); null when untagged. */
  component: string | null;
  location: string | null;
  geometry: WktPolygonal;
}

/** A line, link or transformer between two locations, active in the period. */
export interface BranchRow {
  entity: string;
  ctype: string;
  carrier: string | null;
  bus0: string;
  bus1: string;
  location0: string;
  location1: string;
  capacity: number | null;
  capacity_opt: number | null;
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

/** The level without the map's location selection: what the map frames, so a selection never moves it. */
export function levelOnlyScope(scope: LevelQueryScope): LevelQueryScope {
  return { ...scope, locations: [], lines: [] };
}

const num = (value: unknown) => (value === null || value === undefined ? null : Number(value));

function loadBuses(handle: RecordHandle): Promise<BusRow[]> {
  return handle
    .serverQuery<BusRow>(`
    SELECT bus, carrier, location, x, y FROM ${handle.name("manta.bus_location")}
    WHERE NOT virtual ORDER BY location, bus`)
    .then((rows) => rows.map((row) => ({ ...row, x: Number(row.x), y: Number(row.y) })));
}

/** Every real bus (virtual ones, such as EU, aren't places). */
export function useBuses() {
  return useShownData("side-buses", [], loadBuses);
}

async function loadRegions(handle: RecordHandle): Promise<RegionRow[]> {
  const rows = await handle.serverQuery<{
    entity: string;
    component: string | null;
    location: string | null;
    bus: string | null;
    wkt: string;
  }>(`SELECT entity, component, location, bus, wkt FROM ${handle.name("manta.regions")}`);
  return rows.flatMap((row) => {
    const geometry = row.wkt ? parseWktPolygonal(row.wkt) : null;
    return geometry
      ? [
          {
            entity: row.entity,
            component: row.component,
            location: row.location ?? row.bus,
            geometry,
          },
        ]
      : [];
  });
}

/** Region shapes, tagged onshore or offshore. */
export function useRegions() {
  return useShownData("side-regions", [], loadRegions);
}

function loadBranches(context: QueryContext): Promise<BranchRow[]> {
  return context.handle
    .serverQuery<BranchRow>(`
    WITH ${levelCtes(context)}
    SELECT b.entity, b.ctype, b.carrier, b.bus0, b.bus1, b.location0, b.location1, e.capacity, e.capacity_opt
    FROM ${context.handle.name("manta.branches")} b
    JOIN entities e ON e.entity = b.entity AND e.in_period
    WHERE b.scope = 'between'
    ORDER BY b.entity`)
    .then((rows) =>
      rows.map((row) => ({
        ...row,
        capacity: num(row.capacity),
        capacity_opt: num(row.capacity_opt),
      })),
    );
}

/** Branches between locations, active in the period. */
export function useBranches(scope: LevelQueryScope | null) {
  const base = scope && baseScope(scope);
  return useShownData("side-branches", base ? [base.period] : null, (handle) =>
    loadBranches({ handle, scope: base! }),
  );
}

// ------------------------------------------------------------ Highlight

export interface Highlight {
  /** Everything is highlighted (All entities, All locations). */
  all: boolean;
  /** Highlighted locations (the selected ones, the members' own, or the level's). */
  locations: Set<string>;
  /** Highlighted real buses. */
  buses: Set<string>;
  /** Lines that are members. */
  lines: Set<string>;
  /** The end locations of the selected lines and links: lit on the map like `locations`, but not part of the selection, so nothing else counts them. */
  lineEndLocations: Set<string>;
  /** Members at the level. */
  members: number;
}

interface HighlightRow {
  locations: string[] | null;
  buses: string[] | null;
  lines: string[] | null;
  members: number;
}

function loadHighlight(context: QueryContext): Promise<HighlightRow> {
  return context.handle
    .serverQuery<HighlightRow>(`
    WITH ${levelCtes(context)},
    nonline AS (SELECT * FROM members WHERE ctype <> 'Line')
    SELECT
      (SELECT list(DISTINCT location) FROM nonline WHERE location IS NOT NULL) AS locations,
      (SELECT list(DISTINCT u.bus) FROM (SELECT unnest(buses) AS bus FROM nonline) u
         JOIN ${context.handle.name("manta.bus_location")} b ON b.bus = u.bus WHERE NOT b.virtual) AS buses,
      (SELECT list(entity) FROM members WHERE ctype = 'Line') AS lines,
      (SELECT count(*) FROM members)::INTEGER AS members`)
    .then((rows) => rows[0] ?? { locations: [], buses: [], lines: [], members: 0 });
}

const NONE: readonly string[] = [];

/**
 * What the map highlights: the scope's selection (locations and lines) when
 * it has one, else the level's members' buses and lines (the level's own
 * location or bus in location mode).
 */
export function useHighlight(
  level: Level,
  scope: LevelQueryScope | null,
  buses: BusRow[] | null,
  branches: BranchRow[] | null,
): Highlight | null {
  const data = useShownData("side-highlight", scope ? [scopeKey(scope)] : null, (handle) =>
    loadHighlight({ handle, scope: scope! }),
  );
  const row = data.status === "ready" ? data.data : null;
  const key = levelPageId(level);
  const locations = scope?.locations ?? NONE;
  const lines = scope?.lines ?? NONE;
  // One object while nothing changed: the map rebuilds its features from it.
  return useMemo(
    // eslint-disable-next-line react-hooks/exhaustive-deps
    () => (row && buses ? highlightOf(level, row, buses, branches, { locations, lines }) : null),
    // level is new each render; its page id says when it changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, row, buses, branches, locations, lines],
  );
}

/**
 * Whatever the level, a selection lights its own locations, their buses and
 * the members' lines there, and the selected lines themselves with the
 * locations at their ends (`lineEndLocations`, for the map's look only).
 */
function selectionHighlight(
  row: HighlightRow,
  buses: BusRow[],
  branches: BranchRow[] | null,
  selection: Selection,
): Highlight {
  const locations = new Set(selection.locations);
  const selectedLines = new Set(selection.lines);
  return {
    all: false,
    locations,
    buses: new Set(buses.filter((bus) => locations.has(bus.location)).map((bus) => bus.bus)),
    lines: new Set([...(row.lines ?? []), ...selection.lines]),
    lineEndLocations: new Set(
      (branches ?? [])
        .filter((branch) => selectedLines.has(branch.entity))
        .flatMap((branch) => [branch.location0, branch.location1]),
    ),
    members: row.members,
  };
}

export function highlightOf(
  level: Level,
  row: HighlightRow,
  buses: BusRow[],
  branches: BranchRow[] | null,
  selection: Selection = NO_SELECTION,
): Highlight {
  if (selection.locations.length > 0 || selection.lines.length > 0)
    return selectionHighlight(row, buses, branches, selection);
  const all = level.kind === "all-entities" || level.kind === "all-locations";
  if (all)
    return {
      all,
      locations: new Set(buses.map((bus) => bus.location)),
      buses: new Set(buses.map((bus) => bus.bus)),
      lines: new Set(branches?.filter((b) => b.ctype === "Line").map((b) => b.entity)),
      lineEndLocations: new Set(),
      members: row.members,
    };
  const real = new Set(buses.map((bus) => bus.location));
  let locations = new Set((row.locations ?? []).filter((location) => real.has(location)));
  let busSet = new Set(row.buses ?? []);
  if (level.kind === "location") {
    locations = new Set([level.location]);
    busSet = new Set(buses.filter((bus) => bus.location === level.location).map((bus) => bus.bus));
  } else if (level.kind === "bus") {
    const location = level.location ?? buses.find((bus) => bus.bus === level.bus)?.location;
    locations = new Set(location ? [location] : []);
    busSet = new Set([level.bus]);
  } else if (level.kind === "entity") {
    // A Line (not counted above): both its ends.
    const line = branches?.find(
      (branch) => branch.entity === level.entity && branch.ctype === "Line",
    );
    if (line) {
      locations.add(line.location0);
      locations.add(line.location1);
      busSet.add(line.bus0);
      busSet.add(line.bus1);
    }
  }
  return {
    all,
    locations,
    buses: busSet,
    lines: new Set(row.lines ?? []),
    lineEndLocations: new Set(),
    members: row.members,
  };
}

// ------------------------------------------------------------ Entity geometry

// manta.entity_geometry (entity, ctype, carrier, kind 'point' | 'route' |
// 'area', wkt, lon, lat) is new on the server: a registration without it has
// no siting, and says so once.
const missingGeometry = new Set<string>();

/** Whether a query failed because the relation isn't there (an older server), not because of a timeout or the like. */
export function isMissingRelation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /does not exist|not found/i.test(message) && /entity_geometry/i.test(message);
}

async function readGeometry<T>(handle: RecordHandle, sql: string): Promise<T[] | null> {
  const key = `${handle.project}\n${handle.prefix}`;
  if (missingGeometry.has(key)) return null;
  try {
    return await handle.serverQuery<T>(sql);
  } catch (error) {
    // Anything but a missing relation (a timeout...) is thrown, so a later fetch retries.
    if (!isMissingRelation(error)) throw error;
    missingGeometry.add(key);
    console.warn("No manta.entity_geometry in the record: the map shows no entity siting.", error);
    return null;
  }
}

export interface SiteRow {
  entity: string;
  ctype: string;
  carrier: string | null;
  /** The entity's bus's location: where its dashed line goes. */
  location: string | null;
  lon: number;
  lat: number;
}

function loadSites(context: QueryContext): Promise<SiteRow[] | null> {
  return readGeometry<SiteRow>(
    context.handle,
    `
    WITH ${levelCtes(context)}
    SELECT g.entity, m.ctype, m.carrier, m.location, g.lon, g.lat
    FROM ${context.handle.name("manta.entity_geometry")} g
    JOIN members m USING (entity)
    WHERE g.kind = 'point' AND g.lon IS NOT NULL AND g.lat IS NOT NULL
    ORDER BY g.entity`,
  ).then(
    (rows) => rows && rows.map((row) => ({ ...row, lon: Number(row.lon), lat: Number(row.lat) })),
  );
}

/** The scope's entities with a location of their own; null when the record has none to give. */
export function useSites(scope: LevelQueryScope | null) {
  return useShownData("side-sites", scope ? [scopeKey(scope)] : null, (handle) =>
    loadSites({ handle, scope: scope! }),
  );
}

/** A LINESTRING's or MULTILINESTRING's points, parts joined end to end: enough to draw a route. */
export function routePoints(wkt: string): [number, number][] {
  if (!/LINESTRING/i.test(wkt)) return [];
  const parts = wkt.match(/\(([^()]+)\)/g) ?? [];
  return parts.flatMap((part) => parseWktLineString(`LINESTRING${part}`));
}

async function loadRoutes(handle: RecordHandle): Promise<Map<string, [number, number][]>> {
  const rows = await readGeometry<{ entity: string; wkt: string }>(
    handle,
    `SELECT entity, wkt FROM ${handle.name("manta.entity_geometry")} WHERE kind = 'route' AND wkt IS NOT NULL`,
  );
  const routes = new Map<string, [number, number][]>();
  for (const row of rows ?? []) {
    const points = routePoints(row.wkt);
    if (points.length >= 2) routes.set(row.entity, points);
  }
  return routes;
}

/** Each branch's own route, where the record has one. */
export function useRoutes() {
  return useShownData("side-routes", [], loadRoutes);
}

// ------------------------------------------------------------ Focus

export interface FocusTarget {
  entity: string;
  ctype: string;
  carrier: string | null;
  location: string | null;
  location1: string | null;
  site: [number, number] | null;
}

async function loadFocus(context: QueryContext, entity: string): Promise<FocusTarget | null> {
  const [rows, sites] = await Promise.all([
    context.handle.serverQuery<Omit<FocusTarget, "site">>(`
      WITH ${levelCtes(context)}
      SELECT entity, ctype, carrier, location, location1 FROM entities WHERE entity = ${sqlString(entity)}`),
    readGeometry<{ lon: number; lat: number }>(
      context.handle,
      `
      SELECT lon, lat FROM ${context.handle.name("manta.entity_geometry")}
      WHERE entity = ${sqlString(entity)} AND kind = 'point' AND lon IS NOT NULL AND lat IS NOT NULL LIMIT 1`,
    ),
  ]);
  const row = rows[0];
  if (!row) return null;
  const site = sites?.[0];
  return { ...row, site: site ? [Number(site.lon), Number(site.lat)] : null };
}

/** Where the entity the table asked about is: its site, its bus's location, a branch's ends. */
export function useFocusTarget(scope: LevelQueryScope | null, entity: string | null) {
  const base = scope && baseScope(scope);
  return useShownData("side-focus", base && entity ? [base.period, entity] : null, (handle) =>
    loadFocus({ handle, scope: base! }, entity!),
  );
}

// ------------------------------------------------------------ Area name

async function loadAreaName(handle: RecordHandle): Promise<string | null> {
  const rows = await handle
    .serverQuery<{ country: string }>(
      `SELECT DISTINCT country FROM ${handle.name("properties.bus")} WHERE country IS NOT NULL AND country <> ''`,
    )
    .catch(() => []);
  return rows.length === 1 ? countryName(rows[0].country) : null;
}

/** The record's country, when all its buses are in one ("Belgium"); null otherwise. */
export function useAreaName(): string | null {
  const data = useShownData("side-area", [], loadAreaName);
  return data.status === "ready" ? data.data : null;
}

// ------------------------------------------------------------ Countries

/** No location countries: before they are read, or for a record without them. */
export const NO_COUNTRIES: ReadonlyMap<string, string> = new Map();

/** Whether the read failed because `properties.bus` has no `country` column, not a timeout or the like. */
function isMissingCountryColumn(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /column "?country"? (not found|does not exist)|column named "?country"?/i.test(message);
}

/**
 * The country most of a location's buses are in, from rows of buses per
 * location and country; on a tie, the code first in alphabetical order.
 */
export function mostCommonCountry(
  rows: { location: string; country: string; buses: number }[],
): Map<string, string> {
  const best = new Map<string, { country: string; buses: number }>();
  for (const row of rows) {
    const current = best.get(row.location);
    if (
      !current ||
      row.buses > current.buses ||
      (row.buses === current.buses && row.country < current.country)
    )
      best.set(row.location, row);
  }
  return new Map([...best].map(([location, { country }]) => [location, country]));
}

/**
 * Each real location's country: the one most of its buses have in
 * `properties.bus.country`, the code first in alphabetical order on a tie.
 * Locations without one are left out; a record without the column has
 * none. Any other failure is thrown.
 */
export async function loadLocationCountries(handle: RecordHandle): Promise<Map<string, string>> {
  try {
    const rows = await handle.serverQuery<{ location: string; country: string; buses: number }>(
      `
    SELECT bl.location, b.country, count(*) AS buses
    FROM ${handle.name("manta.bus_location")} bl
    JOIN ${handle.name("properties.bus")} b ON b.bus = bl.bus
    WHERE b.country IS NOT NULL AND b.country <> '' AND NOT bl.virtual
    GROUP BY bl.location, b.country
    ORDER BY bl.location, b.country`,
    );
    return mostCommonCountry(rows);
  } catch (error) {
    if (!isMissingCountryColumn(error)) throw error;
    return new Map();
  }
}

/** Location to country code, one read per record for the tree and the map. */
export function useLocationCountries() {
  return useShownData("side-location-countries", [], loadLocationCountries);
}

// ------------------------------------------------------------ Summary

export interface MapSummary {
  /** Highlighted real buses, of all of them. */
  buses: number;
  allBuses: number;
  /** Far ends of highlighted lines that are not themselves highlighted. */
  lineEnds: number;
  /** Highlighted lines, of all of them. */
  lines: number;
  allLines: number;
  /** The level's entities with a location of their own, of its members; null when the record has no siting. */
  located: number | null;
  members: number;
}

/** Locations at the far end of a highlighted line that the level doesn't highlight itself. */
export function lineEndsOf(highlight: Highlight, branches: BranchRow[] | null): Set<string> {
  const found = new Set<string>();
  if (highlight.all) return found;
  for (const branch of branches ?? []) {
    if (branch.ctype !== "Line" || !highlight.lines.has(branch.entity)) continue;
    for (const location of [branch.location0, branch.location1])
      if (!highlight.locations.has(location)) found.add(location);
  }
  return found;
}

/** What the map shows of the level, in numbers: the line above the map. */
export function mapSummaryOf(
  level: Level,
  highlight: Highlight,
  buses: BusRow[],
  branches: BranchRow[] | null,
  sites: SiteRow[] | null,
): MapSummary {
  const lines = branches?.filter((branch) => branch.ctype === "Line") ?? [];
  return {
    buses: highlight.buses.size,
    allBuses: buses.length,
    lineEnds: lineEndsOf(highlight, branches).size,
    lines: lines.filter((branch) => highlight.all || highlight.lines.has(branch.entity)).length,
    allLines: lines.length,
    located: sites === null ? null : sites.length,
    members: level.kind === "entity" ? 1 : highlight.members,
  };
}
