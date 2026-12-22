// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import {
  type DraftChangeOp,
  type DraftChangeTarget,
  type DraftListTarget,
  type DraftScenario,
  type PeriodScope,
} from "../../project/lib/draft-scenarios";
import { formatRatio, ratioTitle } from "../../project/lib/record-format";
import type { ScenarioChangeSummary } from "../../project/lib/record-server/types";
import { BEFORE_PERIODS, periodsAreYears } from "../level-sql";

// How a draft change reads in the Scenarios panel and the change dialog's
// preview: "multiply by 1.3", "Generator Solar at BE0 1AC", "12 Generators
// chosen in the table for 2040".

export const formatValue = (value: number) =>
  value.toLocaleString(undefined, { maximumFractionDigits: 4 });

const near = (a: number, b: number) =>
  Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

const isNumber = (text: string) => text.trim() !== "" && Number.isFinite(Number(text));

const exact = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 20 });

const shown = (text: string) => (isNumber(text) ? exact(Number(text)) : text);

const compact = new Intl.NumberFormat(undefined, {
  notation: "compact",
  maximumSignificantDigits: 3,
});

const short = (text: string) => (isNumber(text) ? compact.format(Number(text)) : text);

/**
 * How a saved scenario's change of one attribute reads in the Scenarios panel, with a longer
 * `title`. A scenario keeps values, not the operation that made them, so the operation is the one
 * the values fit: one entity reads "100 → 130", entities that end at one value "= 130", entities
 * that all moved by the same amount "+ 5", and by the same ratio "× 1.3". One value replacing
 * what varied reads "replaces a time series with 130" (see `variedWords`). Anything else reads as
 * the median ratio.
 */
export function savedChangeWords(
  change: ScenarioChangeSummary,
  unit?: string | null,
): { text: string; title: string } {
  const suffix = unit ? ` ${unit}` : "";
  const ratio = formatRatio(change.ratio);
  const noRatio = ratioTitle(change.ratio);
  if (change.seriesRows > 0)
    return {
      text: ratio,
      title: noRatio ?? "A time series: the median ratio of its new values to its old",
    };
  const { onlyBefore, onlyAfter } = change;
  if (change.beforeVaries.length > 0 && change.afters === 1 && onlyAfter !== null) {
    const replaced = variedWords(change.beforeVaries);
    const on = change.subjects === 1 ? "" : ` on ${change.subjects} of them`;
    return {
      text: `replaces ${replaced} with ${short(onlyAfter)}`,
      title: `Replaces ${replaced} with ${shown(onlyAfter)}${suffix}${on}`,
    };
  }
  if (change.subjects === 1 && onlyBefore !== null && onlyAfter !== null)
    return {
      text: `${short(onlyBefore)} → ${short(onlyAfter)}`,
      title: `Was ${shown(onlyBefore)}${suffix}, now ${shown(onlyAfter)}${suffix}`,
    };
  if (change.afters === 1 && onlyAfter !== null)
    return {
      text: `= ${short(onlyAfter)}`,
      title: `Set to ${shown(onlyAfter)}${suffix} on ${change.subjects} of them`,
    };
  const { shiftMin, shiftMax, ratioMin, ratioMax } = change;
  if (shiftMin !== null && shiftMax !== null && near(shiftMin, shiftMax) && shiftMin !== 0)
    return {
      text: `${shiftMin < 0 ? "−" : "+"} ${compact.format(Math.abs(shiftMin))}`,
      title: `${shiftMin < 0 ? "Lowered" : "Raised"} by ${exact(Math.abs(shiftMin))}${suffix} on each of them`,
    };
  if (ratioMin !== null && ratioMax !== null && near(ratioMin, ratioMax))
    return { text: ratio, title: noRatio ?? "Multiplied by the same factor on each of them" };
  return {
    text: ratio,
    title: noRatio ?? "The median ratio: the values changed by different amounts",
  };
}

/**
 * "a time series", "values per scenario", "a time series and values per scenario": what one value
 * for every label of `dims` replaced, the dimensions the parent's values varied along.
 */
export function variedWords(dims: readonly string[]): string {
  const words = dims.map((dim) => (dim === "snapshot" ? "a time series" : `values per ${dim}`));
  return joined(words, "and");
}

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

const joined = (items: readonly string[], last: "or" | "and") =>
  items.length > 1 ? `${items.slice(0, -1).join(", ")} ${last} ${items.at(-1)}` : items[0];

const either = (items: readonly string[]) => joined(items, "or");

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

/**
 * " only in the snapshots of 2040 and 2050": where a change rewrites a time series, given the
 * periods `seriesPeriods` narrows it to; empty where it rewrites the whole series.
 */
export function snapshotWords(narrowed: ReadonlySet<string> | null): string {
  return narrowed ? ` only in the snapshots of ${joined([...narrowed], "and")}` : "";
}

export const plural = (count: number, one: string, many: string) =>
  `${count.toLocaleString()} ${count === 1 ? one : many}`;

/**
 * A scenario's note where its changes would show when the session refused to tell them (its
 * diff), with `reason`, the session's own words, in the `title`.
 */
export function refusedChangesWords(reason: string): { text: string; title: string } {
  return {
    text: "changes can't be shown",
    title: `The datarecord session can't tell what this scenario changed: ${reason}. Its values are shown without its changes marked.`,
  };
}

/**
 * The Build tab's note on a shown draft: its changes are not in the values on screen, which are
 * the parent's, until the draft is saved. `title` has the full sentence.
 */
export function draftNotAppliedWords(draft: Pick<DraftScenario, "name" | "changes" | "amend">): {
  text: string;
  title: string;
} {
  const target = draft.amend ? "scenario" : "draft";
  const count = draft.changes.length;
  const changes = count === 0 ? "no changes yet" : plural(count, "change", "changes");
  return {
    text: `${draft.name} (${target}): changes not applied until saved`,
    title: `${draft.name} has ${changes}. The map, tree and drawers show the values without them, and they are applied when you save it.`,
  };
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
