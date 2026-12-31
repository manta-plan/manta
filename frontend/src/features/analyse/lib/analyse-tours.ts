// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { DriveStep } from "driver.js";
import { startTour, tourStep, waitsFor, type TourAction } from "../../tours/tour-runner";
import { storeGrows, storeHolds } from "../../project/lib/store-tour-actions";
import { useProjectStore, type ProjectState } from "../../project/store/project-store";
import { BUILT_IN_DASHBOARDS } from "../data/dashboards";

const ENERGY_SYSTEM = BUILT_IN_DASHBOARDS[0];

function selectedElementCount(state: ProjectState): number {
  const dashboard = state.dashboards.find((item) => item.id === state.selectedDashboardId);
  return dashboard?.tabs.reduce((sum, tab) => sum + tab.items.length, 0) ?? 0;
}

/**
 * The user creates a dashboard: one that was not there as the step opens is open for editing.
 * Dashboards that finish loading meanwhile are not open for editing, so they do not count.
 */
const createsDashboard: TourAction = (done) => {
  const before = new Set(useProjectStore.getState().dashboards.map((item) => item.id));
  return useProjectStore.subscribe((state) => {
    const id = state.selectedDashboardId;
    if (state.isEditingLayout && id !== null && !before.has(id)) done();
  });
};

/** `step`, opening the Elements panel first, so the library it points at shows. */
function withElementsOpen(step: DriveStep): DriveStep {
  return {
    ...step,
    onHighlightStarted: () => useProjectStore.getState().setElementsPanelOpen(true),
  };
}

/** The first element of the open tab that shows data, as filters and notes have no "Show data" button. */
const FIRST_DATA_ELEMENT = '[data-item-id]:has(button[aria-label^="Show data for"])';

/**
 * The Analyse tour: the user builds a small dashboard of their own, then explores the built-in
 * Energy system dashboard. Steps that ask the user to act wait for it.
 */
export function startAnalyseWorkspaceTour(onStarted?: () => void) {
  startTour(
    "analyse",
    [
      tourStep(
        "analyse-tab",
        "Analyse",
        "In the Analyse tab, you get an overall view of your model results and the model behaviour, and compare the results across multiple scenarios.",
      ),
      tourStep(
        "dashboards-panel",
        "Dashboards",
        "This is where you create dashboards. They hold all your comparisons and insights.",
      ),
      waitsFor(
        tourStep(
          "new-dashboard-action",
          "New dashboard",
          "Click <strong>+</strong>, New dashboard, to create your own dashboard.",
        ),
        createsDashboard,
      ),
      waitsFor(
        withElementsOpen(
          tourStep(
            "elements-panel",
            "Add an element",
            "Open the <strong>Capacity and energy</strong> plots and select <strong>Installed capacity by carrier</strong> from the library to add to your dashboard.",
          ),
        ),
        storeGrows(selectedElementCount),
        "dashboard-main",
      ),
      waitsFor(
        tourStep("edit-layout", "Done", "Click <strong>Done</strong> to stop editing the layout."),
        storeHolds((state) => !state.isEditingLayout),
      ),
      waitsFor(
        tourStep(
          "dashboard-item",
          "Built-in dashboard",
          `We have already prepared a built-in dashboard for you that gives you a range of insights. Click <strong>${ENERGY_SYSTEM.name}</strong> to open it.`,
        ),
        storeHolds((state) => state.selectedDashboardId === ENERGY_SYSTEM.id),
      ),
      tourStep(
        "results-selector",
        "Results",
        "Here you select which results the dashboard shows. With <strong>Latest</strong>, it always shows the results of the latest run of a scenario, and updates when a new run is available.",
      ),
      {
        element: '[data-tour="results-selector"] button[data-field="result"]',
        popover: {
          title: "Lock",
          description: "If you do not want the dashboard to update automatically, lock it here.",
        },
      },
      tourStep(
        "compare-with",
        "Compare with",
        "Charts can compare two results. We leave this for now.",
      ),
      tourStep(
        "freeze",
        "Freeze",
        "Freeze saves a copy of the dashboard for the run that you are viewing. The copy never updates, so you can go back to specific comparisons and dashboard versions that you looked at in the past.",
      ),
      {
        element: FIRST_DATA_ELEMENT,
        popover: {
          title: "Dashboard elements",
          description:
            "Point at a chart to read its values. The buttons at the top of each element do more:<br>• <strong>How it’s built</strong> shows the settings behind it.<br>• <strong>Show data</strong> opens its values as a table.<br>• <strong>Save to My elements</strong> keeps it for your own dashboards.",
        },
      },
      tourStep(
        "dashboard-tabs",
        "Tabs",
        "The tabs show different aspects of the model, from investment and dispatch decisions to the energy balance and economic impacts. Explore the dashboard and its tabs.",
      ),
    ],
    onStarted,
  );
}
