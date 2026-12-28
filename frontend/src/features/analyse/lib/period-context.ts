// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { isPlaceholderCondition, resolvePeriod, type CustomQuery } from "./custom-query";
import { effectiveAggregate } from "./element-sql";
import type { ResultTableInfo } from "./result-source";

/**
 * The periods an element's values cover, for its subtitle: "2050", "2040 and 2050, a year on
 * average", or every period's average year. `periods` are those the result solved, in order: its
 * values leave the others out.
 */
export function periodContext(
  query: CustomQuery,
  table: Pick<ResultTableInfo, "columns" | "kind">,
  period: string | null,
  periods: string[],
): string | null {
  if (!table.columns.includes("period") || query.groupBy.includes("period") || periods.length === 0)
    return null;
  const followsFilter = query.where.some(
    (condition) => isPlaceholderCondition(condition) && condition.placeholder === "period",
  );
  const picked = query.where.flatMap((condition) =>
    !isPlaceholderCondition(condition) &&
    condition.column === "period" &&
    condition.values.length > 0
      ? [condition.values]
      : [],
  );
  const shown =
    followsFilter && period !== null
      ? [period]
      : picked.length > 0
        ? picked
            .map((values) => values.map((value) => resolvePeriod(value, periods)))
            .reduce((kept, values) => kept.filter((value) => values.includes(value)))
            .filter((value) => periods.includes(value))
        : periods;
  if (shown.length === 0) return null;
  if (shown.length === 1) return shown[0];
  const span =
    shown.length === periods.length
      ? `${periods[0]}–${periods[periods.length - 1]}`
      : shown.join(", ");
  // A sum over several periods is shown as an average year; averages are over all their hours.
  return effectiveAggregate(table.kind, query.aggregate) === "sum"
    ? `average year of ${span}`
    : span;
}

/** A result as a subtitle names it: its label, and the periodContext of an element's values in it. */
interface NamedResult {
  label: string;
  context: string | null;
}

/**
 * `subtitle` with the periods the values cover and, in a comparison, the two results: the periods
 * once when both cover the same, else beside the result they belong to.
 */
export function subtitleWithPeriods(
  subtitle: string,
  run: NamedResult,
  comparison: NamedResult | null,
): string {
  if (comparison !== null && comparison.context !== run.context) {
    const named = ({ label, context }: NamedResult) =>
      `${label} (${context ?? "no solved period"})`;
    return `${subtitle} · ${named(run)} vs ${named(comparison)}`;
  }
  const withPeriod = run.context === null ? subtitle : `${subtitle} · ${run.context}`;
  return comparison === null ? withPeriod : `${withPeriod} · ${run.label} vs ${comparison.label}`;
}
