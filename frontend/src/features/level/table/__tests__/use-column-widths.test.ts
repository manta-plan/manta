// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  heldWidths,
  MAX_WIDTH,
  MIN_WIDTH,
  minimumWidth,
  parseWidths,
  widthVariable,
  widthVariables,
} from "../use-column-widths";

describe("parseWidths", () => {
  it("reads the widths by header", () => {
    expect(parseWidths('{"Carrier":200,"Bus":96}')).toEqual(
      new Map([
        ["Carrier", 200],
        ["Bus", 96],
      ]),
    );
  });

  it("ignores a store that is empty, corrupt or of another shape", () => {
    for (const text of [null, "", "{", "null", "3", '"Carrier"', "[200]"])
      expect(parseWidths(text).size, `stored: ${text}`).toBe(0);
  });

  it("drops the values out of range or of another type, and keeps the rest", () => {
    const stored = {
      Carrier: 200,
      Bus: MIN_WIDTH - 1,
      Location: MAX_WIDTH + 1,
      Status: "200",
      Region: null,
    };
    expect([...parseWidths(JSON.stringify(stored)).keys()]).toEqual(["Carrier"]);
  });
});

describe("minimumWidth", () => {
  it("leaves room for each control the header holds", () => {
    const plain = minimumWidth({ header: "Bus" });
    expect(plain).toBe(MIN_WIDTH);
    expect(minimumWidth({ header: "p_nom", edit: () => null }), "a pencil").toBeGreaterThan(plain);
    expect(minimumWidth({ header: "p", source: "result" }), "a badge").toBeGreaterThan(plain);
    expect(minimumWidth({ header: "p", series: () => null }), "Chart all").toBeGreaterThan(plain);
    expect(minimumWidth({ header: "Status", headerHelp: "?" }), "help").toBeGreaterThan(plain);
  });
});

describe("heldWidths", () => {
  const columns = [{ header: "Entity" }, { header: "p", series: () => null }];

  it("holds no column until one is resized", () => {
    expect(heldWidths(columns, new Map([["Region", 300]]), null).size).toBe(0);
  });

  it("puts a chosen width before a pinned one", () => {
    const pinned = new Map([
      ["Entity", 150.5],
      ["p", 220],
    ]);
    expect(heldWidths(columns, new Map([["Entity", 300]]), pinned)).toEqual(
      new Map([
        ["Entity", 300],
        ["p", 220],
      ]),
    );
  });

  it("widens a width remembered from a level where the header held less", () => {
    expect(heldWidths(columns, new Map([["p", MIN_WIDTH]]), null).get("p")).toBe(
      minimumWidth(columns[1]),
    );
  });
});

describe("widthVariables", () => {
  it("sets a valid variable for each held column only", () => {
    const columns = [
      { key: "attr:p_nom", header: "p_nom [MW]" },
      { key: "bus", header: "Bus" },
    ];
    expect(widthVariable("attr:p_nom")).toBe("--column-attr_p_nom");
    expect(widthVariables(columns, new Map([["p_nom [MW]", 140]]))).toEqual({
      "--column-attr_p_nom": "140px",
    });
  });
});
