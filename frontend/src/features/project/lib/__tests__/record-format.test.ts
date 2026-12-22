// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { countryName, formatRatio, formatValue, ratioTitle } from "../record-format";

describe("formatValue", () => {
  it("shows a year without thousands grouping", () => {
    expect(formatValue("2020", { name: "build_year", dtype: "int", unit: null })).toBe("2020");
    expect(formatValue("2020.0", { name: "build_year", dtype: "float", unit: null })).toBe("2020");
    expect(formatValue("2050", { name: "build_year", unit: null }), "a year without a dtype").toBe(
      "2050",
    );
  });

  it("groups thousands of any other number", () => {
    expect(formatValue("12345", { name: "p_nom", dtype: "int", unit: null })).toBe("12,345");
    expect(formatValue("12345", { dtype: "int", unit: null }), "no name").toBe("12,345");
    expect(formatValue("2020", { name: "year_built", dtype: "int", unit: null })).toBe("2,020");
  });

  it("keeps a year's unit and an empty value's dash", () => {
    expect(formatValue("2020", { name: "build_year", dtype: "int", unit: "a" })).toBe("2020 a");
    expect(formatValue(null, { name: "build_year", dtype: "int", unit: null })).toBe("—");
  });
});

describe("formatRatio", () => {
  it.each([
    [1.2345, "×1.23", false],
    [null, "—", true],
    [Number.POSITIVE_INFINITY, "—", true],
  ])(
    "shows %s as %s, with a hover text saying why there is none: %s",
    (ratio, shown, explained) => {
      expect(formatRatio(ratio)).toBe(shown);
      expect(ratioTitle(ratio) !== undefined, "only a missing ratio is explained").toBe(explained);
    },
  );
});

describe("countryName", () => {
  it("names a region code in English", () => {
    expect(countryName("HR")).toBe("Croatia");
    expect(countryName("SI")).toBe("Slovenia");
  });

  it("falls back to the code when Intl can't name it", () => {
    expect(countryName("XX"), "a well-formed code Intl doesn't know").toBe("XX");
    expect(countryName("not a code"), "a malformed code Intl rejects").toBe("not a code");
    expect(countryName(""), "an empty code").toBe("");
  });
});
