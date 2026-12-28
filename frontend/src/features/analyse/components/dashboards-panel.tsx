// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { Link, useLocation, useParams } from "wouter";
import { LuCopy, LuLayoutDashboard, LuLock, LuTrash2 } from "react-icons/lu";
import {
  BUILT_IN_DASHBOARDS,
  builtInDashboardById,
  runRefLabel,
  type Dashboard,
} from "../data/dashboards";
import { formatRunDate } from "../lib/run-refs";
import { projectAnalyseHref } from "../../project/lib/project-route";
import { useProjectStore } from "../../project/store/project-store";
import { ConfirmDialog } from "../../../components/confirm-dialog";

function GroupLabel({ children }: { children: string }) {
  return (
    <div className="text-surface-400 px-3 pt-2.5 pb-1 text-[10px] font-medium tracking-wide uppercase">
      {children}
    </div>
  );
}

const actionClassName =
  "text-surface-400 hover:bg-surface-600 flex h-6 w-6 items-center justify-center rounded opacity-0 outline-none group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100";

function DashboardRow({
  dashboard,
  tourId,
  isNested = false,
  onDuplicate,
  duplicateDisabled = false,
  onDelete,
}: {
  dashboard: Dashboard;
  tourId?: string;
  /** A frozen dashboard listed under its parent. */
  isNested?: boolean;
  onDuplicate?: () => void;
  /** A copy made before the dashboards have loaded is replaced by the load. */
  duplicateDisabled?: boolean;
  onDelete?: () => void;
}) {
  const { projectId } = useParams<{ projectId: string }>();
  const isSelected = useProjectStore((s) => s.selectedDashboardId === dashboard.id);
  const selectDashboard = useProjectStore((s) => s.selectDashboard);
  const hasActions = Boolean(onDuplicate || onDelete);
  const Icon = dashboard.frozen ? LuLock : LuLayoutDashboard;
  const runLabel = dashboard.frozen
    ? formatRunDate(dashboard.frozen.frozenAt)
    : runRefLabel(dashboard.result);
  return (
    <div className="group relative">
      <Link
        data-tour={tourId}
        href={projectAnalyseHref(projectId, isSelected ? undefined : dashboard.id)}
        onClick={() => selectDashboard(isSelected ? null : dashboard.id)}
        className={`flex w-full items-center gap-2 py-2 pr-3 text-left text-[12px] outline-none ${isNested ? "pl-8" : "pl-3"} ${hasActions ? "group-focus-within:pr-16 group-hover:pr-16" : ""} ${
          isSelected ? "bg-accent-600/25" : "hover:bg-surface-700/60"
        }`}
      >
        <Icon
          size={14}
          className={`shrink-0 ${isSelected ? "text-accent-400" : "text-surface-400"}`}
        />
        <span className="text-surface-50 min-w-0 flex-1 truncate font-medium">
          {dashboard.name}
        </span>
        <span
          className={`${isSelected ? "text-surface-200" : "text-surface-400"} text-[11px] ${dashboard.frozen ? "shrink-0" : "max-w-[45%] min-w-0 truncate"}`}
          title={runLabel ?? undefined}
        >
          {runLabel}
        </span>
      </Link>
      {hasActions && (
        <div className="absolute top-1/2 right-2 flex -translate-y-1/2 items-center gap-0.5">
          {onDuplicate && (
            <button
              type="button"
              aria-label={`Duplicate ${dashboard.name}`}
              title={
                duplicateDisabled
                  ? "Available once your dashboards have loaded"
                  : "Duplicate dashboard"
              }
              disabled={duplicateDisabled}
              onClick={onDuplicate}
              className={`${actionClassName} hover:text-surface-50 disabled:hover:text-surface-400 disabled:cursor-not-allowed`}
            >
              <LuCopy size={13} />
            </button>
          )}
          {onDelete && (
            <button
              type="button"
              aria-label={`Delete ${dashboard.name}`}
              title="Delete dashboard"
              onClick={onDelete}
              className={`${actionClassName} hover:text-danger-400`}
            >
              <LuTrash2 size={13} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// The built-in dashboards every project has, then the user's own.
export function DashboardsPanel() {
  const { projectId } = useParams<{ projectId: string }>();
  const [, navigate] = useLocation();
  const selectedDashboardId = useProjectStore((s) => s.selectedDashboardId);
  const dashboards = useProjectStore((s) => s.dashboards);
  const status = useProjectStore((s) => s.dashboardsStatus);
  const isReady = status === "ready";
  const loadError = useProjectStore((s) => s.dashboardsError);
  const loadDashboards = useProjectStore((s) => s.loadProjectDashboards);
  const duplicateDashboard = useProjectStore((s) => s.duplicateDashboard);
  const duplicateFrozenAsLive = useProjectStore((s) => s.duplicateFrozenAsLive);
  const deleteDashboard = useProjectStore((s) => s.deleteDashboard);
  const createDashboard = useProjectStore((s) => s.createDashboard);
  const newDashboard = () => {
    const dashboard = createDashboard();
    navigate(projectAnalyseHref(projectId, dashboard.id));
  };
  const [toDelete, setToDelete] = useState<{ id: string; name: string } | null>(null);
  const duplicate = (dashboard: Dashboard) => {
    const copy = dashboard.frozen
      ? duplicateFrozenAsLive(dashboard.id)
      : duplicateDashboard(dashboard.id);
    if (copy) navigate(projectAnalyseHref(projectId, copy.id));
  };
  const frozenUnder = (parentId: string) =>
    dashboards.filter((item) => item.frozen?.parentId === parentId);
  const isOrphan = (dashboard: Dashboard) =>
    Boolean(dashboard.frozen) &&
    !builtInDashboardById(dashboard.frozen?.parentId ?? null) &&
    !dashboards.some((item) => item.id === dashboard.frozen?.parentId);
  const frozenRow = (dashboard: Dashboard, isNested: boolean) => (
    <DashboardRow
      key={dashboard.id}
      dashboard={dashboard}
      isNested={isNested}
      onDuplicate={() => duplicate(dashboard)}
      duplicateDisabled={!isReady}
      onDelete={() => setToDelete({ id: dashboard.id, name: dashboard.name })}
    />
  );

  const confirmDelete = () => {
    if (!toDelete) return;
    if (selectedDashboardId === toDelete.id) navigate(projectAnalyseHref(projectId));
    deleteDashboard(toDelete.id);
    setToDelete(null);
  };

  return (
    <div className="h-full overflow-y-auto pb-1">
      <GroupLabel>Built-in</GroupLabel>
      {BUILT_IN_DASHBOARDS.map((dashboard, index) => (
        <div key={dashboard.id}>
          <DashboardRow
            dashboard={dashboard}
            tourId={index === 0 ? "dashboard-item" : undefined}
            onDuplicate={() => duplicate(dashboard)}
            duplicateDisabled={!isReady}
          />
          {frozenUnder(dashboard.id).map((frozen) => frozenRow(frozen, true))}
        </div>
      ))}
      <GroupLabel>Yours</GroupLabel>
      {dashboards
        .filter((dashboard) => !dashboard.frozen || isOrphan(dashboard))
        .map((dashboard) =>
          dashboard.frozen ? (
            frozenRow(dashboard, false)
          ) : (
            <div key={dashboard.id}>
              <DashboardRow
                dashboard={dashboard}
                onDuplicate={() => duplicate(dashboard)}
                duplicateDisabled={!isReady}
                onDelete={() => setToDelete({ id: dashboard.id, name: dashboard.name })}
              />
              {frozenUnder(dashboard.id).map((frozen) => frozenRow(frozen, true))}
            </div>
          ),
        )}
      {status === "loading" && (
        <div className="text-surface-400 px-3 py-2 text-[12px]">Loading your dashboards…</div>
      )}
      {status === "error" && (
        <div className="text-surface-400 px-3 py-2 text-[12px] leading-5">
          Couldn’t load your dashboards{loadError ? `: ${loadError}` : ""}.{" "}
          <button
            type="button"
            onClick={() => void loadDashboards(projectId)}
            className="text-accent-300 hover:text-accent-200 outline-none focus-visible:underline"
          >
            Try again
          </button>
        </div>
      )}
      {status === "ready" && dashboards.length === 0 && (
        <div className="text-surface-400 px-3 py-2 text-[12px] leading-5">
          None yet.{" "}
          <button
            type="button"
            onClick={newDashboard}
            className="text-accent-300 hover:text-accent-200 outline-none focus-visible:underline"
          >
            Create a dashboard
          </button>
          , or change a built-in dashboard to keep your own copy.
        </div>
      )}
      <ConfirmDialog
        open={Boolean(toDelete)}
        onOpenChange={(open) => !open && setToDelete(null)}
        title="Delete dashboard"
        description={
          toDelete
            ? `Delete ${toDelete.name}? Its tabs and elements are removed.${frozenUnder(toDelete.id).length > 0 ? " Its frozen copies are kept." : ""}`
            : ""
        }
        onConfirm={confirmDelete}
        confirmLabel="Delete"
      />
    </div>
  );
}
