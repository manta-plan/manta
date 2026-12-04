// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { ALL_ENTITIES, type Level } from "../../level";
import { locationClick } from "../map/location-click";

const atA: Level = { kind: "location", location: "A" };

describe("location click on the map", () => {
  it("selects the highlighted location and the clicked one on Ctrl+Click with nothing selected", () => {
    expect(locationClick(atA, [], "B", true)).toEqual({ kind: "select", locations: ["A", "B"] });
    expect(locationClick(atA, [], "A", true), "the highlighted location once").toEqual({
      kind: "select",
      locations: ["A"],
    });
  });

  it("toggles the clicked location once a selection exists", () => {
    expect(locationClick(atA, ["A", "B"], "A", true)).toEqual({ kind: "select", locations: ["B"] });
    expect(locationClick(atA, ["B"], "B", true), "removing the last one empties it").toEqual({
      kind: "select",
      locations: [],
    });
    expect(locationClick(atA, ["B"], "C", true)).toEqual({ kind: "select", locations: ["B", "C"] });
  });

  it("does not seed the selection off a location level", () => {
    expect(locationClick(ALL_ENTITIES, [], "B", true)).toEqual({
      kind: "select",
      locations: ["B"],
    });
  });

  it("opens the location on a plain click, never touching the selection or a filter", () => {
    for (const selected of [[], ["B", "C"]])
      expect(locationClick(atA, selected, "B", false), "a plain click only highlights").toEqual({
        kind: "open",
        level: { kind: "location", location: "B" },
      });
  });
});
