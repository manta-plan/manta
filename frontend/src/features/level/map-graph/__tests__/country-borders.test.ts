// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from "vitest";
import { countryBorders } from "../map/country-borders";
import type { RegionRow } from "../map-graph-data";

function square(location: string, x: number, component: string | null = "onshore"): RegionRow {
  return {
    entity: location,
    component,
    location,
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [x, 0],
          [x + 1, 0],
          [x + 1, 1],
          [x, 1],
          [x, 0],
        ],
      ],
    },
  };
}

const countries = new Map([
  ["A", "HR"],
  ["B", "HR"],
  ["C", "SI"],
  ["E", "HR"],
]);

/** A region whose ring is empty: the union throws on it. */
const malformed: RegionRow = {
  entity: "E",
  component: "onshore",
  location: "E",
  geometry: { type: "Polygon", coordinates: [[]] },
};

describe("countryBorders", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("dissolves each country's onshore regions into one outline", () => {
    const borders = countryBorders([square("A", 0), square("B", 1), square("C", 5)], countries);
    expect(
      borders.features.map((feature) => feature.properties.country),
      "one border per country, in first-seen order",
    ).toEqual(["HR", "SI"]);
    const [hr] = borders.features;
    expect(hr.geometry.type, "two adjacent squares merge into one polygon").toBe("Polygon");
    expect(hr.geometry.coordinates, "the merged outline is a single ring").toHaveLength(1);
  });

  it("keeps a country's one region as its border", () => {
    const si = countryBorders([square("A", 0), square("C", 5)], countries).features[1];
    expect(si.properties.country).toBe("SI");
    expect(si.geometry, "a lone region is its own outline, without a union").toEqual(
      square("C", 5).geometry,
    );
  });

  it("logs a failed union and still merges the regions it can", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const [hr] = countryBorders(
      [square("A", 0), malformed, square("B", 1), square("C", 5)],
      countries,
    ).features;
    expect(warn, "the failure names the country").toHaveBeenCalledWith(
      expect.stringContaining("HR"),
      expect.any(Error),
    );
    expect(hr.geometry.type).toBe("MultiPolygon");
    expect(
      hr.geometry.coordinates,
      "the two good squares merge; only the malformed region stays apart",
    ).toHaveLength(2);
    expect(hr.geometry.coordinates[0], "the merged squares are one ring").toHaveLength(1);
  });

  it("draws no border with fewer than two countries", () => {
    expect(countryBorders([square("A", 0), square("B", 1)], countries).features).toEqual([]);
    expect(countryBorders([], countries).features, "no region shapes, no border").toEqual([]);
    expect(
      countryBorders([square("A", 0), square("C", 5)], new Map()).features,
      "no location countries, no border",
    ).toEqual([]);
  });

  it("leaves out offshore regions and regions without a country", () => {
    const borders = countryBorders(
      [square("A", 0), square("C", 5, "offshore"), square("D", 9)],
      countries,
    );
    expect(borders.features, "SI is only offshore, so one country is left").toEqual([]);
  });
});
