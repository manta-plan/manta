// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useProjectStore } from "../../project/store/project-store";
import { activeTabOf, builtInDashboardById } from "../data/dashboards";
import { itemLabel } from "./element-library";

/** What the Elements panel adds to, for its header: the open tab, or a prompt to open a dashboard. */
export function useElementsTarget(): {
  tabLabel: string | null;
  insertBefore: string | null;
  isFrozen: boolean;
} {
  const openId = useProjectStore((s) => s.selectedDashboardId);
  const activeTabIds = useProjectStore((s) => s.activeTabIds);
  const insertTarget = useProjectStore((s) => s.insertTarget);
  const dashboard = useProjectStore(
    (s) => s.dashboards.find((item) => item.id === openId) ?? builtInDashboardById(openId),
  );
  if (!dashboard) return { tabLabel: null, insertBefore: null, isFrozen: false };
  const tab = activeTabOf(dashboard, activeTabIds);
  const target = insertTarget?.tabId === tab.id ? insertTarget.beforeItemId : null;
  const before = target ? tab.items.find((item) => item.id === target) : null;
  return {
    tabLabel: dashboard.frozen ? null : tab.label,
    insertBefore: before ? itemLabel(before) : null,
    isFrozen: Boolean(dashboard.frozen),
  };
}
