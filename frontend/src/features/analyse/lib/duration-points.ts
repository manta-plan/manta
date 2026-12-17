// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

/** How many of the highest, and of the lowest, values a duration curve keeps all of: its ends are steep. */
export const CURVE_ENDS = 100;
/** Between its ends a duration curve keeps every tenth value. */
export const CURVE_STEP = 10;

/** It also keeps both sides of a drop by more than this share of its range, of which there can be no more than 1,000. */
const STEEP_DROP = 1e-3;

/**
 * The points of a duration curve, sorted from the largest value to the smallest: the share of the
 * values, in %, that reach or exceed each, against it. A chart shows a year of hours at this many
 * points as it would at all of them, and many curves draw faster.
 */
export function durationPoints(values: (number | null)[]): [number, number][] {
  const sorted = Float64Array.from(values.filter((value) => value !== null))
    .sort()
    .reverse();
  const last = sorted.length - 1;
  const steep = STEEP_DROP * (sorted[0] - sorted[last]);
  const isKept = (rank: number) =>
    rank < CURVE_ENDS ||
    rank > last - CURVE_ENDS ||
    rank % CURVE_STEP === 0 ||
    sorted[rank - 1] - sorted[rank] > steep ||
    sorted[rank] - sorted[rank + 1] > steep;
  return Array.from(sorted, (_, rank) => rank)
    .filter(isKept)
    .map((rank) => [last > 0 ? (100 * rank) / last : 0, sorted[rank]]);
}
