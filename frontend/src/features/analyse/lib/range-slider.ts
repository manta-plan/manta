// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

/** The first and last value a two-handle range slider has picked. */
export type Range = [from: number, to: number];

export type Handle = 0 | 1;

export const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max);

/** The value a position along the track (0 at the start, 1 at the end) stands for, on the slider's step. */
export function valueAtFraction(fraction: number, min: number, max: number, step = 1): number {
  const raw = min + clamp(fraction, 0, 1) * (max - min);
  return clamp(min + Math.round((raw - min) / step) * step, min, max);
}

/** Where a value sits along the track, from 0 to 1. */
export function fractionOf(value: number, min: number, max: number): number {
  return max === min ? 0 : (clamp(value, min, max) - min) / (max - min);
}

/** The handle nearer to a value; the first one on a tie, unless the value lies past the last. */
export function nearestHandle(range: Range, value: number): Handle {
  const [from, to] = range;
  if (value > to) return 1;
  if (value < from) return 0;
  return value - from <= to - value ? 0 : 1;
}

/** The range with one handle moved to a value; a handle stops where it meets the other. */
export function moveHandle(range: Range, handle: Handle, value: number): Range {
  const [from, to] = range;
  return handle === 0 ? [Math.min(value, to), to] : [from, Math.max(value, from)];
}

/**
 * The value a key moves a handle to, or null for a key the slider does not
 * use: arrows step, Page Up and Down take a larger step, Home and End go to the ends.
 */
export function valueAfterKey(
  key: string,
  value: number,
  bounds: { min: number; max: number; step: number; pageStep: number },
): number | null {
  const { min, max, step, pageStep } = bounds;
  switch (key) {
    case "ArrowRight":
    case "ArrowUp":
      return clamp(value + step, min, max);
    case "ArrowLeft":
    case "ArrowDown":
      return clamp(value - step, min, max);
    case "PageUp":
      return clamp(value + pageStep, min, max);
    case "PageDown":
      return clamp(value - pageStep, min, max);
    case "Home":
      return min;
    case "End":
      return max;
    default:
      return null;
  }
}
