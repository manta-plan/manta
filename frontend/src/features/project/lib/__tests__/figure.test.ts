// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

// @vitest-environment happy-dom

import type { Map as MapLibreMap } from "maplibre-gl";
import { describe, expect, it, vi } from "vitest";
import { FIGURE_SCALE, mapFigure } from "../figure";

/** A map that reports a new resolution as a move, as MapLibre does, and notes what it was asked. */
class FakeMap {
  calls: string[] = [];
  heard: string[] = [];
  ratio = 1;
  container = document.createElement("div");
  fire(event: string) {
    this.heard.push(event);
    return this;
  }
  setPixelRatio(ratio: number | null) {
    this.ratio = ratio ?? 1;
    this.calls.push(`ratio ${ratio}`);
    this.fire("move");
  }
  getPixelRatio() {
    return this.ratio;
  }
  redraw() {
    this.calls.push("redraw");
    return this;
  }
  getCanvas() {
    this.calls.push("read");
    return Object.assign(document.createElement("canvas"), { width: 100 * this.ratio });
  }
  getContainer() {
    return this.container;
  }
}

const figureOf = (map: FakeMap) => mapFigure(map as unknown as MapLibreMap);

describe("mapFigure", () => {
  it("draws the map again right before it reads it, sharper than the screen, then puts it back", () => {
    const map = new FakeMap();
    const image = figureOf(map).draw().image;
    expect(image.width, "the picture has FIGURE_SCALE pixels per CSS pixel").toBe(
      100 * FIGURE_SCALE,
    );
    expect(map.calls, "WebGL keeps its drawing only until the task ends").toEqual([
      `ratio ${FIGURE_SCALE}`,
      "redraw",
      "read",
      "ratio null",
      "redraw",
    ]);
  });

  it("does not report a move, which the dashboard would save as an edit", () => {
    const map = new FakeMap();
    figureOf(map).draw();
    expect(map.heard, "no event while the resolution changes").toEqual([]);
    map.fire("move");
    expect(map.heard, "the map reports its moves again afterwards").toEqual(["move"]);
  });

  it("puts the map back when it cannot be drawn", () => {
    const map = new FakeMap();
    const redraw = vi.spyOn(map, "redraw").mockImplementationOnce(() => {
      throw new Error("context lost");
    });
    expect(() => figureOf(map).draw()).toThrow("context lost");
    expect(map.ratio, "the map follows the screen's resolution again").toBe(1);
    expect(redraw, "the map on screen is drawn again").toHaveBeenCalledTimes(2);
  });

  it("leaves the resolution of a sharp screen alone", () => {
    const map = new FakeMap();
    map.ratio = 3;
    figureOf(map).draw();
    expect(map.calls).toEqual(["redraw", "read"]);
  });

  it("reads the credit of the basemap, also while its control is folded", () => {
    const map = new FakeMap();
    map.container.innerHTML =
      '<details><div class="maplibregl-ctrl-attrib-inner"><a>© CARTO</a>, © OpenStreetMap</div></details>';
    expect(figureOf(map).credit()).toBe("© CARTO, © OpenStreetMap");
    map.container.innerHTML = "";
    expect(figureOf(map).credit()).toBe("");
  });
});
