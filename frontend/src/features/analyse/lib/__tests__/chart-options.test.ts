// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { LATEST_PERIOD } from "../custom-query";
import {
  activeOptions,
  alignedTo,
  availableOptions,
  extremeMarks,
  NO_OVERLAYS,
  overlayQueries,
  readChartOptions,
  scalarOf,
  valueFor,
  shareOf,
  totals,
} from "../chart-options";
import type { CustomQuery, QueryResult } from "../custom-query";
import { BUILT_IN_ELEMENT_SPECS } from "../built-in-element-specs";
import { BUILT_IN_QUERIES } from "../result-queries";
import { queryTableInfo } from "../record-result-source";

const tables = BUILT_IN_QUERIES.map(queryTableInfo);

const result = (
  xLabels: string[],
  series: Record<string, (number | null)[]>,
  seriesColumn: string | null = null,
): QueryResult => ({
  table: tables.find((table) => table.name === "prices")!,
  xColumn: "snapshot",
  seriesColumn,
  xLabels,
  series: Object.entries(series).map(([name, values]) => ({ name, values })),
});

const spec = (id: string) => BUILT_IN_ELEMENT_SPECS[id];

describe("the options a chart offers", () => {
  it("are decided by its chart, table and axes", () => {
    const keys = (id: string) =>
      availableOptions(spec(id).chart, spec(id).query).map((option) => option.key);

    expect(keys("system-cost-per-period")).toEqual(["total"]);
    expect(keys("price-duration-system")).toEqual(["average", "demandWeightedAverage"]);
    expect(keys("price-over-time")).toEqual(["extremes"]);
    expect(keys("lcoe-last-period")).toEqual(["total", "capturePriceMarkers"]);
    expect(keys("capture-price-last-period")).toEqual(["captureRate"]);
    expect(keys("generator-supply"), "a plain bar chart has none").toEqual([]);
  });

  it("are every one switched on by the built-in element that sets it", () => {
    for (const [id, { chart, query, options }] of Object.entries(BUILT_IN_ELEMENT_SPECS)) {
      if (!options) continue;
      expect(
        Object.keys(activeOptions(chart, query, options)),
        `${id} sets only options its chart can draw`,
      ).toEqual(Object.keys(options));
    }
  });

  it("are dropped once the chart can't draw them", () => {
    const { query } = spec("price-over-time");

    expect(activeOptions("bar", query, { extremes: true })).toEqual({});
  });

  it("are read from saved settings as known keys holding true", () => {
    expect(readChartOptions({ total: true, extremes: false, unknown: true })).toEqual({
      total: true,
    });
    expect(readChartOptions("total")).toBeUndefined();
    expect(readChartOptions({ total: "yes" })).toBeUndefined();
  });
});

describe("the second queries of the options", () => {
  const columnsOf = (name: string) => tables.find((table) => table.name === name)!.columns;

  it("ask only for tables and columns that exist, for every built-in element", () => {
    for (const [id, { chart, query, options }] of Object.entries(BUILT_IN_ELEMENT_SPECS)) {
      const active = activeOptions(chart, query, options);
      const queries = Object.values(overlayQueries(chart, query, active, tables)).filter(
        (overlay): overlay is CustomQuery => overlay !== null,
      );
      for (const overlay of queries)
        for (const column of [...overlay.groupBy, ...overlay.where.map((item) => item.column)])
          expect(columnsOf(overlay.table), `${id} asks ${overlay.table} for ${column}`).toContain(
            column,
          );
    }
  });

  it("take the average over each curve's own time, dropping the snapshot axis", () => {
    const { chart, query } = spec("price-duration-by-location");

    const { average, demandWeighted } = overlayQueries(
      chart,
      query,
      { average: true, demandWeightedAverage: true },
      tables,
    );

    expect(average?.groupBy, "one average per location").toEqual(["location"]);
    expect(average?.table).toBe("prices");
    expect(demandWeighted).toMatchObject({ table: "demand_weighted_price", groupBy: [] });
    expect(
      demandWeighted?.where.map((condition) => condition.column),
      "the demand-weighted average follows the same page filters",
    ).toEqual(["period", "location", "bus_carrier"]);
  });

  it("take the highest and lowest over places in the same resolution as the line", () => {
    const { chart, query } = spec("price-over-time");

    const { highest, lowest } = overlayQueries(
      chart,
      { ...query, resolution: "day" },
      { extremes: true },
      tables,
    );

    expect([highest?.aggregate, lowest?.aggregate]).toEqual(["max", "min"]);
    expect([highest?.resolution, lowest?.resolution]).toEqual(["day", "day"]);
  });

  it("keep the filters of the capture price chart that the prices have, and pin the sector to AC", () => {
    const { chart, query } = spec("capture-price-last-period");

    const { averagePrice } = overlayQueries(chart, query, { captureRate: true }, tables);

    expect(averagePrice?.where).toEqual([
      { column: "period", placeholder: "period" },
      { column: "location", placeholder: "locations" },
      { column: "period", values: [LATEST_PERIOD] },
      { column: "bus_carrier", values: ["AC"] },
    ]);
  });

  it("are none without options", () => {
    const { chart, query } = spec("lcoe-last-period");

    expect(overlayQueries(chart, query, {}, tables)).toEqual(NO_OVERLAYS);
  });
});

describe("what the options draw", () => {
  it("totals each label over the series, leaving out labels without a value", () => {
    const stacked = result(["2030", "2040", "2050"], {
      Gas: [1, 2, null],
      Solar: [3, null, null],
    });

    expect(totals(stacked)).toEqual([4, 2, null]);
  });

  it("marks the system-wide and single-node extremes in the order of the legend", () => {
    const line = result(["a", "b", "c"], { Price: [5, 9, 1] });
    const highest = result(["a", "b", "c"], { Price: [20, 9, 3] });
    const lowest = result(["a", "b", "c"], { Price: [4, 9, -2] });

    const marks = extremeMarks(line, { highest, lowest });

    expect(marks.map(({ rank, x, value }) => [rank, x, value])).toEqual([
      [1, "b", 9],
      [2, "c", 1],
      [3, "a", 20],
      [4, "c", -2],
    ]);
    expect(marks[2].name).toBe("Highest price at a single node");
  });

  it("names the grain of a resampled line in its markers", () => {
    const line = result(["1 Jan", "2 Jan"], { Price: [5, 9] });

    expect(extremeMarks(line, { highest: null, lowest: null }, "day")[0].name).toBe(
      "Highest daily price, system-wide",
    );
  });

  it("marks only the extremes among several series, naming the series", () => {
    const lines = result(["a", "b"], { A: [1, 8], B: [7, 2] }, "location");

    const marks = extremeMarks(lines, { highest: null, lowest: null });

    expect(marks.map(({ name, value }) => [name, value])).toEqual([
      ["Highest price: A", 8],
      ["Lowest price: A", 1],
    ]);
  });

  it("takes each bar as a share of the reference, leaving a missing or zero reference blank", () => {
    expect(shareOf([50, null, 150], 100)).toEqual([50, null, 150]);
    expect(shareOf([50], 0)).toEqual([null]);
    expect(shareOf([50], null)).toEqual([null]);
  });

  it("aligns a marker query to the bars' labels", () => {
    const bars = result(["gas", "solar", "wind"], { Cost: [1, 2, 3] });
    const markers = result(["wind", "gas"], { Price: [30, 10] });

    expect(alignedTo(bars, markers)).toEqual([10, null, 30]);
    expect(alignedTo(bars, null)).toEqual([null, null, null]);
  });

  it("reads the single value of a query without GROUP BY", () => {
    expect(scalarOf(result([""], { Price: [42] }))).toBe(42);
    expect(scalarOf(null)).toBeNull();
  });

  it("reads the value of a curve at its own X label, as the grouping column is the axis", () => {
    const perBus = result(["a", "b"], { Price: [10, 20] });

    expect(valueFor(perBus, "b")).toBe(20);
    expect(
      valueFor(perBus, "unknown"),
      "no label of that name, and more than one value",
    ).toBeNull();
    expect(valueFor(result([""], { Price: [42] }), "any curve"), "one value is shared").toBe(42);
    expect(valueFor(null, "a")).toBeNull();
  });
});
