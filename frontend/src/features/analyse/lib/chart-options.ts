// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { LineSeriesOption } from "echarts";
import { escapeHtml } from "./escape-html";
import type { CustomQuery, QueryCondition, QueryResult } from "./custom-query";
import type { CustomChart } from "./element-sets";
import type { ResultTableInfo } from "./result-source";

type MarkLineOption = NonNullable<LineSeriesOption["markLine"]>;

// What a chart can add to the query's own series: a total line, averages,
// extremes, reference markers. They are options of the element, drawn on top
// of its main query; the ones that need numbers the main query does not have
// ask a second query of their own (overlayQueries) over the same filters.

export interface ChartOptions {
  /** Stacked bars: a line through the total of each bar, with its value. */
  total?: boolean;
  /** Duration curves: a dashed line at each curve's average over time. */
  average?: boolean;
  /** Duration curves of bus prices: a dashed line at the price the loads pay, weighted by their demand. */
  demandWeightedAverage?: boolean;
  /** A line over snapshots: numbered markers for its highest and lowest values, and for those at any one series. */
  extremes?: boolean;
  /** Bars by carrier: a marker on each carrier's capture price. */
  capturePriceMarkers?: boolean;
  /** Bars of the capture price: a line at the average price, and each bar's share of it. */
  captureRate?: boolean;
}

export const CHART_OPTION_KEYS = [
  "total",
  "average",
  "demandWeightedAverage",
  "extremes",
  "capturePriceMarkers",
  "captureRate",
] as const satisfies readonly (keyof ChartOptions)[];

/** The options a reader of saved or shared settings can trust: known keys holding true, nothing else. */
export function readChartOptions(value: unknown): ChartOptions | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const options: ChartOptions = {};
  for (const key of CHART_OPTION_KEYS)
    if ((value as Record<string, unknown>)[key] === true) options[key] = true;
  return Object.keys(options).length > 0 ? options : undefined;
}

/** The options one chart of one query can draw; the editor offers these. */
export function availableOptions(
  chart: CustomChart,
  query: CustomQuery,
): { key: keyof ChartOptions; label: string }[] {
  const [x] = query.groupBy;
  const isBars = chart === "bar" || chart === "stacked-bar";
  const options: { key: keyof ChartOptions; label: string }[] = [];
  if (chart === "stacked-bar" && x) options.push({ key: "total", label: "Line for the total" });
  if (chart === "duration") {
    options.push({ key: "average", label: "Average line" });
    if (query.table === "prices")
      options.push({ key: "demandWeightedAverage", label: "Demand-weighted average line" });
  }
  if (chart === "line" && x === "snapshot")
    options.push({ key: "extremes", label: "Mark the highest and lowest" });
  if (isBars && x === "carrier" && query.table === "lcoe")
    options.push({ key: "capturePriceMarkers", label: "Capture price markers" });
  if (chart === "bar" && x === "carrier" && query.table === "capture_price")
    options.push({ key: "captureRate", label: "Average price and capture rate" });
  return options;
}

/** The options that apply to this chart and query, and are switched on. */
export function activeOptions(
  chart: CustomChart,
  query: CustomQuery,
  options: ChartOptions | undefined,
): ChartOptions {
  const active: ChartOptions = {};
  for (const { key } of availableOptions(chart, query)) if (options?.[key]) active[key] = true;
  return active;
}

// ---------------------------------------------------------------- Overlay queries

export interface OverlayQueries {
  average: CustomQuery | null;
  demandWeighted: CustomQuery | null;
  highest: CustomQuery | null;
  lowest: CustomQuery | null;
  capturePrice: CustomQuery | null;
  averagePrice: CustomQuery | null;
}

export const NO_OVERLAYS: OverlayQueries = {
  average: null,
  demandWeighted: null,
  highest: null,
  lowest: null,
  capturePrice: null,
  averagePrice: null,
};

const tableColumns = (tables: ResultTableInfo[], name: string) =>
  tables.find((table) => table.name === name)?.columns ?? [];

/** The conditions of a query that another table can apply: the ones on columns it has. */
function conditionsOn(query: CustomQuery, columns: string[]): QueryCondition[] {
  return query.where.filter((condition) => columns.includes(condition.column));
}

/** The second queries the active options ask for, each over the filters of the main one. */
export function overlayQueries(
  chart: CustomChart,
  query: CustomQuery,
  options: ChartOptions,
  tables: ResultTableInfo[],
): OverlayQueries {
  const plain = { orderBy: null, limit: null } as const;
  const overlays: OverlayQueries = { ...NO_OVERLAYS };
  if (options.average)
    overlays.average = {
      ...query,
      groupBy: query.groupBy.slice(1),
      ...plain,
      resolution: undefined,
    };
  if (options.demandWeightedAverage && query.table === "prices") {
    const columns = tableColumns(tables, "demand_weighted_price");
    overlays.demandWeighted = {
      table: "demand_weighted_price",
      aggregate: "avg",
      groupBy: [],
      where: conditionsOn(query, columns),
      ...plain,
    };
  }
  if (options.extremes && chart === "line" && query.groupBy.length === 1) {
    overlays.highest = { ...query, aggregate: "max", ...plain };
    overlays.lowest = { ...query, aggregate: "min", ...plain };
  }
  if (options.capturePriceMarkers && query.groupBy[0] === "carrier") {
    const columns = tableColumns(tables, "capture_price");
    overlays.capturePrice = {
      table: "capture_price",
      aggregate: "avg",
      groupBy: ["carrier"],
      where: conditionsOn(query, columns),
      ...plain,
    };
  }
  if (options.captureRate) {
    overlays.averagePrice = {
      table: "prices",
      aggregate: "avg",
      groupBy: [],
      where: [...conditionsOn(query, ["period", "bus"]), { column: "bus_carrier", values: ["AC"] }],
      ...plain,
    };
  }
  return overlays;
}

// ---------------------------------------------------------------- What the options draw

/** The total of each X label over the series; null where no series has a value. */
export function totals(result: QueryResult): (number | null)[] {
  return result.xLabels.map((_, index) => {
    const values = result.series
      .map((item) => item.values[index])
      .filter((value): value is number => value !== null && value !== undefined);
    return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0);
  });
}

/** The single value of a query without GROUP BY: its first series' first value. */
export function scalarOf(result: QueryResult | null): number | null {
  const value = result?.series[0]?.values[0];
  return value === undefined ? null : value;
}

/**
 * The value of a query grouped by one column for the curve called `name`: the one at the X
 * label of that name, as the grouping column becomes the X axis. A query without a grouping
 * has the one value, which every curve shares.
 */
export function valueFor(result: QueryResult | null, name: string): number | null {
  if (!result) return null;
  const index = result.xLabels.indexOf(name);
  if (index === -1) return result.xLabels.length === 1 ? scalarOf(result) : null;
  const value = result.series[0]?.values[index];
  return value === undefined ? null : value;
}

export interface ExtremeMark {
  /** The number drawn in the marker, from 1. */
  rank: number;
  name: string;
  /** The X label the marker sits at. */
  x: string;
  value: number;
}

function peak(
  result: QueryResult,
  pick: "highest" | "lowest",
): { x: string; value: number; series: string } | null {
  let best: { x: string; value: number; series: string } | null = null;
  for (const item of result.series)
    for (let index = 0; index < item.values.length; index++) {
      const value = item.values[index];
      if (value === null) continue;
      if (best === null || (pick === "highest" ? value > best.value : value < best.value))
        best = { x: result.xLabels[index], value, series: item.name };
    }
  return best;
}

/**
 * The markers of a line's highest and lowest values. A line of several series
 * is marked at its own extremes. A single line is the system-wide one, and the
 * highest and lowest of any one series (`highest` and `lowest`, the same query
 * taken as a maximum and a minimum over places) are marked beside it.
 */
export function extremeMarks(
  result: QueryResult,
  at: { highest: QueryResult | null; lowest: QueryResult | null },
  resolution: "snapshot" | "day" | "week" = "snapshot",
): ExtremeMark[] {
  const noun = result.table.valueLabel.toLowerCase();
  const grain = resolution === "snapshot" ? "" : ` ${resolution === "day" ? "daily" : "weekly"}`;
  const marks: Omit<ExtremeMark, "rank">[] = [];
  const add = (name: string, found: ReturnType<typeof peak>) => {
    if (found) marks.push({ name, x: found.x, value: found.value });
  };
  if (result.seriesColumn) {
    const high = peak(result, "highest");
    const low = peak(result, "lowest");
    add(`Highest${grain} ${noun}: ${high?.series}`, high);
    add(`Lowest${grain} ${noun}: ${low?.series}`, low);
  } else {
    add(`Highest${grain} ${noun}, system-wide`, peak(result, "highest"));
    add(`Lowest${grain} ${noun}, system-wide`, peak(result, "lowest"));
    if (at.highest) add(`Highest${grain} ${noun} at a single node`, peak(at.highest, "highest"));
    if (at.lowest) add(`Lowest${grain} ${noun} at a single node`, peak(at.lowest, "lowest"));
  }
  return marks.map((mark, index) => ({ rank: index + 1, ...mark }));
}

/** Each bar's value as a share of the reference, in percent; null where either is missing or the reference is zero. */
export function shareOf(values: (number | null)[], reference: number | null): (number | null)[] {
  return values.map((value) =>
    value === null || reference === null || reference === 0 ? null : (100 * value) / reference,
  );
}

/** The overlay's value for each X label of the result, null where it has none. */
export function alignedTo(result: QueryResult, overlay: QueryResult | null): (number | null)[] {
  const item = overlay?.series[0];
  return result.xLabels.map((label) => {
    const index = overlay?.xLabels.indexOf(label) ?? -1;
    return index < 0 ? null : (item?.values[index] ?? null);
  });
}

// ---------------------------------------------------------------- ECharts pieces

export interface MarkColors {
  text: string;
  strongText: string;
  tooltipBackground: string;
}

/** A dashed horizontal line at each value, named by its label, on a series' own scale. */
export function markLineAt(
  entries: { value: number; label: string; color: string; labelColor?: string; dotted?: boolean }[],
): MarkLineOption {
  return {
    silent: true,
    symbol: "none",
    data: entries.map((entry) => ({
      yAxis: entry.value,
      name: entry.label,
      lineStyle: { type: entry.dotted ? "dotted" : "dashed", width: 1.2, color: entry.color },
      label: {
        show: true,
        position: "insideEndTop",
        formatter: entry.label,
        color: entry.labelColor ?? entry.color,
        fontSize: 10,
      },
    })),
  };
}

/** The numbered pins and dashed lines for a line's extremes, to be set on one of its series. */
export function extremeMarking(
  marks: ExtremeMark[],
  unit: string,
  format: (value: number) => string,
  colors: MarkColors,
) {
  return {
    markPoint: {
      symbol: "pin",
      symbolSize: 30,
      itemStyle: { color: colors.strongText },
      label: { color: colors.tooltipBackground, fontSize: 10, fontWeight: "bold" },
      data: marks.map((mark) => ({
        name: mark.name,
        coord: [mark.x, mark.value],
        value: mark.rank,
        tooltip: {
          formatter: `${mark.rank} · ${escapeHtml(mark.name)}<br/>${escapeHtml(mark.x)}: ${format(mark.value)} ${unit}`,
        },
      })),
    },
    markLine: markLineAt(
      marks.map((mark) => ({
        value: mark.value,
        label: `${mark.rank}  ${format(mark.value)}`,
        color: colors.text,
      })),
    ),
  };
}

/** A line through the total of each X label, labelled with it. */
export function totalSeries(
  result: QueryResult,
  format: (value: number) => string,
  colors: MarkColors,
) {
  return {
    type: "line",
    name: "Total",
    data: totals(result),
    symbol: "circle",
    symbolSize: 6,
    z: 10,
    lineStyle: { width: 2, color: colors.strongText },
    itemStyle: { color: colors.strongText },
    label: {
      show: true,
      position: "top",
      color: colors.strongText,
      fontSize: 10,
      formatter: (item: { value?: unknown }) =>
        typeof item.value === "number" ? format(item.value) : "",
    },
  } as const;
}

/** A short horizontal tick on each category's value: a reference marker over bars. */
export function markerSeries(name: string, values: (number | null)[], color: string) {
  return {
    type: "scatter",
    name,
    data: values,
    symbol: "rect",
    symbolSize: [28, 3],
    z: 10,
    itemStyle: { color },
  } as const;
}
