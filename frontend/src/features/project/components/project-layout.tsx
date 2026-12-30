// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect, type ReactNode } from "react";
import { useLocation, useParams } from "wouter";
import { getActiveProjectTab } from "../lib/project-route";
import { useLevelStore } from "../../level/level-store";
import { ScenarioChangeDrawer } from "../../level/scenarios/scenario-change-drawer";
import { ScenarioDialogs } from "../../level/scenarios/scenario-dialogs";
import { useProjectStore } from "../store/project-store";
import { Footer } from "./footer";
import { Header } from "./header";
import { RightDrawer } from "./right-drawer";
import { Sidebar } from "./sidebar";
import { AnalyseSidebar } from "../../analyse/components/analyse-sidebar";
import {
  dashboardSync,
  flushPendingSaves,
  setReloadedHandler,
  elementSync,
} from "../../analyse/lib/dashboard-sync";

// The frame of a project: header, sidebar, the active tab in the middle, the
// scenario change drawer that opens over it, and the footer.
export function ProjectLayout({ children }: { children: ReactNode }) {
  const { projectId } = useParams<{ projectId: string }>();
  const setCurrentProjectId = useProjectStore((s) => s.setCurrentProjectId);
  const closeUtilityDrawer = useProjectStore((s) => s.closeUtilityDrawer);
  const closePageDrawers = useProjectStore((s) => s.closePageDrawers);
  const loadProjectDrafts = useProjectStore((s) => s.loadProjectDrafts);
  const loadProjectDashboards = useProjectStore((s) => s.loadProjectDashboards);
  const [location] = useLocation();
  const activeTab = getActiveProjectTab(location);

  useEffect(() => {
    setCurrentProjectId(projectId);
    loadProjectDrafts(projectId);
    loadProjectDashboards(projectId);
    useLevelStore.getState().resetForProject();
    return closeUtilityDrawer;
  }, [
    projectId,
    setCurrentProjectId,
    loadProjectDrafts,
    loadProjectDashboards,
    closeUtilityDrawer,
  ]);

  useEffect(() => {
    setReloadedHandler(({ dashboard }) => useProjectStore.getState().replaceDashboard(dashboard));
    const unsubscribe = useProjectStore.subscribe((state) => {
      const syncedProjectId =
        state.dashboardsStatus === "ready" && state.dashboardsProjectId === state.currentProjectId
          ? state.currentProjectId
          : null;
      dashboardSync.update(state.dashboards, syncedProjectId);
      elementSync.update(state.myElements, syncedProjectId);
    });
    const onHide = () => {
      if (document.visibilityState === "hidden") void flushPendingSaves();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => {
      unsubscribe();
      document.removeEventListener("visibilitychange", onHide);
      void flushPendingSaves();
    };
  }, []);

  // The scenario change table belongs to the tab that opened it; leaving the tab (or project) shouldn't carry it along.
  useEffect(() => {
    closePageDrawers();
  }, [activeTab, closePageDrawers, projectId]);

  return (
    <div className="bg-surface-900 flex h-svh w-full flex-col">
      <Header />
      <div className="flex flex-1 overflow-hidden">
        {/* Build and Inspect: the record's scenarios over its tree. Run: the runs and the playbooks to run. Analyse: its data and dashboards. */}
        {(activeTab === "build" || activeTab === "inspect" || activeTab === "run") && <Sidebar />}
        {activeTab === "analyse" && <AnalyseSidebar />}
        <div className="@container relative min-w-0 flex-1 overflow-clip">
          <div className="flex h-full flex-col @min-[46rem]:flex-row">
            <main
              data-tour="run-main-section"
              className="relative min-h-0 min-w-0 flex-1 overflow-clip"
            >
              {children}
            </main>
            <RightDrawer />
          </div>
        </div>
      </div>
      <Footer />
      {(activeTab === "build" || activeTab === "inspect") && <ScenarioChangeDrawer />}
      {(activeTab === "build" || activeTab === "inspect") && <ScenarioDialogs />}
    </div>
  );
}
