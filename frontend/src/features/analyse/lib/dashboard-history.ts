// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { Dashboard, DashboardContent } from "../data/dashboards";

// Undo and redo for the dashboard editor. A step is a snapshot of what an edit
// can change: the dashboard's name and tabs. Edits share their unchanged
// parts, so a snapshot costs little. History lives in memory, per dashboard,
// and starts afresh when the project loads.

export type DashboardSnapshot = DashboardContent;

export interface HistoryStep {
  /** What the edit did, for the undo button's tooltip. */
  label: string;
  snapshot: DashboardSnapshot;
}

export interface DashboardHistory {
  past: HistoryStep[];
  future: HistoryStep[];
  /** The last edit's merge key and time, so a burst of the same edit makes one step. */
  lastKey: string | null;
  lastAt: number;
}

export type DashboardHistories = Record<string, DashboardHistory>;

export interface EditOptions {
  /** What the edit did, for the undo button's tooltip. */
  label?: string;
  /** Edits with the same key in quick succession make one undo step. */
  mergeKey?: string;
}

const MAX_STEPS = 100;
/** Edits with the same key closer together than this are one step. */
const MERGE_WINDOW_MS = 700;

export const EMPTY_HISTORY: DashboardHistory = { past: [], future: [], lastKey: null, lastAt: 0 };

export function snapshotOf(dashboard: Dashboard): DashboardSnapshot {
  return {
    name: dashboard.name,
    tabs: dashboard.tabs,
    result: dashboard.result,
    comparison: dashboard.comparison,
  };
}

/** The histories with an edit about to be made to `dashboard` recorded: its current state becomes an undo step. */
export function recordEdit(
  histories: DashboardHistories,
  dashboard: Dashboard,
  label: string,
  mergeKey: string | null,
  now: number,
): DashboardHistories {
  const history = histories[dashboard.id] ?? EMPTY_HISTORY;
  const isMerged =
    mergeKey !== null &&
    history.lastKey === mergeKey &&
    now - history.lastAt < MERGE_WINDOW_MS &&
    history.past.length > 0;
  if (isMerged) return { ...histories, [dashboard.id]: { ...history, lastAt: now, future: [] } };
  const past = [...history.past, { label, snapshot: snapshotOf(dashboard) }].slice(-MAX_STEPS);
  return { ...histories, [dashboard.id]: { past, future: [], lastKey: mergeKey, lastAt: now } };
}

/** One step back: the snapshot to restore, and the histories with the dashboard's current state kept for redo. */
export function stepBack(
  histories: DashboardHistories,
  dashboard: Dashboard,
): { snapshot: DashboardSnapshot; histories: DashboardHistories } | null {
  const history = histories[dashboard.id];
  const step = history?.past[history.past.length - 1];
  if (!history || !step) return null;
  const next: DashboardHistory = {
    past: history.past.slice(0, -1),
    future: [...history.future, { label: step.label, snapshot: snapshotOf(dashboard) }],
    lastKey: null,
    lastAt: 0,
  };
  return { snapshot: step.snapshot, histories: { ...histories, [dashboard.id]: next } };
}

/** One step forward again, after an undo. */
export function stepForward(
  histories: DashboardHistories,
  dashboard: Dashboard,
): { snapshot: DashboardSnapshot; histories: DashboardHistories } | null {
  const history = histories[dashboard.id];
  const step = history?.future[history.future.length - 1];
  if (!history || !step) return null;
  const next: DashboardHistory = {
    past: [...history.past, { label: step.label, snapshot: snapshotOf(dashboard) }],
    future: history.future.slice(0, -1),
    lastKey: null,
    lastAt: 0,
  };
  return { snapshot: step.snapshot, histories: { ...histories, [dashboard.id]: next } };
}

export function forgetHistory(
  histories: DashboardHistories,
  dashboardId: string,
): DashboardHistories {
  const { [dashboardId]: _removed, ...rest } = histories;
  return rest;
}
