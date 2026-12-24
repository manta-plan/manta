// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { NEGLIGIBLE, NEGLIGIBLE_TEXT } from "../../project/lib/negligible";

// What the chart drawer draws, whatever it charts: a time series over the
// window (lines, stacked areas, or a distribution band), a duration curve,
// or bars. Statistics and attributes both end in one of these; SpecChart
// paints it.

/** One series of values, aligned to the chart's x values. */
export interface SpecSeries {
  name: string;
  color: string;
  values: (number | null)[];
}

/** The quantiles of many series at each x: drawn as a median line in a P25–P75 and a min–max band. */
export interface Distribution {
  /** How many series it sums up. */
  count: number;
  min: number[];
  p25: number[];
  median: number[];
  p75: number[];
  max: number[];
}

export type ChartSpec =
  | {
      kind: "time";
      /** The y axis' unit, e.g. "GW". */
      unit: string;
      /** Epoch milliseconds, one per snapshot of the window. */
      times: number[];
      /** Hours each snapshot stands for, one per time. */
      weights: number[];
      series: SpecSeries[];
      stacked?: boolean;
      distribution?: Distribution;
    }
  | {
      /** Values sorted high to low against hours (or a rank). */
      kind: "duration";
      unit: string;
      xName: string;
      /** x per position: cumulative hours, or 1…n. */
      x: number[];
      series: SpecSeries[];
    }
  | {
      kind: "bar";
      unit: string;
      categories: string[];
      series: SpecSeries[];
      stacked?: boolean;
      /** One colour per bar (a single series coloured by category, e.g. carriers). */
      barColors?: string[];
    };

/** Where a chart's lines run over time. */
export type TimeSpec = Extract<ChartSpec, { kind: "time" }>;

/** The 12 colours picked series take, in pick order. */
export const PALETTE = [
  "#5699ff",
  "#f59f3a",
  "#3fbf9f",
  "#e05bb0",
  "#c8c84a",
  "#9b86ff",
  "#4fc3e8",
  "#e06c5b",
  "#7fd36b",
  "#d48cff",
  "#f2c94c",
  "#5fa8a0",
];

/** More series than this in one plot draw as a distribution (an open question; 12 for now). */
export const LINE_THRESHOLD = 12;

export const NEUTRAL = "#94a3b8";
export const ACCENT = "#5699ff";

/** Whether a unit is per unit (a share of capacity): averaged capacity-weighted, never summed. */
export function isPerUnit(unit: string | null | undefined): boolean {
  return unit === "per unit" || unit === "p.u.";
}

/**
 * Whether a unit is a price or a rate (€/MWh and the like): never summed. A bare currency, the
 * word `currency` or a currency symbol such as €, counts as a price.
 */
export function isRate(unit: string | null | undefined): boolean {
  return !!unit && /\/|currency|\p{Sc}/u.test(unit);
}

/** A sum's unit: MW and MWh read better in GW and GWh. */
export function sumUnit(unit: string | null | undefined): { unit: string; scale: number } {
  if (unit === "MW") return { unit: "GW", scale: 1e-3 };
  if (unit === "MWh") return { unit: "GWh", scale: 1e-3 };
  return { unit: unit ?? "", scale: 1 };
}

/** The quantiles at each position of many equally long series (nulls skipped). */
export function distributionOf(series: (number | null)[][]): Distribution {
  const length = series[0]?.length ?? 0;
  const out: Distribution = {
    count: series.length,
    min: [],
    p25: [],
    median: [],
    p75: [],
    max: [],
  };
  const quantile = (sorted: number[], q: number) => {
    const at = (sorted.length - 1) * q;
    const low = Math.floor(at);
    return sorted[low] + (sorted[Math.min(sorted.length - 1, low + 1)] - sorted[low]) * (at - low);
  };
  for (let index = 0; index < length; index += 1) {
    const values = series
      .map((values) => values[index])
      .filter((value): value is number => value !== null && Number.isFinite(value));
    values.sort((a, b) => a - b);
    const has = values.length > 0;
    out.min.push(has ? values[0] : 0);
    out.p25.push(has ? quantile(values, 0.25) : 0);
    out.median.push(has ? quantile(values, 0.5) : 0);
    out.p75.push(has ? quantile(values, 0.75) : 0);
    out.max.push(has ? values[values.length - 1] : 0);
  }
  return out;
}

/**
 * A duration curve: the values sorted high to low, against the hours each
 * snapshot stands for summed (snapshot_weighting_generators), so a record
 * with uneven snapshots still spans the year. The hours are rounded, so the
 * same weights summed in another order end at the same position.
 */
export function durationCurve(
  values: (number | null)[],
  weights: number[],
): { x: number[]; values: number[] } {
  const order = values
    .map((value, index) => ({ value, weight: weights[index] ?? 1 }))
    .filter(
      (entry): entry is { value: number; weight: number } =>
        entry.value !== null && Number.isFinite(entry.value),
    )
    .sort((a, b) => b.value - a.value);
  const x: number[] = [];
  let hours = 0;
  for (const entry of order) {
    hours += entry.weight;
    x.push(Math.round(hours * 1e6) / 1e6);
  }
  return { x, values: order.map((entry) => entry.value) };
}

/**
 * Several duration curves on one axis. Lines end their steps at different
 * hours when their nulls or the snapshots' weights differ, so `x` has every
 * line's positions and each line has, at each, the value it holds there: null
 * after its last hour.
 */
export function durationCurves(
  lines: (number | null)[][],
  weights: number[],
): { x: number[]; values: (number | null)[][] } {
  const curves = lines.map((values) => durationCurve(values, weights));
  const x = [...new Set(curves.flatMap((curve) => curve.x))].sort((a, b) => a - b);
  const values = curves.map((curve) => {
    let at = 0;
    return x.map((hours) => {
      while (at < curve.x.length && curve.x[at] < hours) at += 1;
      return curve.values[at] ?? null;
    });
  });
  return { x, values };
}

/**
 * The points of a duration curve for a line that steps at the start of each: a value holds over the
 * hours up to its `x`, so the first one starts at 0.
 */
export function stepPoints(
  x: number[],
  values: (number | null)[],
): [hours: number, value: number | null][] {
  const points = x.map((hours, index): [number, number | null] => [hours, values[index] ?? null]);
  return points.length === 0 ? [] : [[0, points[0][1]], ...points];
}

/** Whether any series has a number to draw. */
export function hasValues(series: SpecSeries[]): boolean {
  return series.some((item) => item.values.some((value) => Number.isFinite(value)));
}

/**
 * Whether a chart can also show as a duration curve: only lines over time.
 * Sorting the layers of a stack breaks their total, a distribution's bands
 * are no series, and bars and ranks have no hours to sort.
 */
export function hasDurationCurve(spec: ChartSpec): spec is TimeSpec {
  return spec.kind === "time" && !spec.stacked && !spec.distribution && hasValues(spec.series);
}

/** A time series chart as its duration curve, each line sorted by its own values; any other chart as it is. */
export function asDurationCurve(spec: ChartSpec): ChartSpec {
  if (!hasDurationCurve(spec)) return spec;
  const { x, values } = durationCurves(
    spec.series.map((item) => item.values),
    spec.weights,
  );
  return {
    kind: "duration",
    unit: spec.unit,
    xName: "Hours",
    x,
    series: spec.series.map((item, index) => ({ ...item, values: values[index] })),
  };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Where a time axis has no snapshots for a whole calendar month: `index` is the first time after it, `at` halfway across it. */
export interface TimeGap {
  index: number;
  at: number;
}

const monthIndex = (ms: number) => {
  const date = new Date(ms);
  return date.getUTCFullYear() * 12 + date.getUTCMonth();
};

/** The gaps of a time axis: a jump that skips a whole month, such as Winter's from February to December. */
export function timeGaps(times: number[]): TimeGap[] {
  const gaps: TimeGap[] = [];
  for (let index = 1; index < times.length; index += 1)
    if (monthIndex(times[index]) - monthIndex(times[index - 1]) > 1)
      gaps.push({ index, at: (times[index - 1] + times[index]) / 2 });
  return gaps;
}

/** [time, value] points with a null point in every gap, so a line breaks there instead of drawing data that isn't. */
export function gapPoints(
  times: number[],
  values: (number | null)[],
  gaps: TimeGap[],
): [number, number | null][] {
  const points: [number, number | null][] = [];
  let next = 0;
  times.forEach((time, index) => {
    if (gaps[next]?.index === index) points.push([gaps[next++].at, null]);
    points.push([time, values[index] ?? null]);
  });
  return points;
}

/** "1 Jan 09:00" (UTC, as snapshots are stored). */
export function timeLabel(ms: number): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return String(ms);
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${String(date.getUTCHours()).padStart(2, "0")}:${String(date.getUTCMinutes()).padStart(2, "0")}`;
}

/** "2013-01-01 09:00", for CSV. */
export function timeIso(ms: number): string {
  const date = new Date(ms);
  return Number.isNaN(date.getTime())
    ? String(ms)
    : date.toISOString().slice(0, 16).replace("T", " ");
}

/** A chart number, fewer decimals as it grows; a nonzero one below NEGLIGIBLE reads "≈0", never "0". */
export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (value === 0) return "0";
  const size = Math.abs(value);
  if (size < NEGLIGIBLE) return NEGLIGIBLE_TEXT;
  return value.toLocaleString(undefined, {
    maximumFractionDigits: size >= 100 ? 0 : size >= 10 ? 1 : size >= 1 ? 2 : 3,
  });
}

export interface CsvColumn {
  header: string;
  values: (string | number | null)[];
}

/** The first column of a chart's CSV: its times, or its hours (or ranks); null for bars, which have no CSV. */
export function csvAxis(spec: ChartSpec): CsvColumn | null {
  if (spec.kind === "bar") return null;
  return spec.kind === "time"
    ? { header: "Time", values: spec.times.map(timeIso) }
    : { header: spec.xName, values: spec.x };
}

/** A wide CSV: the axis, then one column per series. */
export function csvText(axis: CsvColumn, columns: CsvColumn[]): string {
  const quote = (text: string) => (/[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);
  const lines = [[axis, ...columns].map((column) => quote(column.header)).join(",")];
  axis.values.forEach((position, index) =>
    lines.push([position, ...columns.map((column) => column.values[index] ?? "")].join(",")),
  );
  return lines.join("\n");
}

/** Downloads csvText. */
export function downloadCsv(fileName: string, axis: CsvColumn, columns: CsvColumn[]) {
  const href = URL.createObjectURL(new Blob([csvText(axis, columns)], { type: "text/csv" }));
  const link = document.createElement("a");
  link.href = href;
  link.download = fileName.endsWith(".csv") ? fileName : `${fileName}.csv`;
  link.click();
  URL.revokeObjectURL(href);
}
