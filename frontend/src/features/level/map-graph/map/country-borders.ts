// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { union } from "@turf/union";
import type { Feature, FeatureCollection, MultiPolygon, Polygon } from "geojson";
import type { WktPolygonal } from "../../../project/lib/wkt";
import type { RegionRow } from "../map-graph-data";

export type CountryBorder = Feature<Polygon | MultiPolygon, { country: string }>;

/** No borders: the layer is off, or the record has fewer than two countries. */
export const NO_BORDERS: FeatureCollection<Polygon | MultiPolygon, { country: string }> = {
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
      geometry: dissolve(country, shapes),
    })),
  };
}

/**
 * The shapes' union. When it fails on a malformed shape, the failure is
 * logged and the shapes are merged one at a time, so only a shape that
 * cannot be merged keeps its own outline.
 */
function dissolve(country: string, shapes: WktPolygonal[]): Polygon | MultiPolygon {
  if (shapes.length === 1) return shapes[0];
  try {
    return unionOf(shapes);
  } catch (error) {
    console.warn(`The ${country} border could not be dissolved: merging region by region`, error);
  }
  let merged: Polygon | MultiPolygon = shapes[0];
  const apart: Polygon["coordinates"][] = [];
  for (const shape of shapes.slice(1)) {
    try {
      merged = unionOf([merged, shape]);
    } catch {
      apart.push(...polygons(shape));
    }
  }
  if (apart.length === 0) return merged;
  return { type: "MultiPolygon", coordinates: [...polygons(merged), ...apart] };
}

/** Two shapes or more as one; throws on a shape the union cannot read. */
function unionOf(shapes: (Polygon | MultiPolygon)[]): Polygon | MultiPolygon {
  const merged = union({
    type: "FeatureCollection",
    features: shapes.map((geometry) => ({ type: "Feature", properties: {}, geometry })),
  });
  if (!merged) throw new Error("The union of the shapes is empty");
  return merged.geometry;
}

function polygons(shape: Polygon | MultiPolygon): Polygon["coordinates"][] {
  return shape.type === "Polygon" ? [shape.coordinates] : shape.coordinates;
}
