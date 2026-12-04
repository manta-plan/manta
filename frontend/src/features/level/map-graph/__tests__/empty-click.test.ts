// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { emptyClickAction, type EmptyClick } from "../map/empty-click";

const plain: EmptyClick = {
  hit: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  measuring: false,
  selecting: false,
};

describe("emptyClickAction", () => {
  it("resets on a plain click on empty map", () => {
    expect(emptyClickAction(plain)).toBe("reset");
  });

  it.each([
    ["a click on a feature", { hit: true }],
    ["Ctrl+Click", { ctrlKey: true }],
    ["Cmd+Click", { metaKey: true }],
    ["Shift+Click, the start of a box selection", { shiftKey: true }],
    ["measure mode", { measuring: true }],
    ["box-select mode", { selecting: true }],
  ])("ignores %s", (name, change) => {
    expect(emptyClickAction({ ...plain, ...change }), `${name} keeps the view`).toBe("ignore");
  });
});
