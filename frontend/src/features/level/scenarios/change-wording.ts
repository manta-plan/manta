// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import {
  type DraftChangeOp,
  type DraftChangeTarget,
  type DraftListTarget,
  type PeriodScope,
} from "../../project/lib/draft-scenarios";
import { BEFORE_PERIODS, periodsAreYears } from "../level-sql";

// How a draft change reads in the Scenarios panel and the change dialog's
// preview: "multiply by 1.3", "Generator Solar at BE0 1AC", "12 Generators
// chosen in the table for 2040".

export const formatValue = (value: number) =>
  value.toLocaleString(undefined, { maximumFractionDigits: 4 });

/** "multiply by 1.3", "add −2 MW", "set to 5 MW". */
export function opWords(op: DraftChangeOp, value: number, unit?: string | null): string {
  const suffix = unit ? ` ${unit}` : "";
  if (op === "multiply") return `multiply by ${formatValue(value)}`;
  if (op === "add") return `add ${formatValue(value)}${suffix}`;
  return `set to ${formatValue(value)}${suffix}`;
}

/** "Generator Solar at BE0 1AC", "Generator" (any carrier, anywhere). */
export function filterWords(
  target: Extract<DraftChangeTarget, { kind: "filter" }>,
  carrierLabel: (carrier: string) => string,
): string {
  return [
    target.ctype,
    target.carrier && carrierLabel(target.carrier),
    target.location && `at ${target.location}`,
  ]
    .filter(Boolean)
    .join(" ");
}

const either = (items: readonly string[]) =>
  items.length > 1 ? `${items.slice(0, -1).join(", ")} or ${items.at(-1)}` : items[0];

/**
 * " built in 2040 or 2050", " built before 2030 or in 2040" or " active in 2050" of the record's
 * `periods`, " built in the period shown" for a filter that holds none; empty where the record's
 * periods can't tell entities apart (see `periodsAreYears`).
 */
export function periodWords(
  scope: PeriodScope,
  chosen: readonly string[] | undefined,
  periods: readonly string[],
): string {
  if (!periodsAreYears(periods)) return "";
  const verb = scope === "built" ? "built in" : "active in";
  if (chosen === undefined) return ` ${verb} the period shown`;
  const years = chosen.filter((period) => period !== BEFORE_PERIODS);
  if (scope === "active" || !chosen.includes(BEFORE_PERIODS)) return ` ${verb} ${either(years)}`;
  const before = `before ${Math.min(...periods.map(Number))}`;
  return ` built ${years.length > 0 ? `${before} or in ${either(years)}` : before}`;
}

export const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString()} ${count === 1 ? one : many}`;

/**
 * The tooltip of a run result in the Scenarios panel: its label and description, what its
 * "result attributes" count is, and "Click to show it" unless it is the one shown.
 */
export function runResultTitle(
  result: { label: string; description: string },
  isShown: boolean,
): string {
  return [
    result.label,
    result.description,
    "Result attributes are the values this run adds to its scenario, such as optimised capacity and dispatch.",
    !isShown && "Click to show it",
  ]
    .filter(Boolean)
    .join("\n");
}

/** "Generator" for a list of one, else "Generators" or "Buses": the ctype of a list. */
export const listNoun = ({ entities, ctype }: DraftListTarget) =>
  entities.length === 1 ? ctype : `${ctype}${ctype.endsWith("s") ? "es" : "s"}`;

/** "12 Generators": the size of a list. */
export const listCount = (target: DraftListTarget) =>
  `${target.entities.length.toLocaleString()} ${listNoun(target)}`;

/** "12 Generators chosen in the table for 2040", without "for …" when the list holds no period. */
export function listWords(target: DraftListTarget): string {
  const chosen = `${listCount(target)} chosen in the table`;
  return target.period ? `${chosen} for ${target.period}` : chosen;
}
