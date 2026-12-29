// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { StyleSpecification } from "maplibre-gl";
import type { BasemapId } from "../../../project/store/types";
import type { Level } from "../../level";

// Basemaps (CARTO vector, Esri imagery) and the map's own colours.

/**
 * A basemap's style: CARTO's hosted style for a vector basemap, or Esri's World Imagery from
 * `imageryTiles`, credited with `imageryAttribution`, for the satellite one.
 */
export function basemapStyle(
  basemap: BasemapId,
  imageryTiles: string,
  imageryAttribution: string,
): string | StyleSpecification {
  if (basemap === "vector-dark") {
    return "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";
  }
  if (basemap === "vector-light") {
    return "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json";
  }
  return {
    version: 8,
    // CARTO's glyphs, so labels still have fonts.
    glyphs: "https://tiles.basemaps.cartocdn.com/fonts/{fontstack}/{range}.pbf",
    sources: {
      "esri-world-imagery": {
        type: "raster",
        tiles: [imageryTiles],
        tileSize: 256,
        maxzoom: 19,
        attribution: imageryAttribution,
      },
    },
    layers: [{ id: "esri-world-imagery", type: "raster", source: "esri-world-imagery" }],
  };
}

export const COLORS = {
  accent: "#2c73ff",
  accentLight: "#5699ff",
  /** The focus colour (--halo): the focus pulse, the hovered and selected lines and the focused route. A location selection is lit in `accent`. */
  halo: "#38bdf8",
  muted: "#64748b",
  farEnd: "#cbd5e1",
  line: "#94a3b8",
  /** Country borders on the light basemap: a navy that stands apart from the grey region lines. */
  countryBorder: "#1e3a8a",
  /** Country borders on the dark and satellite basemaps, where navy would vanish: a light indigo, kept clear of the sky-blue `halo`. */
  countryBorderOnDark: "#818cf8",
};

/**
 * A branch's drawn width in px: `t` is its 0–1 position on the line colouring
 * ramp, or null when lines are not coloured; else lit lines widen with capacity.
 */
export function branchWidth(on: boolean, capacity: number, t: number | null): number {
  if (t !== null) return 2 + t * 4;
  return on ? Math.min(7, 2 + capacity / 2000) : 1.5;
}

/**
 * The opacity of the network the level doesn't light. An entity lights little
 * of it, so the rest is drawn strongly enough to read (3:1 on the vector
 * basemaps); at any other level it stays faint beside the lit lines.
 */
export function unlitLineOpacity(kind: Level["kind"]): number {
  return kind === "entity" ? 0.9 : 0.45;
}

/** A diamond marker image id for a colour; drawn on demand by the map's missing-image resolver. */
export const diamondIcon = (color: string) => `site-diamond:${color}`;

export function drawDiamond(
  id: string,
): { width: number; height: number; data: Uint8Array } | null {
  if (!id.startsWith("site-diamond:")) return null;
  const color = id.slice("site-diamond:".length);
  const size = 32;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.beginPath();
  context.moveTo(size / 2, 3);
  context.lineTo(size - 3, size / 2);
  context.lineTo(size / 2, size - 3);
  context.lineTo(3, size / 2);
  context.closePath();
  context.fillStyle = color;
  context.fill();
  context.lineWidth = 2.5;
  context.strokeStyle = "rgba(10, 13, 18, 0.85)";
  context.stroke();
  return {
    width: size,
    height: size,
    data: new Uint8Array(context.getImageData(0, 0, size, size).data.buffer),
  };
}
