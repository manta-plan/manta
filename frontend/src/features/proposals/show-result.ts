// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { getDashboard } from "../analyse/lib/dashboards-api";
import { useProjectStore } from "../project/store/project-store";
import { useRunsStore } from "../runs/store/runs-store";

/**
 * Lists a new dashboard in its project when that project is open. A dashboard that cannot be read
 * is left out, as the project reads all of them the next time it opens.
 */
export async function showNewDashboard(projectUuid: string, dashboardUuid: string) {
  const isOpenWithout = () => {
    const { dashboards, dashboardsProjectId } = useProjectStore.getState();
    return (
      dashboardsProjectId === projectUuid &&
      !dashboards.some((dashboard) => dashboard.id === dashboardUuid)
    );
  };
  if (!isOpenWithout()) return;
  try {
    const loaded = await getDashboard(projectUuid, dashboardUuid);
    useProjectStore.getState().addLoadedDashboard(projectUuid, loaded);
  } catch (error) {
    console.error("Failed to read the new dashboard", error);
  }
}

/** Reads the runs again when `projectUuid` is the project that is open. */
export function showNewRun(projectUuid: string) {
  const { projectId, refresh } = useRunsStore.getState();
  if (projectId === projectUuid) void refresh();
}
