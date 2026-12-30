// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ECharts } from "echarts";
import * as chart from "../../project/components/echart";
import * as controls from "../chart/controls";
import * as height from "../chart/use-chart-height";
import { SpecChart } from "../chart/spec-chart";
import {
  asDurationCurve,
  csvAxis,
  csvText,
  distributionOf,
  durationCurve,
  durationCurves,
  formatNumber,
  hasDurationCurve,
  isPerUnit,
  isRate,
  stepPoints,
  sumUnit,
  timeIso,
  timeLabel,
  type ChartSpec,
  type TimeSpec,
} from "../chart/spec";

describe("SpecChart time controls", () => {
  afterEach(() => vi.restoreAllMocks());

  function renderChart(times: number[]) {
    vi.spyOn(height, "useChartHeight").mockReturnValue(240);
    return renderToStaticMarkup(
      createElement(SpecChart, {
        spec: { kind: "time", times, weights: times.map(() => 1), unit: "MW", series: [] },
        height: 240,
      }),
    );
  }

  it.each([{ times: [1, 2, 3, 4] }, { times: [1, 1, 1, 1, 1] }])(
    "hides zoom for $times",
    ({ times }) => {
      expect(renderChart(times)).not.toContain("<button");
    },
  );

  it("uses the current slider range for each zoom action", () => {
    const dispatchAction = vi.fn();
    const instance: Pick<ECharts, "getOption" | "dispatchAction"> = {
      getOption: () => ({ dataZoom: [{ start: 20, end: 60 }] }),
      dispatchAction,
    };
    vi.spyOn(chart, "EChart").mockImplementation(({ instanceRef }) => {
      instanceRef!.current = instance as ECharts;
      return createElement("div");
    });
    const buttons = vi.spyOn(controls, "IconButton");
    const html = renderChart(Array.from({ length: 101 }, (_, i) => i));
    for (const [label, start, end] of [
      ["Zoom in on time series", 30, 50],
      ["Zoom out on time series", 0, 80],
      ["Reset time series zoom", 0, 100],
    ] as const) {
      expect(html).toContain(`aria-label="${label}"`);
      const button = buttons.mock.calls.find(([props]) => props.label === label);
      button![0].onClick();
      expect(dispatchAction).toHaveBeenLastCalledWith({ type: "dataZoom", start, end });
    }
  });
});

describe("chart spec helpers", () => {
  it("reads MW and MWh sums in GW and GWh, other units as they are", () => {
    expect(sumUnit("MW")).toEqual({ unit: "GW", scale: 1e-3 });
    expect(sumUnit("MWh")).toEqual({ unit: "GWh", scale: 1e-3 });
    expect(sumUnit("per unit")).toEqual({ unit: "per unit", scale: 1 });
    expect(sumUnit(null)).toEqual({ unit: "", scale: 1 });
  });

  it("never sums per unit values or prices", () => {
    expect(isPerUnit("per unit")).toBe(true);
    expect(isPerUnit("MW")).toBe(false);
    expect(isRate("currency/MWh")).toBe(true);
    expect(isRate("EUR/MWh")).toBe(true);
    expect(isRate("€/MWh"), "a rewritten price per MWh is a rate").toBe(true);
    expect(isRate("€"), "a bare currency symbol is a price").toBe(true);
    expect(isRate("$"), "any currency symbol is a price").toBe(true);
    expect(isRate("currency"), "PyPSA's bare currency unit is a price").toBe(true);
    expect(isRate("MW")).toBe(false);
  });

  it("builds quantiles per position, skipping nulls", () => {
    const d = distributionOf([
      [1, 10, null],
      [2, 20, 5],
      [3, 30, 7],
      [4, 40, null],
      [5, 50, 9],
    ]);
    expect(d.count).toBe(5);
    expect(d.min).toEqual([1, 10, 5]);
    expect(d.median).toEqual([3, 30, 7]);
    expect(d.max).toEqual([5, 50, 9]);
    expect(d.p25[0]).toBe(2);
    expect(d.p75[0]).toBe(4);
  });

  it("sorts a duration curve high to low against cumulative hours", () => {
    const curve = durationCurve([1, null, 3, 2], [1, 1, 2, 1]);
    expect(curve.values).toEqual([3, 2, 1]);
    expect(curve.x).toEqual([2, 3, 4]);
  });

  it("labels times in UTC", () => {
    const ms = Date.UTC(2013, 0, 1, 9, 5);
    expect(timeLabel(ms)).toBe("1 Jan 09:05");
    expect(timeIso(ms)).toBe("2013-01-01 09:05");
  });

  it("formats numbers with fewer decimals as they grow, and a dash for none", () => {
    expect(formatNumber(null)).toBe("—");
    expect(formatNumber(Number.NaN)).toBe("—");
    expect(formatNumber(1234.56)).toBe((1235).toLocaleString());
    expect(formatNumber(0.12345)).toBe(
      (0.123).toLocaleString(undefined, { maximumFractionDigits: 3 }),
    );
  });

  it("never prints a nonzero number as 0: solver noise reads ≈0", () => {
    expect(formatNumber(0)).toBe("0");
    expect(formatNumber(-0), "negative zero is still zero").toBe("0");
    expect(formatNumber(1e-7), "a tick or tooltip of noise").toBe("≈0");
    expect(formatNumber(-1e-7)).toBe("≈0");
    expect(formatNumber(0.001), "NEGLIGIBLE itself is a quantity").toBe(
      (0.001).toLocaleString(undefined, { maximumFractionDigits: 3 }),
    );
    expect(formatNumber(0.5)).toBe((0.5).toLocaleString(undefined, { maximumFractionDigits: 3 }));
  });
});

/** A chart of `lines`, hourly unless `weights` says otherwise. */
function timeSpec(lines: (number | null)[][], weights = lines[0].map(() => 1)): TimeSpec {
  return {
    kind: "time",
    unit: "GW",
    times: weights.map((_, index) => Date.UTC(2013, 0, 1, index)),
    weights,
    series: lines.map((values, index) => ({ name: `line ${index + 1}`, color: "#000", values })),
  };
}

describe("which charts have a duration curve", () => {
  const distribution = distributionOf([[1, 2]]);
  const ranks: ChartSpec = {
    kind: "duration",
    unit: "km",
    xName: "Lines",
    x: [1, 2],
    series: [{ name: "length", color: "#000", values: [5, 3] }],
  };
  const bars: ChartSpec = { kind: "bar", unit: "MW", categories: ["a"], series: [] };

  it.each<{ name: string; spec: ChartSpec }>([
    { name: "one line", spec: timeSpec([[1, 2]]) },
    {
      name: "several lines",
      spec: timeSpec([
        [1, 2],
        [3, null],
      ]),
    },
    {
      name: "a line beside an empty one",
      spec: timeSpec([
        [null, null],
        [3, 4],
      ]),
    },
  ])("offers it for $name", ({ spec }) => {
    expect(hasDurationCurve(spec)).toBe(true);
    expect(asDurationCurve(spec).kind).toBe("duration");
  });

  it.each<{ name: string; spec: ChartSpec }>([
    {
      name: "stacked areas",
      spec: {
        ...timeSpec([
          [1, 2],
          [3, 4],
        ]),
        stacked: true,
      },
    },
    { name: "a distribution", spec: { ...timeSpec([[1, 2]]), series: [], distribution } },
    { name: "lines without a value", spec: timeSpec([[null, null]]) },
    { name: "no lines", spec: { ...timeSpec([[1]]), series: [] } },
    { name: "bars", spec: bars },
    { name: "ranks", spec: ranks },
  ])("leaves $name as it is", ({ spec }) => {
    expect(hasDurationCurve(spec)).toBe(false);
    expect(asDurationCurve(spec), "the choice has no effect here").toBe(spec);
  });
});

describe("the duration curve of a time series", () => {
  it("sorts high to low against the hours each snapshot stands for", () => {
    expect(asDurationCurve(timeSpec([[1, -4, 3]], [10, 2, 5]))).toEqual({
      kind: "duration",
      unit: "GW",
      xName: "Hours",
      x: [5, 15, 17],
      series: [{ name: "line 1", color: "#000", values: [3, 1, -4] }],
    });
  });

  it("sorts each line by its own values", () => {
    const { x, values } = durationCurves(
      [
        [1, 2, 3],
        [9, 8, 7],
      ],
      [1, 1, 1],
    );
    expect(x).toEqual([1, 2, 3]);
    expect(values).toEqual([
      [3, 2, 1],
      [9, 8, 7],
    ]);
  });

  it("ends a line with fewer values earlier, without shifting it", () => {
    const { x, values } = durationCurves(
      [
        [1, 2, 3, 4],
        [null, 6, null, 5],
      ],
      [1, 1, 1, 1],
    );
    expect(x).toEqual([1, 2, 3, 4]);
    expect(values[1], "two hours of values, then none").toEqual([6, 5, null, null]);
  });

  it("holds each line's value between its own positions when weights are uneven", () => {
    const { x, values } = durationCurves(
      [
        [1, 2],
        [8, 7],
      ],
      [10, 3],
    );
    expect(x, "every line's positions").toEqual([3, 10, 13]);
    expect(values[0], "2 lasts 3 hours, 1 the 10 after").toEqual([2, 1, 1]);
    expect(values[1], "8 lasts 10 hours, 7 the 3 after").toEqual([8, 8, 7]);
  });

  it("does not split a position over the rounding of summed weights", () => {
    const { x } = durationCurves(
      [
        [3, 2, 1],
        [1, 2, 3],
      ],
      [0.1, 0.2, 0.3],
    );
    expect(x, "0.1 + 0.2 + 0.3 ends where 0.3 + 0.2 + 0.1 does").toEqual([0.1, 0.3, 0.5, 0.6]);
  });
});

describe("the points of a duration curve", () => {
  it("draw each value over the hours it lasts, the first from 0", () => {
    expect(stepPoints([5, 15], [3, 1])).toEqual([
      [0, 3],
      [5, 3],
      [15, 1],
    ]);
    expect(stepPoints([5, 15], [3, null])[2], "a line ends after its last hour").toEqual([
      15,
      null,
    ]);
    expect(stepPoints([], [])).toEqual([]);
  });
});

describe("the CSV of the chart shown", () => {
  const csv = (spec: ChartSpec) =>
    csvText(
      csvAxis(spec)!,
      spec.series.map((item) => ({ header: item.name, values: item.values })),
    );
  const spec = timeSpec([
    [1, 2],
    [null, 5],
  ]);

  it("has the times of a time series and the hours of its duration curve", () => {
    expect(csv(spec)).toBe("Time,line 1,line 2\n2013-01-01 00:00,1,\n2013-01-01 01:00,2,5");
    expect(csv(asDurationCurve(spec))).toBe("Hours,line 1,line 2\n1,2,5\n2,1,");
  });

  it("quotes a header with a comma", () => {
    expect(csvText({ header: "Hours", values: [1] }, [{ header: "a, b", values: [2] }])).toBe(
      'Hours,"a, b"\n1,2',
    );
  });

  it("has none for bars", () => {
    expect(csvAxis({ kind: "bar", unit: "MW", categories: [], series: [] })).toBeNull();
  });
});
