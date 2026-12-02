// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { formatValue } from "./record-format";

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
