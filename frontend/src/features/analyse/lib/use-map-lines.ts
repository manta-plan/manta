// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useMemo } from "react";
import type { QueryResult } from "../lib/custom-query";
import { useBuses } from "../../level/map-graph/map-graph-data";
import { VIRIDIS } from "../../../utils/palette";
import { HIGHER_COLOR, LOWER_COLOR } from "./run-difference";
import {
  arrowFeatures,
  connectionsOf,
  lineFeatures,
  locationPoints,
  scaleDomain,
  type MapScale,
} from "./map-lines";

export const LINE_LAYER_ID = "custom-lines";
const DIVERGING_RAMP = [LOWER_COLOR, "#d9dde2", HIGHER_COLOR];

export function lineRamp(scale: MapScale) {
  return scale.diverging ? DIVERGING_RAMP : [...VIRIDIS];
}

/** What a result's connections draw as: lines, and the end locations they join. */
export function useMapLines(result: QueryResult | null, scale: MapScale) {
  const buses = useBuses();
  return useMemo(() => {
    if (!result || buses.status !== "ready") return null;
    const points = locationPoints(buses.data);
    const connections = connectionsOf(result);
    const lines = lineFeatures(connections, points);
    const ends = new Set(lines.flatMap((line) => [line.properties.from, line.properties.to]));
    return {
      lines: { type: "FeatureCollection" as const, features: lines },
      arrows: {
        type: "FeatureCollection" as const,
        features: scale.diverging ? arrowFeatures(connections, points) : [],
      },
      ends: {
        type: "FeatureCollection" as const,
        features: [...ends].flatMap((name) => {
          const at = points.get(name);
          return at
            ? [
                {
                  type: "Feature" as const,
                  properties: { name },
                  geometry: { type: "Point" as const, coordinates: at },
                },
              ]
            : [];
        }),
      },
      domain: scaleDomain(
        connections.map((connection) => connection.value),
        scale,
      ),
    };
  }, [result, buses, scale]);
}

export type MapLinesData = NonNullable<ReturnType<typeof useMapLines>>;
