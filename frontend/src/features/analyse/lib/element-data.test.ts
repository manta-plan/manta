// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  dataFileName,
  filterAndSortRows,
  pageOf,
  widgetDataCsv,
  widgetDataTsv,
  type WidgetData,
} from "./widget-data";

const data: WidgetData = {
  columns: ["Carrier", "Base [MW]"],
  rows: [
    ["wind", 10],
    ['gas "CCGT"', null],
    ["solar\tPV", 2.5],
  ],
};

describe("widgetDataTsv", () => {
  it("separates cells by tabs and rows by line breaks, with no quoting", () => {
    expect(widgetDataTsv(data)).toBe('Carrier\tBase [MW]\nwind\t10\ngas "CCGT"\t\nsolar PV\t2.5');
  });
});

describe("widgetDataCsv", () => {
  it("quotes every cell and doubles quotes inside", () => {
    expect(widgetDataCsv(data).split("\n")[2]).toBe('"gas ""CCGT""",""');
  });
});

describe("dataFileName", () => {
  it("joins the widget and the run with underscores", () => {
    expect(dataFileName("Installed capacity by carrier", "Base · #14")).toBe(
      "Installed_capacity_by_carrier_Base_14.csv",
    );
  });

  it("falls back to data when both are empty", () => {
    expect(dataFileName("", "")).toBe("data.csv");
  });
});

describe("filterAndSortRows", () => {
  it("keeps rows with the text in any cell, ignoring case", () => {
    expect(filterAndSortRows(data.rows, "GAS", null)).toEqual([['gas "CCGT"', null]]);
  });

  it("sorts numbers numerically with empty cells last, and reverses for descending", () => {
    const asc = filterAndSortRows(data.rows, "", { column: 1, direction: "asc" });
    expect(asc.map((row) => row[1])).toEqual([2.5, 10, null]);
    const desc = filterAndSortRows(data.rows, "", { column: 1, direction: "desc" });
    expect(desc.map((row) => row[1])).toEqual([null, 10, 2.5]);
  });
});

describe("pageOf", () => {
  const rows = Array.from({ length: 5 }, (_, index) => [index]);

  it("slices a page and counts the pages", () => {
    expect(pageOf(rows, 1, 2)).toEqual({ rows: [[2], [3]], page: 1, pages: 3 });
  });

  it("clamps a page past the end, and has one page when empty", () => {
    expect(pageOf(rows, 9, 2).page).toBe(2);
    expect(pageOf([], 3, 2)).toEqual({ rows: [], page: 0, pages: 1 });
  });
});
