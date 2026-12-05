// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { DEFAULT_RESULT_REF, newTabId, type Dashboard } from "../data/dashboards";
import type { InspectFilters } from "./inspect-filters";
import type { SavedWidget } from "./widget-library";
import type { WidgetSetItem } from "./widget-sets";
import { mergeWithStored } from "./stored-lists";

export const PROJECT_DASHBOARDS_STORAGE_KEY = "manta-project-dashboards-v1";
export const PROJECT_MY_WIDGETS_STORAGE_KEY = "manta-project-my-widgets-v1";
// What the project held before dashboards replaced views and reports.
const LEGACY_STORAGE_KEYS = [
  "manta-project-inspections-v1",
  "manta-project-widget-sets-v1",
  "manta-project-reports-v1",
  "manta-project-reports-v2",
];

interface LegacyInspection {
  id: string;
  name: string;
  items?: WidgetSetItem[];
  filters?: InspectFilters;
}

function readStored<T>(key: string): Record<string, T[]> {
  if (typeof localStorage === "undefined") return {};
  try {
    return JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, T[]>;
  } catch {
    return {};
  }
}

function write(key: string, stored: Record<string, unknown>) {
  localStorage.setItem(key, JSON.stringify(stored));
}

/** Turns a project's saved views into dashboards of one tab each, once. Reports have no dashboard to become. */
function migrateViews(projectId: string, dashboards: Dashboard[]): Dashboard[] {
  const legacy = readStored<LegacyInspection>("manta-project-inspections-v1");
  const views = legacy[projectId];
  if (!views) return dashboards;
  const migrated = [
    ...dashboards,
    ...views
      .filter((view) => !dashboards.some((dashboard) => dashboard.id === view.id))
      .map((view): Dashboard => ({
        id: view.id,
        name: view.name,
        result: DEFAULT_RESULT_REF,
        comparison: null,
        tabs: [{ id: newTabId(), label: "Overview", items: view.items ?? [] }],
        ...(view.filters ? { filters: view.filters } : {}),
      })),
  ];
  delete legacy[projectId];
  write("manta-project-inspections-v1", legacy);
  saveProjectDashboards(projectId, migrated);
  return migrated;
}

export function loadProjectDashboards(projectId: string): Dashboard[] {
  const dashboards = readStored<Dashboard>(PROJECT_DASHBOARDS_STORAGE_KEY)[projectId] ?? [];
  return migrateViews(projectId, dashboards);
}

export function saveProjectDashboards(projectId: string | null, dashboards: Dashboard[]) {
  if (!projectId || typeof localStorage === "undefined") return;
  const stored = readStored<Dashboard>(PROJECT_DASHBOARDS_STORAGE_KEY);
  // Another tab may have added dashboards since this one loaded.
  stored[projectId] = mergeWithStored(dashboards, stored[projectId]);
  write(PROJECT_DASHBOARDS_STORAGE_KEY, stored);
}

export function loadProjectMyWidgets(projectId: string): SavedWidget[] {
  return readStored<SavedWidget>(PROJECT_MY_WIDGETS_STORAGE_KEY)[projectId] ?? [];
}

export function saveProjectMyWidgets(projectId: string | null, widgets: SavedWidget[]) {
  if (!projectId || typeof localStorage === "undefined") return;
  const stored = readStored<SavedWidget>(PROJECT_MY_WIDGETS_STORAGE_KEY);
  stored[projectId] = mergeWithStored(widgets, stored[projectId]);
  write(PROJECT_MY_WIDGETS_STORAGE_KEY, stored);
}

export function removeProjectDashboards(projectId: string) {
  if (typeof localStorage === "undefined") return;
  for (const key of [
    PROJECT_DASHBOARDS_STORAGE_KEY,
    PROJECT_MY_WIDGETS_STORAGE_KEY,
    ...LEGACY_STORAGE_KEYS,
  ]) {
    const stored = readStored<unknown>(key);
    if (!(projectId in stored)) continue;
    delete stored[projectId];
    write(key, stored);
  }
}
