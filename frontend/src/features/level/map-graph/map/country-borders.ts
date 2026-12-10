// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { union } from "@turf/union";
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from "geojson";
import type { WktPolygonal } from "../../../project/lib/wkt";
import type { RegionRow } from "../map-graph-data";

export type CountryBorder = Feature<Polygon | MultiPolygon, { country: string }>;

const NO_BORDERS: FeatureCollection<Polygon | MultiPolygon, { country: string }> = {
  type: "FeatureCollection",
  features: [],
};

/**
 * One outline per country: its onshore regions dissolved into one shape, in
 * the order countries first appear. Regions without a country, offshore
 * regions and records with fewer than two countries draw no border.
 */
export function countryBorders(
  regions: RegionRow[],
  countries: ReadonlyMap<string, string>,
): FeatureCollection<Polygon | MultiPolygon, { country: string }> {
  const byCountry = new Map<string, WktPolygonal[]>();
  for (const region of regions) {
    if (region.component === "offshore" || region.location === null) continue;
    const country = countries.get(region.location);
    if (country === undefined) continue;
    const shapes = byCountry.get(country);
    if (shapes) shapes.push(region.geometry);
    else byCountry.set(country, [region.geometry]);
  }
  if (byCountry.size < 2) return NO_BORDERS;
  return {
    type: "FeatureCollection",
    features: [...byCountry].map(([country, shapes]) => ({
      type: "Feature",
      properties: { country },
      geometry: dissolve(shapes),
    })),
  };
}

/** The shapes' union; their plain sum when the union fails on a malformed shape. */
function dissolve(shapes: WktPolygonal[]): Polygon | MultiPolygon {
  try {
    const merged = union({
      type: "FeatureCollection",
      features: shapes.map((geometry) => ({ type: "Feature", properties: {}, geometry })),
    });
    if (merged) return merged.geometry;
  } catch {
    // A self-intersecting region makes the union throw; the plain sum still
    // draws the border, with the inner region edges left in.
  }
  return {
    type: "MultiPolygon",
    coordinates: shapes.flatMap((shape) =>
      shape.type === "Polygon" ? [shape.coordinates] : shape.coordinates,
    ),
  };
}
