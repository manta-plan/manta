// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cartoRequests,
  esriAttribution,
  esriImagery,
  getEsriCopyright,
  withCartoKey,
} from "../basemap";

describe("cartoRequests", () => {
  it("adds no transform without a key", () => {
    expect(cartoRequests(null), "without a key, CARTO requests are sent unchanged").toBeUndefined();
  });
});

describe("withCartoKey", () => {
  it.each([
    "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
    "https://tiles.basemaps.cartocdn.com/v/20261118-01/vectortiles/carto.streets/v2/1/0/0.mvt",
    "https://tiles.basemaps.cartocdn.com/fonts/Noto%20Sans%20Regular/0-255.pbf",
  ])("adds the key to %s", (url) => {
    const keyed = withCartoKey(url, "k&y")!;

    expect(
      new URL(keyed).searchParams.get("key"),
      "the key is URL-encoded in the query string",
    ).toBe("k&y");
    expect(keyed.startsWith(`${url}?`), "only the key parameter is added to the original URL").toBe(
      true,
    );
  });

  it("leaves other hosts alone", () => {
    expect(
      withCartoKey("https://server.arcgisonline.com/tile/1/0/0", "key"),
      "requests to hosts other than CARTO's are not given the key",
    ).toBeUndefined();
  });
});

describe("esriImagery", () => {
  it("uses the anonymous endpoint without a key", () => {
    expect(esriImagery(null)).toEqual({
      tiles:
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      metadata:
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer?f=json",
    });
  });

  it("uses the keyed endpoint with the key as token", () => {
    expect(esriImagery("a/b")).toEqual({
      tiles:
        "https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=a%2Fb",
      metadata:
        "https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer?f=json&token=a%2Fb",
    });
  });
});

describe("esriAttribution", () => {
  it("credits Esri's own copyright text", () => {
    expect(esriAttribution("Source: Esri, Vantor")).toBe("Tiles © Esri — Source: Esri, Vantor");
  });

  it("credits Esri alone without the text", () => {
    expect(esriAttribution(null)).toBe("Tiles © Esri");
  });
});

describe("getEsriCopyright", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function respondWith(body: unknown, ok = true) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok, json: async () => body })),
    );
  }

  it("reads the copyright text", async () => {
    respondWith({ copyrightText: "Source: Esri" });

    expect(
      await getEsriCopyright("https://example.test"),
      "the attribution uses Esri's copyright text as published",
    ).toBe("Source: Esri");
  });

  it.each([
    ["an error body", { error: { code: 499, message: "Token Required." } }, true],
    ["an empty text", { copyrightText: " " }, true],
    ["a failed response", {}, false],
  ])("gives null for %s", async (_, body, ok) => {
    respondWith(body, ok);

    expect(
      await getEsriCopyright("https://example.test"),
      "an unusable response yields no copyright text, so the attribution falls back to Esri alone",
    ).toBeNull();
  });
});
