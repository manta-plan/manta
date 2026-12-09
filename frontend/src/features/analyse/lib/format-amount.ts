// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { formatValue } from "../../project/lib/use-element-chart";

// How an amount reads in legends, deltas, labels and tables: one formatter, so the same
// number prints the same everywhere.

const MINUS = "−";

/** Below this size an amount reads as nothing: solver noise, not a quantity. */
export const NEGLIGIBLE = 0.001;

export const NEGLIGIBLE_TEXT = "≈0";

/** An amount to a few significant digits; a nonzero one below NEGLIGIBLE reads "≈0". */
export function formatAmount(value: number) {
  if (value === 0) return "0";
  const size = Math.abs(value);
  if (size < NEGLIGIBLE) return NEGLIGIBLE_TEXT;
  return size < 1
    ? value.toLocaleString(undefined, { maximumSignificantDigits: 3 })
    : formatValue(value);
}

/** An amount with its sign always shown, and a true minus: "+1.5", "−3", "0", "≈0". */
export function signedAmount(value: number): string {
  if (value === 0) return "0";
  if (Math.abs(value) < NEGLIGIBLE) return NEGLIGIBLE_TEXT;
  return `${value > 0 ? "+" : MINUS}${formatAmount(Math.abs(value))}`;
}
