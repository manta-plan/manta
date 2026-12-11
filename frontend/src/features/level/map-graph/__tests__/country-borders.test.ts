// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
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
]);

describe("countryBorders", () => {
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
