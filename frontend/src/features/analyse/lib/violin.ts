// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

export interface Violin {
  name: string;
  count: number;
  median: number;
  lowerQuartile: number;
  upperQuartile: number;
  /** The density at each grid value, scaled so the widest violin of the chart reaches 1. */
  density: number[];
}

export interface ViolinChart {
  grid: number[];
  violins: Violin[];
  mean: number | null;
  /** The value the y axis stops at. */
  cap: number;
  /** How many values lie above the cap. */
  above: number;
}

export const GRID_POINTS = 64;
const CAP_QUANTILE = 0.99;

/** The height of the axis when every value is the same, so the grid still has an interval to sample. */
const CONSTANT_SPAN = 1;

/** The `fraction` quantile of sorted values, interpolating between neighbours. */
export function quantile(sorted: number[], fraction: number): number {
  if (sorted.length === 0) return NaN;
  const position = (sorted.length - 1) * fraction;
  const below = Math.floor(position);
  const above = Math.ceil(position);
  return sorted[below] + (sorted[above] - sorted[below]) * (position - below);
}

/** Silverman's rule of thumb for a Gaussian kernel, never zero so a constant series still gets a body. */
export function bandwidth(sorted: number[], span: number): number {
  const mean = sorted.reduce((sum, value) => sum + value, 0) / sorted.length;
  const deviation = Math.sqrt(
    sorted.reduce((sum, value) => sum + (value - mean) ** 2, 0) / sorted.length,
  );
  const spread = Math.min(
    deviation,
    (quantile(sorted, 0.75) - quantile(sorted, 0.25)) / 1.34 || deviation,
  );
  const rule = 0.9 * spread * sorted.length ** -0.2;
  return rule > 0 ? rule : Math.max(span / GRID_POINTS, 1e-6);
}

function densityOn(sorted: number[], grid: number[], width: number): number[] {
  return grid.map(
    (point) =>
      sorted.reduce((sum, value) => sum + Math.exp(-0.5 * ((point - value) / width) ** 2), 0) /
      (sorted.length * width * Math.sqrt(2 * Math.PI)),
  );
}

/**
 * One kernel density per name over a shared grid that stops at the 99th
 * percentile of all values, so a few price spikes do not flatten the bodies.
 */
export function violinsOf(series: { name: string; values: (number | null)[] }[]): ViolinChart {
  const sets = series
    .map((item) => ({
      name: item.name,
      sorted: item.values
        .filter((value): value is number => value !== null && Number.isFinite(value))
        .sort((a, b) => a - b),
    }))
    .filter((item) => item.sorted.length > 0);
  const all = sets.flatMap((item) => item.sorted).sort((a, b) => a - b);
  if (all.length === 0) return { grid: [], violins: [], mean: null, cap: 0, above: 0 };

  const low = all[0];
  const quantileCap = quantile(all, CAP_QUANTILE);
  const cap = quantileCap > low ? quantileCap : low + CONSTANT_SPAN;
  const span = cap - low;
  const grid = Array.from(
    { length: GRID_POINTS },
    (_, index) => low + (span * index) / (GRID_POINTS - 1),
  );
  const densities = sets.map((item) => densityOn(item.sorted, grid, bandwidth(item.sorted, span)));
  const peak = Math.max(...densities.flat(), Number.MIN_VALUE);
  return {
    grid,
    violins: sets.map((item, index) => ({
      name: item.name,
      count: item.sorted.length,
      median: quantile(item.sorted, 0.5),
      lowerQuartile: quantile(item.sorted, 0.25),
      upperQuartile: quantile(item.sorted, 0.75),
      density: densities[index].map((value) => value / peak),
    })),
    mean: all.reduce((sum, value) => sum + value, 0) / all.length,
    cap,
    above: all.filter((value) => value > cap).length,
  };
}
