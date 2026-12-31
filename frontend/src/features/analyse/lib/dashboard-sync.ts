// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { ApiError } from "../../../api/manta";
import { showToast } from "../../../utils/toasts";
import type { Dashboard } from "../data/dashboards";
import {
  deleteDashboard,
  deleteSavedElement,
  getDashboard,
  putDashboard,
  putSavedElement,
  type LoadedDashboard,
} from "./dashboards-api";
import { ConflictError, createListSync } from "./list-sync";
import type { SavedElement } from "./element-library";

// Edits to a dashboard come in bursts, as an element is resized or a tab renamed.
const DASHBOARD_SAVE_DELAY_MS = 800;

const versions = new Map<string, number>();

const conflictOf = (error: unknown) => error instanceof ApiError && error.status === 409;

/** Called with the backend's copy of a dashboard whose save conflicted, to show in place of the app's. */
let onReloaded: (loaded: LoadedDashboard) => void = () => {};

export function setReloadedHandler(handler: (loaded: LoadedDashboard) => void) {
  onReloaded = handler;
}

export const dashboardSync = createListSync<Dashboard>({
  debounceMs: DASHBOARD_SAVE_DELAY_MS,
  put: async (projectId, dashboard) => {
    try {
      versions.set(
        dashboard.id,
        await putDashboard(projectId, dashboard, versions.get(dashboard.id) ?? null),
      );
    } catch (error) {
      if (conflictOf(error)) throw new ConflictError();
      throw error;
    }
  },
  remove: async (projectId, id) => {
    versions.delete(id);
    try {
      await deleteDashboard(projectId, id);
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) throw error;
    }
  },
  onConflict: async (projectId, id) => {
    try {
      const loaded = await getDashboard(projectId, id);
      versions.set(id, loaded.version);
      dashboardSync.accept(loaded.dashboard);
      onReloaded(loaded);
      showToast({
        title: `“${loaded.dashboard.name}” was changed elsewhere`,
        description: "Showing the saved version. Your last change was not kept.",
      });
    } catch (error) {
      reportFailure("save", null, error);
    }
  },
  onFailure: (action, dashboard, error) => reportFailure(action, dashboard?.name ?? null, error),
});

export const elementSync = createListSync<SavedElement>({
  debounceMs: 0,
  put: putSavedElement,
  remove: async (projectId, id) => {
    try {
      await deleteSavedElement(projectId, id);
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) throw error;
    }
  },
  onConflict: async () => {},
  onFailure: (action, element, error) => reportFailure(action, element?.title ?? null, error),
});

function reportFailure(action: "save" | "delete", name: string | null, error: unknown) {
  const what = name === null ? "your change" : `“${name}”`;
  showToast({
    title: `Couldn't ${action} ${what}`,
    description: error instanceof Error ? error.message : undefined,
  });
}

/** The backend's versions of the dashboards just loaded, which the next saves quote. */
export function adoptLoadedDashboards(projectId: string, loaded: LoadedDashboard[]) {
  versions.clear();
  for (const { dashboard, version } of loaded) versions.set(dashboard.id, version);
  dashboardSync.adopt(
    projectId,
    loaded.map(({ dashboard }) => dashboard),
  );
}

/**
 * The backend's version of one more dashboard, made there while the project is open. The caller
 * lists the dashboard in the same step: one that is known here but not listed counts as deleted.
 */
export function adoptLoadedDashboard({ dashboard, version }: LoadedDashboard) {
  versions.set(dashboard.id, version);
  dashboardSync.accept(dashboard);
}

/** Saves at once what is still waiting, for when the page is hidden or the project changes. */
export async function flushPendingSaves() {
  await Promise.all([dashboardSync.flush(), elementSync.flush()]);
}
