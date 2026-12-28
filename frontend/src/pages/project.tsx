// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useLayoutEffect } from "react";
import useSWR from "swr";
import { Link, Redirect, useLocation, useParams } from "wouter";
import { ApiError } from "../api/manta";
import { useSessionUser } from "../features/auth/session";
import { getProject } from "../features/home/api";
import { projectKey } from "../features/home/lib/home-data";
import { useAppStore } from "../features/home/store";
import { levelOfPageId } from "../features/level/level";
import { AnalyseOverview } from "../features/analyse/components/analyse-overview";
import { DataWorkspace } from "../features/analyse/components/data-workspace";
import { DashboardWorkspace } from "../features/analyse/components/dashboard-workspace";
import {
  BUILT_IN_DASHBOARDS,
  builtInDashboardById,
  isRetiredBuiltInDashboard,
} from "../features/analyse/data/dashboards";
import { dataPageOf, isDataPageId } from "../features/analyse/lib/data-pages";
import { RecordPages } from "../features/level/record-pages";
import { ProjectLayout } from "../features/project/components/project-layout";
import { WelcomeDialog } from "../features/project/components/welcome-dialog";
import {
  getActiveProjectTab,
  projectAnalyseHref,
  projectTabHref,
  type ProjectTab,
} from "../features/project/lib/project-route";
import { isRunResult, writeScenarioToUrl } from "../features/project/lib/record-scenarios";
import { startProjectTabTour } from "../features/project/lib/project-tab-tours";
import { useProjectStore } from "../features/project/store/project-store";
import { RunsView } from "../features/runs/components/runs-view";
import { useRunsStore } from "../features/runs/store/runs-store";
import { useBetaLimitsDue } from "../features/beta/beta-limits-seen";
import { markTourSeen, nextProjectFirstUseTour, useTourUserId } from "../features/tours/first-use";
import { enterTourPage, isTourRunning, leaveTourPage } from "../features/tours/tour-runner";

const TABS: readonly string[] = ["build", "run", "inspect", "analyse"] satisfies ProjectTab[];

// Build, Run, Inspect and Analyse all render through this one component (one
// route, see App.tsx). Build and Inspect show a level's page, read from the
// address: /project/:id/build[/<page id>] and /project/:id/inspect[/<page id>].
// The run result Inspect shows is the record's shown revision (`?scenario=`).
export function ProjectPage() {
  const { projectId } = useParams<{ projectId: string }>();
  const user = useSessionUser();
  const syncProject = useAppStore((state) => state.syncProject);
  const clearRecord = useProjectStore((state) => state.clearRecord);
  const openRunsProject = useRunsStore((state) => state.openProject);
  useLayoutEffect(() => openRunsProject(projectId), [openRunsProject, projectId]);
  const changingProject = useProjectStore(
    (state) => state.recordRequest != null && !state.recordRequest.startsWith(`${projectId}\n`),
  );
  useLayoutEffect(() => {
    if (changingProject) clearRecord();
  }, [changingProject, clearRecord]);
  const { data, error, mutate } = useSWR(
    user && projectKey(user.claims.sub, projectId),
    () => getProject(projectId),
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );
  useEffect(() => {
    if (data) syncProject(data);
  }, [data, syncProject]);

  if (error && !data) {
    const missing = error instanceof ApiError && error.status === 404;
    return (
      <main className="bg-surface-900 text-surface-100 flex h-svh flex-col items-center justify-center gap-3 p-6 text-center text-sm">
        <h1 className="text-lg font-semibold" role="alert">
          {missing ? "Project not found" : "Couldn’t load the project"}
        </h1>
        {missing ? (
          <p>The project may have been deleted. Check the link or open another project.</p>
        ) : (
          <button className="text-accent-400 underline" onClick={() => void mutate()}>
            Try again
          </button>
        )}
        <Link className="text-accent-400 underline" href="/">
          Back to Projects
        </Link>
      </main>
    );
  }
  if (!data || changingProject) {
    return (
      <main className="bg-surface-900 text-surface-300 grid h-svh place-items-center text-sm">
        <p role="status">Loading project…</p>
      </main>
    );
  }
  return <ProjectWorkspace />;
}

function ProjectWorkspace() {
  const [location, setLocation] = useLocation();
  const activeTab = getActiveProjectTab(location);
  const { projectId, tab, detailId } = useParams<{
    projectId: string;
    tab?: string;
    detailId?: string;
  }>();
  const project = useAppStore((state) => state.projects.find((item) => item.id === projectId));
  const loadRecord = useProjectStore((state) => state.loadRecord);
  const showScenario = useProjectStore((state) => state.showScenario);
  const openWelcomeDialog = useProjectStore((state) => state.openWelcomeDialog);
  const closeWelcomeDialog = useProjectStore((state) => state.closeWelcomeDialog);

  // The project's record (see the record slice); kept when the next project uses
  // the same one.
  const recordId = project?.recordId ?? null;
  const projectUuid = project?.id ?? null;
  useEffect(() => {
    if (projectUuid) loadRecord(projectUuid, recordId);
  }, [loadRecord, projectUuid, recordId]);

  // Navigating drops the query string: keep `?scenario=` on every URL, except a dashboard's,
  // which reads its results from its own references.
  const record = useProjectStore((state) => state.record);
  const onDashboard = activeTab === "analyse" && Boolean(detailId) && !isDataPageId(detailId);
  useEffect(() => {
    if (record) writeScenarioToUrl(record.info, onDashboard ? null : record.scenario);
  }, [location, record, onDashboard]);

  const recordStatus = useProjectStore((state) => state.recordStatus);
  // Leaving the project (for example browser Back) mustn't carry an open dialog over.
  useEffect(() => closeWelcomeDialog, [projectId, closeWelcomeDialog]);

  // Build shows scenarios only: a result shown on Inspect gives way to its scenario here.
  const shownRevision = record?.info.revisions.find(
    (revision) => revision.name === record.scenario,
  );
  const scenarioOfShownResult = isRunResult(shownRevision) ? (shownRevision?.parent ?? null) : null;
  useEffect(() => {
    if (activeTab === "build" && scenarioOfShownResult) showScenario(scenarioOfShownResult);
  }, [activeTab, scenarioOfShownResult, showScenario]);

  // A Build or Inspect address that names no level goes to the tab's first page.
  const namesNoLevel = Boolean(detailId) && !levelOfPageId(detailId);
  useEffect(() => {
    if ((activeTab === "build" || activeTab === "inspect") && namesNoLevel) {
      setLocation(projectTabHref(projectId, activeTab), { replace: true });
    }
  }, [activeTab, namesNoLevel, projectId, setLocation]);

  // The Analyse address opens a Data page or a dashboard (built-in or the project's own).
  const selectedDashboardId = useProjectStore((state) => state.selectedDashboardId);
  const selectDashboard = useProjectStore((state) => state.selectDashboard);
  const dashboards = useProjectStore((state) => state.dashboards);
  const dashboardsProjectId = useProjectStore((state) => state.dashboardsProjectId);
  useEffect(() => {
    if (activeTab !== "analyse") return;
    if (!detailId) {
      if (selectedDashboardId) selectDashboard(null);
      return;
    }
    // Wait for ProjectLayout to load this project's dashboards.
    if (dashboardsProjectId !== projectId) return;
    if (isDataPageId(detailId)) {
      if (selectedDashboardId) selectDashboard(null);
      if (!dataPageOf(detailId)) setLocation(projectAnalyseHref(projectId));
    } else if (
      builtInDashboardById(detailId) ||
      dashboards.some((dashboard) => dashboard.id === detailId)
    ) {
      if (selectedDashboardId !== detailId) selectDashboard(detailId);
    } else if (isRetiredBuiltInDashboard(detailId)) {
      setLocation(projectAnalyseHref(projectId, BUILT_IN_DASHBOARDS[0].id));
    } else {
      setLocation(projectAnalyseHref(projectId));
    }
  }, [
    activeTab,
    detailId,
    dashboards,
    dashboardsProjectId,
    projectId,
    selectedDashboardId,
    selectDashboard,
    setLocation,
  ]);

  useEffect(() => {
    enterTourPage(activeTab);
    return () => leaveTourPage(activeTab);
  }, [activeTab]);

  const tourUserId = useTourUserId();
  const isTabReadyForTour = recordStatus === "ready";
  const isBetaLimitsDue = useBetaLimitsDue();
  useEffect(() => {
    if (!tourUserId || !isTabReadyForTour || isBetaLimitsDue) return;
    if (isTourRunning() || useProjectStore.getState().isWelcomeDialogOpen) return;
    const due = nextProjectFirstUseTour(tourUserId, activeTab);
    if (due === "project") {
      openWelcomeDialog();
    } else if (due !== null) {
      startProjectTabTour(due, () => markTourSeen(tourUserId, due));
    }
  }, [activeTab, isBetaLimitsDue, isTabReadyForTour, openWelcomeDialog, tourUserId]);

  // /project/:id, and any tab that isn't one, opens Build (keeping `?scenario=`).
  if (!tab || !TABS.includes(tab)) {
    return (
      <Redirect to={`${projectTabHref(projectId, "build")}${window.location.search}`} replace />
    );
  }

  return (
    <ProjectLayout>
      {(activeTab === "build" || activeTab === "inspect") && (
        <RecordPages key={projectId} pageId={detailId ?? null} />
      )}

      {activeTab === "run" && <RunsView />}

      {activeTab === "analyse" &&
        (isDataPageId(detailId) ? (
          <DataWorkspace pageId={detailId} />
        ) : selectedDashboardId ? (
          <DashboardWorkspace pageId={selectedDashboardId} />
        ) : (
          <AnalyseOverview />
        ))}

      <WelcomeDialog />
    </ProjectLayout>
  );
}
