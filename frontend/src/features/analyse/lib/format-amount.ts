// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { NEGLIGIBLE, NEGLIGIBLE_TEXT } from "../../project/lib/negligible";
import { formatValue } from "../../project/lib/use-element-chart";

// How an amount reads in legends, deltas, labels and tables: one formatter, so the same
// number prints the same everywhere.

const MINUS = "−";

// Shared, not value.toLocaleString(undefined, options): that builds a formatter on every call.
const THREE_SIGNIFICANT = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });

/** An amount to a few significant digits; a nonzero one below NEGLIGIBLE reads "≈0". */
export function formatAmount(value: number) {
  if (value === 0) return "0";
  const size = Math.abs(value);
  if (size < NEGLIGIBLE) return NEGLIGIBLE_TEXT;
  return size < 1 ? THREE_SIGNIFICANT.format(value) : formatValue(value);
}

/** An amount with its sign always shown, and a true minus: "+1.5", "−3", "0", "≈0". */
export function signedAmount(value: number): string {
  if (value === 0) return "0";
  if (Math.abs(value) < NEGLIGIBLE) return NEGLIGIBLE_TEXT;
  return `${value > 0 ? "+" : MINUS}${formatAmount(Math.abs(value))}`;
}

/** A value as a chart tooltip shows it: the amount and its unit, a missing one as a dash. */
export function tooltipAmount(value: unknown, unit: string): string {
  return value === null || value === undefined ? "—" : `${formatAmount(Number(value))} ${unit}`;
}
