// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import useSWR from "swr";
import { getJson } from "../../api/manta";
import { NO_BASEMAP_KEYS, getEsriCopyright, type BasemapKeys } from "./basemap";

const basemapConfigUrl = "/v1/basemaps/config";

// The instance's basemap keys. Read at runtime, so one frontend build serves
// instances with and without keys.
export function getBasemapKeys() {
  return getJson<BasemapKeys>(basemapConfigUrl);
}

/**
 * The basemap keys, undefined while they load. A failed request means no keys, so the map
 * still draws, from the anonymous basemaps.
 */
export function useBasemapKeys(): BasemapKeys | undefined {
  const { data, error } = useSWR(basemapConfigUrl, getBasemapKeys, {
    revalidateOnFocus: false,
    revalidateIfStale: false,
    errorRetryCount: 1,
  });
  if (data !== undefined) return data;
  return error !== undefined ? NO_BASEMAP_KEYS : undefined;
}

/** Esri's copyright text from the service JSON at `metadataUrl`; null while it loads, on failure, or when `metadataUrl` is null. */
export function useEsriCopyright(metadataUrl: string | null): string | null {
  const { data } = useSWR(metadataUrl, getEsriCopyright, {
    revalidateOnFocus: false,
    revalidateIfStale: false,
    shouldRetryOnError: false,
  });
  return data ?? null;
}
