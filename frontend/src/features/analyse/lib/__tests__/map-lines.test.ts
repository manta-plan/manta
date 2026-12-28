// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import type { QueryResult } from "../custom-query";
import {
  MAX_LINE_WIDTH,
  MIN_LINE_WIDTH,
  arrowFeatures,
  bearing,
  colourExpression,
  connectionsOf,
  isConnectionResult,
  lineFeatures,
  locationPoints,
  mapLayerStyle,
  scaleDomain,
  type Position,
} from "../map-lines";

const result = {
  table: {} as QueryResult["table"],
  xColumn: "location0",
  seriesColumn: "location1",
  xLabels: ["A", "B"],
  series: [
    { name: "B", values: [4, null] },
    { name: "C", values: [-2, 1] },
  ],
} satisfies QueryResult;

const points = new globalThis.Map<string, Position>([
  ["A", [0, 0]],
  ["B", [10, 0]],
  ["C", [0, 10]],
]);

describe("map legends", () => {
  it.each([true, false])(
    "distinguishes overlapping layers with the same metric (diverging %s)",
    (diverging) => {
      const areas = mapLayerStyle("Energy", diverging, "Locations");
      const lines = mapLayerStyle("Energy", diverging, "Lines");
      expect(areas.label).toBe("Locations · Energy");
      expect(lines.label).toBe("Lines · Energy");
      expect(lines.ramp.some((colour) => areas.ramp.includes(colour))).toBe(false);
      const single = mapLayerStyle("Energy", diverging, null);
      expect(single.label).toBe("Energy");
      expect(single.ramp).toEqual(areas.ramp);
    },
  );
});

describe("connections", () => {
  it("reads an X axis and a series as the two ends", () => {
    expect(isConnectionResult(result)).toBe(true);
    expect(isConnectionResult({ ...result, seriesColumn: null })).toBe(false);
    expect(connectionsOf(result)).toEqual([
      { from: "A", to: "B", value: 4 },
      { from: "B", to: "B", value: null },
      { from: "A", to: "C", value: -2 },
      { from: "B", to: "C", value: 1 },
    ]);
  });

  it("puts a location at the mean of its buses", () => {
    const placedAt = locationPoints([
      { location: "A", x: 0, y: 0 },
      { location: "A", x: 2, y: 4 },
      { location: "B", x: 5, y: 5 },
    ]);
    expect(placedAt.get("A")).toEqual([1, 2]);
    expect(placedAt.get("B")).toEqual([5, 5]);
  });
});

describe("scaleDomain", () => {
  it("keeps a fixed domain", () => {
    expect(scaleDomain([5], { diverging: false, domain: [0, 100] })).toEqual([0, 100]);
  });

  it("is symmetric around zero when diverging", () => {
    expect(scaleDomain([-3, 1, null], { diverging: true, domain: null })).toEqual([-3, 3]);
    expect(scaleDomain([], { diverging: true, domain: null })).toEqual([-1, 1]);
    expect(scaleDomain([0], { diverging: true, domain: null })).toEqual([-1, 1]);
  });

  it("spans the values otherwise, widening a single value", () => {
    expect(scaleDomain([2, 5], { diverging: false, domain: null })).toEqual([2, 5]);
    expect(scaleDomain([2, 2], { diverging: false, domain: null })).toEqual([1, 3]);
  });
});

describe("lineFeatures", () => {
  it("draws the connections with both ends placed and a value, widest for the largest", () => {
    const lines = lineFeatures(connectionsOf(result), points);
    expect(lines.map((line) => [line.properties.from, line.properties.to])).toEqual([
      ["A", "B"],
      ["A", "C"],
      ["B", "C"],
    ]);
    expect(lines[0].properties.width, "the largest value is the widest").toBe(MAX_LINE_WIDTH);
    expect(lines[1].properties.width).toBeGreaterThan(MIN_LINE_WIDTH);
    expect(lines[1].properties.width).toBeLessThan(MAX_LINE_WIDTH);
    expect(lines[0].geometry.coordinates).toEqual([
      [0, 0],
      [10, 0],
    ]);
  });

  it("skips a connection whose end has no position", () => {
    const lines = lineFeatures([{ from: "A", to: "Z", value: 1 }], points);
    expect(lines, "no line to an unplaced location").toEqual([]);
  });
});

describe("arrowFeatures", () => {
  it("points from the first end to the second for a positive value", () => {
    const [arrow] = arrowFeatures([{ from: "A", to: "B", value: 3 }], points);
    expect(arrow.geometry.coordinates).toEqual([5, 0]);
    expect(arrow.properties.bearing).toBeCloseTo(90);
  });

  it("points back for a negative value and has none for zero", () => {
    const [arrow] = arrowFeatures([{ from: "A", to: "B", value: -3 }], points);
    expect(arrow.properties.bearing).toBeCloseTo(270);
    expect(arrowFeatures([{ from: "A", to: "B", value: 0 }], points)).toEqual([]);
  });

  it("measures a bearing clockwise from north", () => {
    expect(bearing([0, 0], [0, 1])).toBeCloseTo(0);
    expect(bearing([0, 0], [0, -1])).toBeCloseTo(180);
  });
});

describe("colourExpression", () => {
  it("spaces the colours evenly over the domain", () => {
    expect(colourExpression("value", [-4, 4], ["a", "b", "c"])).toEqual([
      "interpolate",
      ["linear"],
      ["get", "value"],
      -4,
      "a",
      0,
      "b",
      4,
      "c",
    ]);
  });
});
