// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { DIFFERENCE_OPTIONS, differenceOption } from "../difference-options";

const axes = (view: keyof typeof DIFFERENCE_OPTIONS) =>
  DIFFERENCE_OPTIONS[view].map((option) => option.query.groupBy.join());

describe("difference options", () => {
  it("draws a bar per carrier, a point per snapshot and a shape per location", () => {
    expect(new Set(axes("bars"))).toEqual(new Set(["carrier"]));
    expect(new Set(axes("time"))).toEqual(new Set(["snapshot"]));
    expect(new Set(axes("map"))).toEqual(new Set(["location"]));
  });

  it("falls back to the view's first option for an id of another view", () => {
    expect(differenceOption("map", "net-dispatch")).toBe(DIFFERENCE_OPTIONS.map[0]);
    expect(differenceOption("time", "net-dispatch").id).toBe("net-dispatch");
  });
});
