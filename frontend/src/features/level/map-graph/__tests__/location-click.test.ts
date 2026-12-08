// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { ALL_ENTITIES, type Level } from "../../level";
import { NO_SELECTION } from "../../level-store";
import {
  fliesTo,
  mapClick,
  selectionClick,
  type ClickLayer,
  type ClickedFeature,
  type SelectionTarget,
} from "../map/location-click";

const atA: Level = { kind: "location", location: "A" };
const be00: SelectionTarget = { kind: "location", name: "BE0 0 AC" };
const be01: SelectionTarget = { kind: "location", name: "BE0 1 AC" };
const ac0: SelectionTarget = { kind: "line", name: "AC 0" };

describe("selection click on the map", () => {
  it("R1: a plain click moves the selection to the clicked location", () => {
    const first = selectionClick(ALL_ENTITIES, NO_SELECTION, be00, false);
    expect(first).toEqual({ locations: ["BE0 0 AC"], lines: [] });
    expect(selectionClick(ALL_ENTITIES, first, be01, false), "it does not grow").toEqual({
      locations: ["BE0 1 AC"],
      lines: [],
    });
    expect(
      selectionClick(ALL_ENTITIES, first, be00, false),
      "a plain click on the only selected object keeps it",
    ).toEqual(first);
  });

  it("R1: Ctrl/⌘+click adds a location to the selection", () => {
    const selection = { locations: ["BE0 0 AC"], lines: [] };
    expect(selectionClick(ALL_ENTITIES, selection, be01, true)).toEqual({
      locations: ["BE0 0 AC", "BE0 1 AC"],
      lines: [],
    });
  });

  it("R2: a plain click on a line selects only the line", () => {
    const selection = { locations: ["BE0 0 AC"], lines: ["AC 1"] };
    expect(selectionClick(ALL_ENTITIES, selection, ac0, false)).toEqual({
      locations: [],
      lines: ["AC 0"],
    });
  });

  it("R3: a plain click on a location drops the selected line", () => {
    const selection = { locations: [], lines: ["AC 0"] };
    expect(selectionClick(ALL_ENTITIES, selection, be00, false)).toEqual({
      locations: ["BE0 0 AC"],
      lines: [],
    });
  });

  it("R4: Ctrl/⌘+click adds a line beside the locations, and again removes only the line", () => {
    const withLine = selectionClick(
      ALL_ENTITIES,
      { locations: ["BE0 0 AC"], lines: [] },
      ac0,
      true,
    );
    expect(withLine).toEqual({ locations: ["BE0 0 AC"], lines: ["AC 0"] });
    expect(selectionClick(ALL_ENTITIES, withLine, ac0, true)).toEqual({
      locations: ["BE0 0 AC"],
      lines: [],
    });
  });

  it("seeds the open location on Ctrl/⌘+click on a location level with nothing selected", () => {
    const b: SelectionTarget = { kind: "location", name: "B" };
    expect(selectionClick(atA, NO_SELECTION, b, true)).toEqual({
      locations: ["A", "B"],
      lines: [],
    });
    expect(
      selectionClick(atA, NO_SELECTION, { kind: "location", name: "A" }, true),
      "the open location once",
    ).toEqual({ locations: ["A"], lines: [] });
    expect(selectionClick(atA, NO_SELECTION, b, false), "no seed on a plain click").toEqual({
      locations: ["B"],
      lines: [],
    });
    expect(selectionClick(atA, NO_SELECTION, ac0, true), "no seed for a line").toEqual({
      locations: [],
      lines: ["AC 0"],
    });
    expect(
      selectionClick(atA, { locations: [], lines: ["AC 0"] }, b, true),
      "no seed once a line is selected",
    ).toEqual({ locations: ["B"], lines: ["AC 0"] });
  });
});

describe("whether a click flies the map", () => {
  it("flies to a selection the click leaves, plain or Ctrl/⌘", () => {
    const plain = selectionClick(ALL_ENTITIES, NO_SELECTION, be00, false);
    expect(fliesTo(plain)).toBe(true);
    expect(fliesTo(selectionClick(ALL_ENTITIES, plain, ac0, true)), "adding a line").toBe(true);
    const both = { locations: ["BE0 0 AC"], lines: ["AC 0"] };
    expect(fliesTo(selectionClick(ALL_ENTITIES, both, ac0, true)), "removing one of two").toBe(
      true,
    );
  });

  it("stays put when the click clears the selection", () => {
    expect(fliesTo(NO_SELECTION), "a click on empty map").toBe(false);
    const last = { locations: [], lines: ["AC 0"] };
    expect(
      fliesTo(selectionClick(ALL_ENTITIES, last, ac0, true)),
      "Ctrl/⌘+click on the last selected object",
    ).toBe(false);
  });
});

describe("what a click on the map hits", () => {
  const layers: ClickLayer[] = [
    { id: "sites", kind: "entity", property: "entity" },
    { id: "points", kind: "location", property: "location" },
    { id: "line-hit", kind: "line", property: "entity" },
    { id: "region", kind: "location", property: "location" },
  ];
  const region: ClickedFeature = { layer: { id: "region" }, properties: { location: "A" } };
  const line: ClickedFeature = { layer: { id: "line-hit" }, properties: { entity: "L1" } };
  const bus: ClickedFeature = { layer: { id: "points" }, properties: { location: "B" } };
  const site: ClickedFeature = { layer: { id: "sites" }, properties: { entity: "G1" } };

  it("selects the region when no line is under the cursor", () => {
    expect(mapClick([region], layers)).toEqual({ kind: "location", name: "A" });
  });

  it("hits a line the cursor is on, over the region under it, in any feature order", () => {
    for (const features of [
      [region, line],
      [line, region],
    ])
      expect(mapClick(features, layers)).toEqual({ kind: "line", name: "L1" });
  });

  it("hits a site over a bus point, and a bus point over a line and a region", () => {
    expect(mapClick([region, line, bus], layers)).toEqual({ kind: "location", name: "B" });
    expect(mapClick([bus, site], layers)).toEqual({ kind: "entity", name: "G1" });
  });

  it("hits nothing on empty map, and skips a feature that names nothing", () => {
    expect(mapClick([], layers)).toEqual({ kind: "none" });
    const unnamed: ClickedFeature = { layer: { id: "points" }, properties: { location: "" } };
    expect(mapClick([unnamed, region], layers), "falls through to the region").toEqual({
      kind: "location",
      name: "A",
    });
    expect(mapClick([{ layer: { id: "other" }, properties: null }], layers)).toEqual({
      kind: "none",
    });
  });
});
