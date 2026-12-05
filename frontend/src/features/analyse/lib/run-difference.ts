// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { formatValue } from "../../project/lib/use-widget-chart";
import type { QueryResult } from "./custom-query";

// How a run compares with another one: the signed difference of two query
// results, its sign split for the widgets that colour by it, and the
// sentence the time series gives about it.

const MINUS = "−";

/** The colours of "higher in the run" and "lower in the run". */
export const HIGHER_COLOR = "#5699ff";
export const LOWER_COLOR = "#f2a541";

export function formatAmount(value: number) {
  return value !== 0 && Math.abs(value) < 1
    ? value.toLocaleString(undefined, { maximumSignificantDigits: 3 })
    : formatValue(value);
}

/** An amount with its sign always shown, and a true minus: "+1.5", "−3", "0". */
export function signedAmount(value: number): string {
  if (value === 0) return "0";
  return `${value > 0 ? "+" : MINUS}${formatAmount(Math.abs(value))}`;
}

/** The first value minus the second, rounded; null when either is missing. */
export function deltaOf(value: number | null, other: number | null): number | null {
  return value === null || other === null ? null : Math.round((value - other) * 1000) / 1000;
}

/** The selected result's labels, then the compared result's extra ones. */
export function unionLabels(primary: QueryResult, other: QueryResult): string[] {
  return [...primary.xLabels, ...other.xLabels.filter((label) => !primary.xLabels.includes(label))];
}

/** The series names of both results, the selected one's first. */
export function unionSeriesNames(primary: QueryResult, other: QueryResult): string[] {
  return [
    ...primary.series.map((item) => item.name),
    ...other.series
      .map((item) => item.name)
      .filter((name) => !primary.series.some((item) => item.name === name)),
  ];
}

/** A series' value at a label, or null when the result has no such series or label. */
export function valueAt(result: QueryResult, name: string, label: string): number | null {
  const position = result.xLabels.indexOf(label);
  return position < 0
    ? null
    : (result.series.find((item) => item.name === name)?.values[position] ?? null);
}

/** The selected result minus the compared one, label by label and series by series (a missing value counts as nothing there). */
export function differenceOf(primary: QueryResult, other: QueryResult): QueryResult {
  const labels = unionLabels(primary, other);
  return {
    ...primary,
    xLabels: labels,
    series: unionSeriesNames(primary, other).map((name) => ({
      name,
      values: labels.map((label) => {
        const [mine, theirs] = [valueAt(primary, name, label), valueAt(other, name, label)];
        return mine === null && theirs === null ? null : deltaOf(mine ?? 0, theirs ?? 0);
      }),
    })),
  };
}

/** A result's values moved onto the given labels, a gap where it has none. */
export function onLabels(result: QueryResult, labels: string[]): QueryResult {
  const index = new Map(result.xLabels.map((label, position) => [label, position]));
  return {
    ...result,
    xLabels: labels,
    series: result.series.map((item) => ({
      ...item,
      values: labels.map((label) => item.values[index.get(label) ?? -1] ?? null),
    })),
  };
}

/** Both results on the selected one's labels followed by the compared one's extra ones, so one axis serves both. */
export function alignedPair(
  primary: QueryResult,
  other: QueryResult,
): { primary: QueryResult; other: QueryResult } {
  const labels = unionLabels(primary, other);
  return { primary: onLabels(primary, labels), other: onLabels(other, labels) };
}

/** Per label, the selected result's total over its series minus the compared one's; null where neither has a value. */
export function totalsDifference(primary: QueryResult, other: QueryResult): (number | null)[] {
  const total = (result: QueryResult, label: string) => {
    const values = result.series
      .map((item) => valueAt(result, item.name, label))
      .filter((value): value is number => value !== null);
    return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0);
  };
  return unionLabels(primary, other).map((label) => {
    const [mine, theirs] = [total(primary, label), total(other, label)];
    return mine === null && theirs === null ? null : deltaOf(mine ?? 0, theirs ?? 0);
  });
}

/** The result's labels with the largest change, up or down, first. */
export function byMagnitude(result: QueryResult): QueryResult {
  const size = (position: number) =>
    Math.abs(result.series.reduce((sum, item) => sum + (item.values[position] ?? 0), 0));
  const order = result.xLabels
    .map((_, position) => position)
    .sort((a, b) => size(b) - size(a) || a - b);
  return {
    ...result,
    xLabels: order.map((position) => result.xLabels[position]),
    series: result.series.map((item) => ({
      ...item,
      values: order.map((position) => item.values[position] ?? null),
    })),
  };
}

/** Whether every value of the difference is zero or missing: the two runs agree. */
export function hasNoDifference(result: QueryResult): boolean {
  return result.series.every((item) => item.values.every((value) => !value));
}

/** One series' total over all labels (missing values count as nothing), or null when it has none. */
export function seriesTotal(result: QueryResult, name: string): number | null {
  const values = result.series.find((item) => item.name === name)?.values ?? [];
  const present = values.filter((value): value is number => value !== null);
  return present.length === 0 ? null : present.reduce((sum, value) => sum + value, 0);
}

/** The values above zero and the values below it, as two lines of the same length (zero where the other holds). */
export function splitBySign(values: (number | null)[]): {
  positive: (number | null)[];
  negative: (number | null)[];
} {
  return {
    positive: values.map((value) => (value === null ? null : Math.max(value, 0))),
    negative: values.map((value) => (value === null ? null : Math.min(value, 0))),
  };
}

/** Hours between a time axis's first two labels; an hour when they don't parse. */
export function stepHours(labels: string[]): number {
  if (labels.length < 2) return 1;
  const [first, second] = labels.slice(0, 2).map((label) => Date.parse(label.replace(" ", "T")));
  const hours = (second - first) / 3_600_000;
  return Number.isFinite(hours) && hours > 0 ? hours : 1;
}

/** The energy, in TWh, that a power in GW sampled every `hours` adds up to above zero and below it. */
export function energyBySign(
  gigawatts: (number | null)[],
  hours: number,
): { higher: number; lower: number } {
  const { positive, negative } = splitBySign(gigawatts);
  const toTwh = (values: (number | null)[]) =>
    (values.reduce<number>((sum, value) => sum + (value ?? 0), 0) * hours) / 1000;
  return { higher: toTwh(positive), lower: toTwh(negative) };
}

/** What the time series says about the whole span: how much energy is more in one run and how much is less. */
export function overTheWeekSentence(
  energy: { higher: number; lower: number },
  runLabel: string,
): string {
  return `Over the week: ${signedAmount(energy.higher)} TWh where ${runLabel} is higher, ${signedAmount(energy.lower)} TWh where it is lower`;
}
