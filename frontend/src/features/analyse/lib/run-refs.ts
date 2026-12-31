// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { Dashboard, DashboardTab } from "../data/dashboards";
import { plural } from "../../level/tiles/format";
import { resultLabel } from "../../project/lib/record-scenarios";
import { formatRunStartedAt } from "../../runs/utils";
import type { Run, RunRefs } from "./run-source";
import type { ElementSetItem } from "./element-sets";

// Which run an element draws and compares with. A reference is `latest:<scenario>`, which
// follows the newest finished run of the scenario, or a run's id, which stays on that run.
// An element uses its own reference, else its tab's, else the dashboard's.

export type RefField = "result" | "comparison";
export type RefLevel = "element" | "tab" | "dashboard";

/** Where a reference is set: the dashboard, one of its tabs, or one element of a tab. */
export type RefScope = { tabId?: string; itemId?: string };

const LATEST_PREFIX = "latest:";

export function latestRef(scenario: string): string {
  return `${LATEST_PREFIX}${scenario}`;
}

export function isLatestRef(ref: string): boolean {
  return ref.startsWith(LATEST_PREFIX);
}

export function refScenario(ref: string): string {
  return ref.slice(LATEST_PREFIX.length);
}

export interface ResolvedRef {
  /** Null for no comparison. */
  ref: string | null;
  level: RefLevel;
}

export function resolveRef(
  field: RefField,
  dashboard: Pick<Dashboard, "result" | "comparison">,
  tab?: RunRefs,
  item?: RunRefs,
): ResolvedRef {
  if (item && item[field] !== undefined) return { ref: item[field] ?? null, level: "element" };
  if (tab && tab[field] !== undefined) return { ref: tab[field] ?? null, level: "tab" };
  return { ref: dashboard[field], level: "dashboard" };
}

function finished(runs: Run[]): Run[] {
  return runs.filter((run) => !run.running);
}

/** The newest finished run of a scenario. */
export function latestRun(runs: Run[], scenario: string): Run | null {
  return finished(runs).findLast((run) => run.scenario === scenario) ?? null;
}

/** The finished run a reference names now, or null when there is none. */
export function resolveRun(runs: Run[], ref: string | null): Run | null {
  if (ref === null) return null;
  if (isLatestRef(ref)) return latestRun(runs, refScenario(ref));
  return finished(runs).find((run) => run.id === ref) ?? null;
}

/**
 * Whether the page's header names the run an element draws, so the element need not repeat it.
 * `pageRef` is what the element's tab gives it. A reference with no finished run names none,
 * though its elements still draw the first result (see `resolveSelection`).
 */
export function isNamedByPage(runs: Run[], pageRef: string | null, resultId: string): boolean {
  return resolveRun(runs, pageRef)?.id === resultId;
}

/** The references that name no finished run, so nothing can be drawn for them. */
export function unresolvedRefs(runs: Run[], refs: (string | null)[]): string[] {
  return refs.filter((ref): ref is string => ref !== null && resolveRun(runs, ref) === null);
}

/** For a reference locked to a run: the newest run of its scenario when that is newer. */
export function newerRun(runs: Run[], ref: string | null): Run | null {
  if (ref === null || isLatestRef(ref)) return null;
  const locked = runs.find((run) => run.id === ref);
  if (!locked) return null;
  const latest = latestRun(runs, locked.scenario);
  return latest && runs.indexOf(latest) > runs.indexOf(locked) ? latest : null;
}

/**
 * A run's name: "Base, Nov 27, 10:00 (Long-term planning, Rolling horizon dispatch, 1a2b3c4d)".
 * When no Manta run wrote its result, it is the result's label with the scenario's label in front.
 */
export function runName(run: Run): string {
  const short = mantaRunName(run);
  return short === null ? resultLabel(run) : `${run.scenarioLabel}, ${short}`;
}

/**
 * A run's name within its scenario: when it was submitted, in the viewer's time zone, then its
 * playbook, the block that wrote the result and the start of its uuid, as in "Nov 27, 10:00
 * (Long-term planning, Rolling horizon dispatch, 1a2b3c4d)". It is what the result is called
 * when no Manta run wrote it.
 */
export function runShortName(run: Run): string {
  return mantaRunName(run) ?? run.label;
}

/** A result's name: its run's (`runName`), or its own label when the runs do not list it. */
export function resultName(
  runs: Run[],
  result: { id: string; label: string; scenarioLabel: string },
): string {
  const run = runs.find((item) => item.id === result.id);
  return run ? runName(run) : resultLabel(result);
}

function mantaRunName({ submittedAt, shortId, playbookName, block }: Run): string | null {
  if (submittedAt === null || shortId === null) return null;
  const detail = [playbookName, block, shortId].filter((part) => part !== null);
  return `${formatRunStartedAt(submittedAt)} (${detail.join(", ")})`;
}

const DATE_FORMAT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

export function formatRunDate(finishedAt: string | null): string | null {
  if (!finishedAt) return null;
  const date = new Date(finishedAt);
  return Number.isNaN(date.getTime()) ? null : DATE_FORMAT.format(date);
}

function withDate(text: string, run: Run): string {
  const date = formatRunDate(run.finishedAt);
  return date ? `${text}, finished ${date}` : text;
}

function scenarioLabelOf(runs: Run[], scenario: string): string {
  return runs.find((run) => run.scenario === scenario)?.scenarioLabel ?? scenario;
}

/**
 * A reference as the summary line reads it:
 * "Latest Base run, now Base, Nov 27, 10:00 (Long-term planning, 1a2b3c4d), finished 27 Nov 2026".
 */
export function describeRef(runs: Run[], ref: string | null): string {
  if (ref === null) return "nothing";
  const run = resolveRun(runs, ref);
  if (!isLatestRef(ref)) return run ? withDate(runName(run), run) : ref;
  const label = scenarioLabelOf(runs, refScenario(ref));
  return run
    ? `Latest ${label} run, now ${withDate(runName(run), run)}`
    : `Latest ${label} run, none yet`;
}

/**
 * The results an element draws and compares, from its references. A reference that names no
 * finished run falls back to the first result, and a comparison with the result itself is none.
 */
export function resolveSelection<T extends { id: string }>(
  runs: Run[],
  results: T[],
  resultRef: string | null,
  comparisonRef: string | null,
): { selected: T; compared: T | null } {
  const byId = (run: Run | null) => results.find((item) => item.id === run?.id) ?? null;
  const selected = byId(resolveRun(runs, resultRef)) ?? results[0];
  const compared = byId(resolveRun(runs, comparisonRef));
  return { selected, compared: compared?.id === selected.id ? null : compared };
}

export function setsOwn(values: RunRefs): boolean {
  return values.result !== undefined || values.comparison !== undefined;
}

/** How many tabs and elements of the dashboard set a reference of their own. */
export function countOverrides(dashboard: Dashboard): { tabs: number; elements: number } {
  return {
    tabs: dashboard.tabs.filter(setsOwn).length,
    elements: dashboard.tabs.flatMap((tab) => tab.items).filter(setsOwn).length,
  };
}

export function summaryLine(runs: Run[], dashboard: Dashboard): string {
  const parts = [
    describeRef(runs, dashboard.result),
    `compared with ${describeRef(runs, dashboard.comparison)}`,
  ];
  const { tabs, elements } = countOverrides(dashboard);
  const own = [
    tabs > 0 ? plural(tabs, "tab") : "",
    elements > 0 ? plural(elements, "element") : "",
  ];
  const total = tabs + elements;
  if (total > 0)
    parts.push(
      `${own.filter(Boolean).join(" and ")} ${total === 1 ? "sets its own" : "set their own"}`,
    );
  return parts.join(" · ");
}

function assign<T extends RunRefs>(target: T, field: RefField, value: string | null | undefined) {
  const rest: RunRefs = { ...target };
  delete rest[field];
  return (value === undefined ? rest : { ...rest, [field]: value }) as T;
}

/** The dashboard with one reference set at a scope; `undefined` clears a tab's or element's own. */
export function withRef(
  dashboard: Dashboard,
  scope: RefScope,
  field: RefField,
  value: string | null | undefined,
): Dashboard {
  if (!scope.tabId) {
    if (value === undefined || (field === "result" && value === null)) return dashboard;
    return dashboard[field] === value ? dashboard : { ...dashboard, [field]: value };
  }
  const tabs = dashboard.tabs.map((tab): DashboardTab => {
    if (tab.id !== scope.tabId) return tab;
    if (!scope.itemId) return assign(tab, field, value);
    return {
      ...tab,
      items: tab.items.map((item) =>
        item.id === scope.itemId ? (assign(item, field, value) as ElementSetItem) : item,
      ),
    };
  });
  return { ...dashboard, tabs };
}
