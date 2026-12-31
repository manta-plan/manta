// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  dataFileName,
  filterAndSortRows,
  pageOf,
  elementDataCsv,
  elementDataTsv,
  type ElementData,
} from "../element-data";
import { formatAmount } from "../format-amount";

vi.mock("../format-amount", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../format-amount")>();
  return { ...actual, formatAmount: vi.fn(actual.formatAmount) };
});

beforeEach(() => {
  vi.mocked(formatAmount).mockClear();
});

const data: ElementData = {
  columns: ["Carrier", "Base [MW]"],
  rows: [
    ["wind", 10],
    ['gas "CCGT"', null],
    ["solar\tPV", 2.5],
  ],
};

describe("elementDataTsv", () => {
  it("separates cells by tabs and rows by line breaks, with no quoting", () => {
    expect(elementDataTsv(data)).toBe('Carrier\tBase [MW]\nwind\t10\ngas "CCGT"\t\nsolar PV\t2.5');
  });
});

describe("elementDataCsv", () => {
  it("writes numbers in full precision", () => {
    const precise: ElementData = { columns: ["Carrier", "Base [GW]"], rows: [["wind", 3.0949271]] };
    expect(elementDataCsv(precise).split("\n")[1], "the CSV is not rounded").toBe(
      '"wind","3.0949271"',
    );
  });

  it("quotes every cell and doubles quotes inside", () => {
    expect(elementDataCsv(data).split("\n")[2]).toBe('"gas ""CCGT""",""');
  });
});

describe("dataFileName", () => {
  it("joins the element and the run with underscores", () => {
    expect(dataFileName("Installed capacity by carrier", "Base · #14")).toBe(
      "Installed_capacity_by_carrier_Base_14.csv",
    );
  });

  it("falls back to data when both are empty", () => {
    expect(dataFileName("", "")).toBe("data.csv");
    expect(dataFileName("", "", "png")).toBe("data.png");
  });
});

describe("filterAndSortRows", () => {
  it("keeps rows with the text in any cell, ignoring case", () => {
    expect(filterAndSortRows(data.rows, "GAS", null)).toEqual([['gas "CCGT"', null]]);
  });

  it("finds a number by the text the table shows as well as by its stored value", () => {
    const rows = [
      ["wind", 0.321966],
      ["solar", 1.5],
    ];
    expect(filterAndSortRows(rows, "0.322", null), "the shown value finds the row").toEqual([
      ["wind", 0.321966],
    ]);
    expect(filterAndSortRows(rows, "0.321966", null), "the stored value still finds it").toEqual([
      ["wind", 0.321966],
    ]);
  });

  it("finds a number by its shown text where the stored text differs", () => {
    const rows = [
      ["wind", 1234.5678],
      ["solar", -0.0004],
      ["gas", null],
    ];
    expect(filterAndSortRows(rows, "1,234.6", null), "the grouped, rounded text").toEqual([
      ["wind", 1234.5678],
    ]);
    expect(filterAndSortRows(rows, "1234.5678", null), "the stored text").toEqual([
      ["wind", 1234.5678],
    ]);
    expect(filterAndSortRows(rows, "≈0", null), "a negligible amount as shown").toEqual([
      ["solar", -0.0004],
    ]);
    expect(filterAndSortRows(rows, "-0.0004", null), "a negligible amount as stored").toEqual([
      ["solar", -0.0004],
    ]);
    expect(filterAndSortRows(rows, "—", null), "an empty cell by its dash").toEqual([
      ["gas", null],
    ]);
  });

  it("formats no number whose stored text already matches", () => {
    const rows = [
      [0.321966, 12.5],
      [3.0949271, 1234.5678],
    ];
    expect(filterAndSortRows(rows, "2", null), "both rows hold a 2 as stored").toEqual(rows);
    expect(
      vi.mocked(formatAmount),
      "a match on the stored text needs no formatting",
    ).not.toHaveBeenCalled();
  });

  it("formats only the numbers whose stored text does not match", () => {
    const rows = [
      [0.321966, 12.5],
      [3.0949271, 1234.5678],
    ];
    expect(filterAndSortRows(rows, "1,234.6", null)).toEqual([[3.0949271, 1234.5678]]);
    expect(
      vi.mocked(formatAmount).mock.calls.map(([value]) => value),
      "every number is formatted once, as none matches as stored",
    ).toEqual([0.321966, 12.5, 3.0949271, 1234.5678]);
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
