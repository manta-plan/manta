// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { LuPlus, LuX } from "react-icons/lu";
import { ConfirmDialog } from "../../../components/confirm-dialog";
import type { Dashboard, DashboardTab } from "../data/dashboards";
import { isLibraryDrag, useLibraryDragging } from "../lib/library-drag";
import { setsOwn, type RefField, type RefScope } from "../lib/run-refs";
import { useProjectStore } from "../../project/store/project-store";
import { TabRunGroup } from "./dashboard-runs";
import { FrozenTabRuns } from "./frozen-view";

/** The tabs, and beside them the active tab's runs; the runs drop to a line of their own rather than hide a tab. */
export function TabBar({
  dashboard,
  activeTabId,
  isEditing,
  isDragging,
  onDropOnTab,
  setRef,
}: {
  dashboard: Dashboard;
  activeTabId: string;
  isEditing: boolean;
  /** An element is being dragged, so the other tabs take it. */
  isDragging: boolean;
  onDropOnTab: (tabId: string, data: DataTransfer) => void;
  setRef: (scope: RefScope, field: RefField, value: string | null | undefined) => void;
}) {
  const setActiveTab = useProjectStore((s) => s.setActiveTab);
  const renameTab = useProjectStore((s) => s.renameTab);
  const removeTab = useProjectStore((s) => s.removeTab);
  const addTab = useProjectStore((s) => s.addTab);
  const activeTab = dashboard.tabs.find((tab) => tab.id === activeTabId);
  const isLibraryDragging = useLibraryDragging();
  const isDropTarget = isEditing && (isDragging || isLibraryDragging);
  const [overTabId, setOverTabId] = useState<string | null>(null);
  const [toRemove, setToRemove] = useState<{ id: string; label: string; elements: number } | null>(
    null,
  );
  const askToRemove = (tab: DashboardTab) =>
    tab.items.length === 0
      ? removeTab(dashboard.id, tab.id)
      : setToRemove({ id: tab.id, label: tab.label, elements: tab.items.length });
  return (
    // wrap-reverse puts the wrapped runs above the tabs, so the active tab's underline stays on
    // the border; items-start is the bottom of each line under wrap-reverse.
    <div className="border-surface-700 flex shrink-0 flex-wrap-reverse items-start border-b px-4">
      <div
        role="tablist"
        aria-label="Dashboard tabs"
        data-tour="dashboard-tabs"
        className="flex max-w-full min-w-0 items-end gap-1 overflow-x-auto"
      >
        {dashboard.tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          if (isActive && isEditing) {
            return (
              <div
                key={tab.id}
                role="tab"
                aria-selected
                className="border-accent-500 flex shrink-0 items-center gap-1 border-b-2 py-1"
              >
                <input
                  value={tab.label}
                  onChange={(event) => renameTab(dashboard.id, tab.id, event.target.value)}
                  aria-label="Tab name"
                  className="border-surface-600 bg-surface-950 text-surface-50 focus-visible:border-accent-500 h-7 w-36 rounded border px-2 text-[12px] font-medium outline-none"
                />
                {dashboard.tabs.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Remove tab ${tab.label}`}
                    title="Remove tab"
                    onClick={() => askToRemove(tab)}
                    className="text-surface-400 hover:bg-surface-700 hover:text-danger-400 flex h-6 w-6 items-center justify-center rounded outline-none"
                  >
                    <LuX size={13} />
                  </button>
                )}
              </div>
            );
          }
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveTab(dashboard.id, tab.id)}
              onDragOver={
                isDropTarget && !isActive
                  ? (event) => {
                      event.preventDefault();
                      event.dataTransfer.dropEffect = isLibraryDrag(event.dataTransfer)
                        ? "copy"
                        : "move";
                      setOverTabId(tab.id);
                    }
                  : undefined
              }
              onDragLeave={() => setOverTabId(null)}
              onDrop={
                isDropTarget && !isActive
                  ? (event) => {
                      event.preventDefault();
                      setOverTabId(null);
                      onDropOnTab(tab.id, event.dataTransfer);
                    }
                  : undefined
              }
              className={`focus-visible:bg-surface-800 flex shrink-0 items-center gap-2 border-b-2 px-3 py-2 text-[12px] font-medium outline-none ${
                isActive
                  ? "border-accent-500 text-surface-50"
                  : "text-surface-400 hover:text-surface-100 border-transparent"
              } ${isDropTarget && !isActive ? "outline-surface-500 outline-1 outline-dashed" : ""} ${overTabId === tab.id ? "bg-accent-600/25 text-surface-50" : ""}`}
            >
              {tab.label || "Untitled tab"}
              {setsOwn(tab) && (
                <span
                  role="img"
                  aria-label="Sets its own runs"
                  title="Sets its own runs"
                  className="bg-accent-500 h-1.5 w-1.5 rounded-full"
                />
              )}
              <span className="bg-surface-700 text-surface-300 rounded-full px-1.5 text-[10px] leading-4">
                {tab.items.length}
              </span>
            </button>
          );
        })}
        {isEditing && (
          <button
            type="button"
            onClick={() => addTab(dashboard.id)}
            className="text-surface-400 hover:text-surface-100 flex shrink-0 items-center gap-1 px-3 py-2 text-[12px] font-medium outline-none"
          >
            <LuPlus size={12} />
            Add tab
          </button>
        )}
      </div>
      {activeTab &&
        (dashboard.frozen ? (
          <FrozenTabRuns tab={activeTab} frozen={dashboard.frozen} />
        ) : (
          <TabRunGroup dashboard={dashboard} tab={activeTab} setRef={setRef} />
        ))}
      <ConfirmDialog
        open={Boolean(toRemove)}
        onOpenChange={(open) => !open && setToRemove(null)}
        title="Remove tab"
        description={
          toRemove
            ? `Remove ${toRemove.label || "this tab"}? Its ${toRemove.elements === 1 ? "element is" : `${toRemove.elements} elements are`} removed too. You can undo this.`
            : ""
        }
        onConfirm={() => {
          if (toRemove) removeTab(dashboard.id, toRemove.id);
          setToRemove(null);
        }}
      />
    </div>
  );
}
