// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { Selection } from "../../level-store";
import type { BranchRow, BusRow, RegionRow } from "../map-graph-data";

// Points and boxes for the map, in lon/lat.

export type LngLat = [number, number];
export type Bounds = [LngLat, LngLat];

export function cameraBounds(
  focus: Bounds | null | "loading",
  level: Bounds | null | "loading",
  record: Bounds | null,
) {
  const target = focus ?? level ?? record;
  return target === "loading" ? null : target;
}

/** How much a level's frame (and a selection of locations) is padded, as a share of its larger side. */
export const LEVEL_PADDING = 0.18;

/** Each location's point: its own bus (named after it), else its first. */
export function locationPoints(buses: BusRow[]): Map<string, LngLat> {
  const points = new Map<string, LngLat>();
  for (const bus of buses) {
    if (!Number.isFinite(bus.x) || !Number.isFinite(bus.y)) continue;
    if (bus.bus === bus.location || !points.has(bus.location))
      points.set(bus.location, [bus.x, bus.y]);
  }
  return points;
}

export function boundsOf(points: Iterable<LngLat>): Bounds | null {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const [x, y] of points) {
    west = Math.min(west, x);
    east = Math.max(east, x);
    south = Math.min(south, y);
    north = Math.max(north, y);
  }
  return Number.isFinite(west)
    ? [
        [west, south],
        [east, north],
      ]
    : null;
}

export function recordBounds(
  points: Iterable<LngLat>,
  regions: readonly Pick<RegionRow, "geometry">[],
): Bounds | null {
  function* coordinates(): Generator<LngLat> {
    yield* points;
    for (const { geometry } of regions) {
      const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
      for (const [outline] of polygons) {
        if (!outline) continue;
        for (const [x, y] of outline) yield [x, y];
      }
    }
  }
  const found = boundsOf(coordinates());
  return found && padBounds(found, 0.04);
}

/** The box grown by `share` of its larger side on every side (and at least `min` degrees across). */
export function padBounds(
  [[west, south], [east, north]]: Bounds,
  share: number,
  min = 0.08,
): Bounds {
  const width = Math.max(min, east - west);
  const height = Math.max(min, north - south);
  const pad = Math.max(width, height) * share;
  const cx = (west + east) / 2;
  const cy = (south + north) / 2;
  return [
    [cx - width / 2 - pad, cy - height / 2 - pad],
    [cx + width / 2 + pad, cy + height / 2 + pad],
  ];
}

/** The locations at the other end of each of `branches` at a location. */
function neighboursOf(location: string, branches: readonly BranchRow[]): string[] {
  return branches.flatMap((branch) =>
    branch.location0 === location
      ? [branch.location1]
      : branch.location1 === location
        ? [branch.location0]
        : [],
  );
}

/** An asset's frame is at least this many degrees across, so a dense network still shows around it. */
export const ASSET_MIN_SPAN = 0.5;

/** How many of the nearest locations frame an asset with no connected location. */
const NEAREST_LOCATIONS = 3;

/**
 * The points of the network near `from`, a point of an asset at `location`:
 * the locations connected to its own, or the nearest ones when none is. Those
 * more than twice as far as the median one are left out, so one long link
 * doesn't zoom the map out.
 */
function nearNetwork(
  from: LngLat,
  location: string | undefined,
  points: ReadonlyMap<string, LngLat>,
  branches: readonly BranchRow[],
): LngLat[] {
  const byDistance = (names: Iterable<string>) =>
    [...new Set(names)]
      .flatMap((name) => {
        const at = points.get(name);
        return at && name !== location
          ? [{ at, distance: Math.hypot(at[0] - from[0], at[1] - from[1]) }]
          : [];
      })
      .sort((a, b) => a.distance - b.distance);
  const connected = byDistance(location === undefined ? [] : neighboursOf(location, branches));
  const near =
    connected.length > 0 ? connected : byDistance(points.keys()).slice(0, NEAREST_LOCATIONS);
  const median = near[Math.floor((near.length - 1) / 2)]?.distance ?? 0;
  return near.filter(({ distance }) => distance <= 2 * median).map(({ at }) => at);
}

/**
 * The box that frames an asset in its network: its site and its locations,
 * and for an asset at one place the network near it. A line or link between
 * locations is framed by its own ends. Null when the asset has no place.
 */
export function assetBounds(
  locations: Iterable<string>,
  sites: readonly LngLat[],
  points: ReadonlyMap<string, LngLat>,
  branches: readonly BranchRow[] | null,
): Bounds | null {
  const placed = [...locations].filter((location) => points.has(location));
  const own: LngLat[] = [];
  for (const location of placed) {
    const at = points.get(location);
    if (at) own.push(at);
  }
  own.push(...sites);
  const near =
    own.length === 0 || placed.length > 1
      ? []
      : nearNetwork(own[0], placed[0], points, branches ?? []);
  const found = boundsOf([...own, ...near]);
  return found && padBounds(found, LEVEL_PADDING, ASSET_MIN_SPAN);
}

/**
 * The box a click on the map flies to: each selected location with the far
 * ends of its Lines (as a location level framed it), padded like a level;
 * each selected line's ends and route, padded like a focused line. Null when
 * nothing selected has a place.
 */
export function selectionBounds(
  selection: Selection,
  points: ReadonlyMap<string, LngLat>,
  branches: readonly BranchRow[] | null,
  routes: ReadonlyMap<string, LngLat[]> | null,
): Bounds | null {
  const at: LngLat[] = [];
  const allLines = (branches ?? []).filter((branch) => branch.ctype === "Line");
  const add = (location: string) => {
    const point = points.get(location);
    if (point) at.push(point);
  };
  for (const location of selection.locations) {
    add(location);
    for (const end of neighboursOf(location, allLines)) add(end);
  }
  const lines = new Set(selection.lines);
  for (const branch of branches ?? []) {
    if (!lines.has(branch.entity)) continue;
    add(branch.location0);
    add(branch.location1);
    at.push(...(routes?.get(branch.entity) ?? []));
  }
  const found = boundsOf(at);
  if (!found) return null;
  return selection.lines.length > 0
    ? padBounds(found, 0.35, 0.05)
    : padBounds(found, LEVEL_PADDING);
}
