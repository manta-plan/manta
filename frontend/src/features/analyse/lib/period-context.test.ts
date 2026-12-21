// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { follow } from "./built-in-element-specs";
import { LATEST_PERIOD, type CustomQuery } from "./custom-query";
import { periodContext } from "./period-context";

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
