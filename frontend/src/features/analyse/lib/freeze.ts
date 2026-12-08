// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { newDashboardId, type Dashboard, type FrozenInfo } from "../data/dashboards";
import { formatRunDate, isLatestRef, resolveRun, runName } from "./run-refs";
import type { Run, RunRefs } from "./run-source";
import { copyElementItem, type ElementSetItem } from "./element-sets";

type RefField = "result" | "comparison";

const REF_FIELDS: RefField[] = ["result", "comparison"];

/** The name the freeze dialog starts with: "Energy system · 5 Dec 2026". */
export function defaultFreezeName(name: string, now: Date): string {
  return `${name} · ${formatRunDate(now.toISOString())}`;
}

function ownRefs(values: RunRefs): Array<{ field: RefField; ref: string }> {
  return REF_FIELDS.flatMap((field) => {
    const ref = values[field];
    return typeof ref === "string" ? [{ field, ref }] : [];
  });
}

function everyScope(dashboard: Dashboard): RunRefs[] {
  return [dashboard, ...dashboard.tabs, ...dashboard.tabs.flatMap((tab) => tab.items)];
}

export interface FreezeSummary {
  tabs: number;
  elements: number;
  /** The runs the dashboard, its tabs and elements show, by name, each once. */
  results: string[];
  /** The runs they compare with, each once. */
  comparisons: string[];
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

/** What freezing would keep: the layout and the runs as they are named now. */
export function freezeSummary(runs: Run[], dashboard: Dashboard): FreezeSummary {
  const named = (field: RefField) =>
    unique(
      everyScope(dashboard)
        .flatMap(ownRefs)
        .filter((entry) => entry.field === field)
        .map(({ ref }) => {
          const run = resolveRun(runs, ref);
          return run ? runName(run) : ref;
        }),
    );
  return {
    tabs: dashboard.tabs.length,
    elements: dashboard.tabs.reduce((total, tab) => total + tab.items.length, 0),
    results: named("result"),
    comparisons: named("comparison"),
  };
}

/**
 * `values` with its references locked to runs. A `latest:` reference that names no finished run
 * is dropped, so a tab or element returns to the level above and a comparison becomes none.
 */
function pinRefs<T extends RunRefs>(values: T, runs: Run[], labels: Record<string, string>): T {
  const pinned: RunRefs = { ...values };
  for (const { field, ref } of ownRefs(values)) {
    const run = resolveRun(runs, ref);
    if (run) {
      labels[run.id] = runName(run);
      pinned[field] = run.id;
    } else if (isLatestRef(ref)) {
      if (field === "comparison") pinned.comparison = null;
      else delete pinned.result;
    }
  }
  return pinned as T;
}

/**
 * A frozen copy of the dashboard, with a new id and its own element ids: every `latest:` reference
 * replaced by the run it names in `runs`, and the names of those runs kept in `frozen.runLabels`.
 */
export function freezeDashboard(
  dashboard: Dashboard,
  runs: Run[],
  { name, note, now }: { name: string; note: string; now: Date },
): Dashboard {
  const runLabels: Record<string, string> = {};
  const pinned = pinRefs(dashboard, runs, runLabels);
  return {
    ...pinned,
    result: pinned.result ?? dashboard.result,
    id: newDashboardId(),
    name: name.trim() || dashboard.name,
    tabs: dashboard.tabs.map((tab) => ({
      ...pinRefs(tab, runs, runLabels),
      items: tab.items.map((item): ElementSetItem =>
        pinRefs(copyElementItem(item), runs, runLabels),
      ),
    })),
    frozen: {
      parentId: dashboard.id,
      frozenAt: now.toISOString(),
      note: note.trim(),
      runLabels,
    },
  };
}

/** A live dashboard from a frozen one: the same layout and runs, still locked to them. */
export function duplicateAsLive(frozen: Dashboard, name: string): Dashboard {
  const { frozen: _frozen, ...live } = frozen;
  return {
    ...live,
    id: newDashboardId(),
    name,
    tabs: frozen.tabs.map((tab) => ({ ...tab, items: tab.items.map(copyElementItem) })),
  };
}

/** A run reference of a frozen dashboard as people read it: the run's name, kept from the freeze. */
export function frozenRunLabel(frozen: FrozenInfo, runs: Run[], ref: string): string {
  const run = resolveRun(runs, ref);
  return run ? runName(run) : (frozen.runLabels[ref] ?? ref);
}

function joinNames(names: string[]): string {
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

export const FROZEN_STORED_NOTE =
  "Its layout and numbers are stored and stay as they are, even when the run is re-run or deleted.";

/** When a dashboard was frozen and with which results, as the run bar's summary. */
export function frozenSummaryText(frozen: FrozenInfo): string {
  const date = formatRunDate(frozen.frozenAt);
  const names = unique(Object.values(frozen.runLabels));
  const results = names.length > 0 ? ` with the results of ${joinNames(names)}` : "";
  return `Frozen${date ? ` on ${date}` : ""}${results}.`;
}
