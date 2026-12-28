// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { follow } from "./built-in-element-specs";
import { LATEST_PERIOD, type CustomQuery } from "./custom-query";
import { periodContext, subtitleWithPeriods } from "./period-context";

const ENERGY = { columns: ["period", "carrier"], kind: "energy" as const };

const query = (where: CustomQuery["where"], groupBy = ["carrier"]): CustomQuery => ({
  table: "energy_balance",
  aggregate: "sum",
  groupBy,
  where,
  orderBy: null,
  limit: null,
});

describe("the periods in an element's subtitle", () => {
  it.each<[string, CustomQuery, string[], string | null]>([
    ["every period solved", query([]), ["2030", "2040", "2050"], "average year of 2030–2050"],
    ["only some solved", query([]), ["2040", "2050"], "average year of 2040–2050"],
    ["one solved", query([]), ["2050"], "2050"],
    [
      "picked periods, one of them not solved",
      query([{ column: "period", values: ["2030", "2050"] }]),
      ["2050"],
      "2050",
    ],
    [
      "picked periods, none solved",
      query([{ column: "period", values: ["2030", "2040"] }]),
      ["2050"],
      null,
    ],
    [
      "the latest period",
      query([{ column: "period", values: [LATEST_PERIOD] }]),
      ["2030", "2040"],
      "2040",
    ],
    ["a group per period", query([], ["period"]), ["2030", "2040"], null],
    ["a record without periods", query([]), [], null],
  ])("name the periods the result solved, with %s", (_name, asked, solved, expected) => {
    expect(periodContext(asked, ENERGY, null, solved)).toBe(expected);
  });

  it("name the page's period, for an element that follows it", () => {
    expect(periodContext(query(follow("period")), ENERGY, "2040", ["2040", "2050"])).toBe("2040");
  });
});

describe("the subtitle of a comparison", () => {
  const subtitle = (run: string | null, comparison: string | null) =>
    subtitleWithPeriods(
      "Sum",
      { label: "Run A", context: run },
      { label: "Run B", context: comparison },
    );

  it.each<[string, string | null, string | null, string]>([
    ["the same periods", "2050", "2050", "Sum · 2050 · Run A vs Run B"],
    ["no periods to name", null, null, "Sum · Run A vs Run B"],
    [
      "other periods",
      "average year of 2030–2050",
      "2050",
      "Sum · Run A (average year of 2030–2050) vs Run B (2050)",
    ],
    [
      "none of the picked periods in one",
      "2030",
      null,
      "Sum · Run A (2030) vs Run B (no solved period)",
    ],
  ])("names the periods of each result, with %s", (_name, run, comparison, expected) => {
    expect(subtitle(run, comparison)).toBe(expected);
  });

  it("names those of the one result without a comparison", () => {
    expect(subtitleWithPeriods("Sum", { label: "Run A", context: "2050" }, null)).toBe(
      "Sum · 2050",
    );
  });
});
