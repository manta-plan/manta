// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useLocation, useParams } from "wouter";
import { projectAnalyseHref } from "../../project/lib/project-route";
import { useProjectStore } from "../../project/store/project-store";
import { showToast } from "../../../utils/toasts";
import { activeTabOf, builtInDashboardById } from "../data/dashboards";
import { itemLabel } from "./widget-library";
import type { WidgetSetItem } from "./widget-sets";

/**
 * Adds a widget to the open dashboard: before the insert target, or at the end
 * of the open tab. A built-in dashboard is copied first. The dashboard then
 * opens in edit mode, and a toast says where the widget went. Returns false
 * when no dashboard is open.
 */
export function useAddWidget() {
  const { projectId } = useParams<{ projectId: string }>();
  const [, navigate] = useLocation();
  return (item: WidgetSetItem): boolean => {
    const state = useProjectStore.getState();
    const openId = state.selectedDashboardId;
    const open = state.dashboards.find((d) => d.id === openId) ?? builtInDashboardById(openId);
    if (!openId || !open) return false;
    const isOwn = state.dashboards.some((dashboard) => dashboard.id === openId);
    const tab = activeTabOf(open, state.activeTabIds);
    const target = isOwn && state.insertTarget?.tabId === tab.id ? state.insertTarget : null;
    const ownId = state.ownDashboard(openId);
    const { addItem, setEditingLayout, setInsertTarget, setFreshItemId } =
      useProjectStore.getState();
    if (item.kind === "custom" || item.kind === "note") setFreshItemId(item.id);
    addItem(ownId, tab.id, item, target?.beforeItemId ?? null);
    setInsertTarget(null);
    setEditingLayout(true);
    if (ownId !== openId) navigate(projectAnalyseHref(projectId, ownId));
    showToast({ title: `Added “${itemLabel(item)}” to ${tab.label}` });
    return true;
  };
}
