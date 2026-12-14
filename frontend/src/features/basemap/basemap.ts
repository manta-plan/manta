// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { RequestTransformFunction } from "maplibre-gl";

// The basemap providers' keys and endpoints. With a key, a request goes to the
// keyed endpoint; without one, to the anonymous endpoint, as in local development.

export type BasemapKeys = {
  carto_api_key: string | null;
  esri_api_key: string | null;
};

export const NO_BASEMAP_KEYS: BasemapKeys = { carto_api_key: null, esri_api_key: null };

const ESRI_IMAGERY_ANONYMOUS =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer";
const ESRI_IMAGERY_KEYED =
  "https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer";

/** `url` with the CARTO key added, or undefined when it is not on one of CARTO's hosts. */
export function withCartoKey(url: string, key: string): string | undefined {
  const parsed = new URL(url);
  if (!parsed.hostname.endsWith(".cartocdn.com")) return undefined;
  parsed.searchParams.set("key", key);
  return parsed.toString();
}

/**
 * Adds the CARTO key to every request to CARTO's hosts: the style, and the tiles, glyphs and
 * sprite the style names, which come without it. Undefined without a key.
 */
export function cartoRequests(key: string | null): RequestTransformFunction | undefined {
  if (key === null) return undefined;
  return (url) => {
    const keyed = withCartoKey(url, key);
    return keyed === undefined ? undefined : { url: keyed };
  };
}

/** Esri's World Imagery: its tile URL template, and the service JSON that carries its copyright text. */
export function esriImagery(key: string | null): { tiles: string; metadata: string } {
  if (key === null) {
    return {
      tiles: `${ESRI_IMAGERY_ANONYMOUS}/tile/{z}/{y}/{x}`,
      metadata: `${ESRI_IMAGERY_ANONYMOUS}?f=json`,
    };
  }
  const token = encodeURIComponent(key);
  return {
    tiles: `${ESRI_IMAGERY_KEYED}/tile/{z}/{y}/{x}?token=${token}`,
    metadata: `${ESRI_IMAGERY_KEYED}?f=json&token=${token}`,
  };
}

/**
 * The satellite basemap's attribution: Esri's own copyright text from the service JSON, so it
 * follows Esri's changes. Without the text, while it loads or when it can't be read, Esri alone.
 */
export function esriAttribution(copyrightText: string | null): string {
  return copyrightText === null ? "Tiles © Esri" : `Tiles © Esri — ${copyrightText}`;
}

/**
 * The copyright text of Esri's service JSON, or null. Esri answers a refused request with 200
 * and an `error` body, so a missing text is not an error here.
 */
export async function getEsriCopyright(metadataUrl: string): Promise<string | null> {
  const response = await fetch(metadataUrl);
  if (!response.ok) return null;
  const body: unknown = await response.json();
  const text =
    typeof body === "object" && body !== null && "copyrightText" in body
      ? body.copyrightText
      : undefined;
  return typeof text === "string" && text.trim() !== "" ? text : null;
}
