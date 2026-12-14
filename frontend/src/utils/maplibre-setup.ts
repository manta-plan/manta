// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

/**
 * One-time MapLibre setup, imported for its side effects by every component
 * that renders a map: the stylesheet, and the URL of the worker bundle, which
 * MapLibre cannot find by itself once Vite has bundled it.
 */
import { setWorkerUrl } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";

setWorkerUrl(workerUrl);
