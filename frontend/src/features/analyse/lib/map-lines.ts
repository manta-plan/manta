// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { QueryResult } from "./custom-query";
import { VIRIDIS } from "../../../utils/palette";
import { HIGHER_COLOR, LOWER_COLOR } from "./run-difference";

// The connections a map element draws as lines between locations: each
// connection coloured by its value, and with a diverging scale also given an
// arrow along its direction.

/** How a map colours its values: along one scale, or around zero. */
export interface MapScale {
  diverging: boolean;
  /** The colour scale's span, or null for the values' own. */
  domain: [number, number] | null;
}

const DIVERGING_RAMP = [LOWER_COLOR, "#d9dde2", HIGHER_COLOR];
const LINE_DIVERGING_RAMP = ["#ae145a", "#566070", "#006348"];
const LINE_SEQUENTIAL_RAMP = ["#fbbf77", "#ed7355", "#b72754", "#730c48"];

export function mapLayerStyle(
  label: string,
  diverging: boolean,
  layer: "Locations" | "Lines" | null,
) {
  const ramp =
    layer === "Lines"
      ? diverging
        ? LINE_DIVERGING_RAMP
        : LINE_SEQUENTIAL_RAMP
      : diverging
        ? DIVERGING_RAMP
        : VIRIDIS;
  return { label: layer ? `${layer} · ${label}` : label, ramp };
}

export type Position = [number, number];

export interface Connection {
  from: string;
  to: string;
  value: number | null;
}

export interface LineFeature {
  type: "Feature";
  properties: { from: string; to: string; value: number; width: number };
  geometry: { type: "LineString"; coordinates: Position[] };
}

export interface ArrowFeature {
  type: "Feature";
  properties: { from: string; to: string; value: number; bearing: number };
  geometry: { type: "Point"; coordinates: Position };
}

export const MIN_LINE_WIDTH = 1.5;
export const MAX_LINE_WIDTH = 8;

/** Whether a result has the shape of connections: the two ends as its X axis and its series. */
export function isConnectionResult(result: QueryResult): boolean {
  return result.xColumn !== null && result.seriesColumn !== null;
}

/** Each (X label, series) cell of a result as a connection from the label to the series' name. */
export function connectionsOf(result: QueryResult): Connection[] {
  return result.series.flatMap((series) =>
    result.xLabels.map((label, index) => ({
      from: label,
      to: series.name,
      value: series.values[index] ?? null,
    })),
  );
}

/** Where each location sits: the mean of its buses. */
export function locationPoints(buses: { location: string; x: number; y: number }[]) {
  const sums = new globalThis.Map<string, { x: number; y: number; count: number }>();
  for (const bus of buses) {
    const sum = sums.get(bus.location) ?? { x: 0, y: 0, count: 0 };
    sums.set(bus.location, { x: sum.x + bus.x, y: sum.y + bus.y, count: sum.count + 1 });
  }
  return new globalThis.Map<string, Position>(
    [...sums].map(([location, sum]) => [location, [sum.x / sum.count, sum.y / sum.count]]),
  );
}

/** The values' colour span: fixed by the scale, symmetric around zero when diverging, else their own. */
export function scaleDomain(values: (number | null)[], scale: MapScale): [number, number] {
  if (scale.domain) return scale.domain;
  const shown = values.filter((value): value is number => value !== null);
  if (shown.length === 0) return scale.diverging ? [-1, 1] : [0, 1];
  if (scale.diverging) {
    const largest = Math.max(...shown.map(Math.abs)) || 1;
    return [-largest, largest];
  }
  const [low, high] = [Math.min(...shown), Math.max(...shown)];
  return low === high ? [low - 1, high + 1] : [low, high];
}

export function lineWidth(value: number, largest: number) {
  const share = largest > 0 ? Math.min(Math.abs(value) / largest, 1) : 0;
  return MIN_LINE_WIDTH + share * (MAX_LINE_WIDTH - MIN_LINE_WIDTH);
}

/** The connections whose two ends have a position, with a value. */
function placed(connections: Connection[], points: globalThis.Map<string, Position>) {
  return connections.flatMap((connection) => {
    const start = points.get(connection.from);
    const end = points.get(connection.to);
    return start && end && connection.value !== null
      ? [{ ...connection, value: connection.value, start, end }]
      : [];
  });
}

/** Lines between the connections' ends, as wide as their value is large against the largest. */
export function lineFeatures(
  connections: Connection[],
  points: globalThis.Map<string, Position>,
): LineFeature[] {
  const shown = placed(connections, points);
  const largest = Math.max(0, ...shown.map((connection) => Math.abs(connection.value)));
  return shown.map((connection) => ({
    type: "Feature",
    properties: {
      from: connection.from,
      to: connection.to,
      value: connection.value,
      width: lineWidth(connection.value, largest),
    },
    geometry: { type: "LineString", coordinates: [connection.start, connection.end] },
  }));
}

/** Degrees clockwise from north of the way from one position to another. */
export function bearing(from: Position, to: Position) {
  const dx = (to[0] - from[0]) * Math.cos(((from[1] + to[1]) / 2) * (Math.PI / 180));
  const dy = to[1] - from[1];
  return (Math.atan2(dx, dy) * (180 / Math.PI) + 360) % 360;
}

/** One arrow per connection at its middle, pointing from the first end to the second for a positive value and back for a negative one. */
export function arrowFeatures(
  connections: Connection[],
  points: globalThis.Map<string, Position>,
): ArrowFeature[] {
  return placed(connections, points)
    .filter((connection) => connection.value !== 0)
    .map((connection) => {
      const forward = connection.value > 0;
      const [start, end] = forward
        ? [connection.start, connection.end]
        : [connection.end, connection.start];
      return {
        type: "Feature",
        properties: {
          from: connection.from,
          to: connection.to,
          value: connection.value,
          bearing: bearing(start, end),
        },
        geometry: {
          type: "Point",
          coordinates: [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2],
        },
      };
    });
}

/** A maplibre `interpolate` expression of `property` along evenly spaced colours over the domain. */
export function colourExpression(
  property: string,
  domain: [number, number],
  ramp: readonly string[],
) {
  const [low, high] = domain;
  const span = high - low || 1;
  return [
    "interpolate",
    ["linear"],
    ["get", property],
    ...ramp.flatMap((color, index) => [low + (span * index) / (ramp.length - 1), color]),
  ];
}
