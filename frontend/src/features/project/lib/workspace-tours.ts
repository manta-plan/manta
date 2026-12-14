// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { DriveStep } from "driver.js";
import { startTour, tourStep } from "../../tours/tour-runner";

function mapTourStep(description: string): DriveStep {
  return {
    element: '[data-tour="map"]',
    popover: { title: "Map", description, side: "top", align: "start" },
  };
}

export function startProjectTour(onBuildStarted?: () => void) {
  startTour("build", [
    tourStep(
      "stage-tabs",
      "Four stages",
      "Each project has four stages: Build your scenarios, Run analysis workflows, Inspect the results, and Analyse across scenarios. Each stage has its own tour.",
    ),
    tourStep(
      "project-help",
      "Help & Feedback",
      "Use this toolbar to replay a tour, send feedback or open the Docs.",
    ),
    tourStep(
      "project-help",
      "Help & Feedback",
      "Ask Rai, the AI assistant, about your project, scenarios and results.",
    ),
    {
      element: '[data-tour="build-tab"]',
      popover: {
        title: "Start with Build",
        description: "The tour continues with Build.",
        doneBtnText: "Build",
        onNextClick: () => startBuildWorkspaceTour(onBuildStarted),
      },
    },
  ]);
}

export function startBuildWorkspaceTour(onStarted?: () => void) {
  startTour(
    "build",
    [
      tourStep(
        "scenarios-panel",
        "Scenarios",
        "This panel lists your model's scenarios. Click one to see how it changes the model, or click + to create a new scenario based on an existing one.",
      ),
      tourStep(
        "record-tree-panel",
        "Navigation Tree",
        "Use the tree to navigate your model. The summary, table and map update to match. <em>Terms currently follow PyPSA conventions.</em>",
      ),
      tourStep(
        "breadcrumb",
        "Breadcrumb",
        "The breadcrumb shows where you are. Click any part of it to go back up a level.",
      ),
      tourStep(
        "summary",
        "Summary",
        "Summary statistics for your selection in the tree, for a quick check of key assumptions.",
      ),
      tourStep(
        "table",
        "Table",
        "Sort and filter columns, expand to full screen, or click a row to open it.",
      ),
      mapTourStep(
        "Use the map toolbar to turn on layers such as grid highlighting and region shading.",
      ),
      mapTourStep("Switch to Graph view to see the model as an abstract network."),
      tourStep(
        "charts",
        "Charts",
        "Time series, load duration curves and summary charts for your selection in the tree.",
      ),
    ],
    onStarted,
  );
}

let awaitingRunDraft = false;

export function cancelDraftTour() {
  awaitingRunDraft = false;
}

const DRAFT_STEP = 2;

/** Picks the Run tour up at the draft's steps, once the draft it paused for is open. */
export function continueDraftTour() {
  if (!awaitingRunDraft) return;
  cancelDraftTour();
  startTour("run", runSteps(true), undefined, DRAFT_STEP);
}

/**
 * The Run tour. Its last two steps point at an open draft, so with none open the tour pauses
 * after Create a Run for the user to choose a playbook.
 */
function runSteps(isDraftOpen: boolean): DriveStep[] {
  const create = tourStep(
    "playbooks-panel",
    "Create a Run",
    "Choose a scenario, then an analysis playbook. A playbook is a preset analysis workflow that you can configure.",
  );
  if (!isDraftOpen) {
    create.popover = {
      ...create.popover,
      nextBtnText: "Choose playbook",
      onNextClick: (_element, _step, { driver }) => {
        awaitingRunDraft = true;
        driver.destroy();
      },
    };
  }
  return [
    tourStep(null, "Run", "Use the Run page to set up and run analysis workflows on your model."),
    create,
    tourStep(
      "run-draft",
      "Configure your analysis",
      "Click a block to see and change its settings.",
    ),
    tourStep(
      "start-run",
      "Run and logs",
      "Click play to start the run, then follow its status and logs. When it finishes, view the results in Inspect. <em>Runs may be slow during the MVP.</em>",
    ),
  ];
}

export function startRunWorkspaceTour(onStarted?: () => void) {
  cancelDraftTour();
  const isDraftOpen = document.querySelector('[data-tour="run-draft"]') !== null;
  startTour("run", runSteps(isDraftOpen), onStarted);
}

export function startFirstInspectTour(onStarted?: () => void) {
  startTour(
    "inspect",
    [
      tourStep(
        "scenarios-panel",
        "Inspect run results",
        "Inspect works like Build, for run results. Select a run in the left panel to view its results and inputs.",
      ),
      tourStep(
        "scenarios-panel",
        "Inspect run results",
        "Results are read-only. To change something, edit in Build or Run and run again. All results collect here for comparison.",
      ),
    ],
    onStarted,
  );
}

export function startInspectWorkspaceTour(onStarted?: () => void) {
  startTour(
    "inspect",
    [
      tourStep(
        "scenarios-panel",
        "Results",
        "Each scenario lists its finished runs. Click one to show its results in the tree and every panel.",
      ),
      tourStep(
        "record-tree-panel",
        "Navigation tree",
        "Use the tree to navigate your model. The summary, table and map update to match.",
      ),
      tourStep(
        "breadcrumb",
        "Breadcrumb",
        "The breadcrumb shows where you are. Click any part of it to go back up a level.",
      ),
      tourStep("summary", "Summary", "Summary statistics for the run, such as installed capacity."),
      tourStep(
        "table",
        "Table",
        "The table includes results for each item. Sort and filter columns, or click on data to dive deeper.",
      ),
      mapTourStep("Map layers include grid highlighting and area shading for results."),
      mapTourStep("Switch to Graph view to see results on the abstract network."),
      tourStep(
        "charts",
        "Charts",
        "Result charts, such as dispatch over time and load duration curves.",
      ),
      tourStep(
        null,
        "Changing inputs",
        "Results are read-only. To change something, edit in Build or Run and run again. All results collect here for comparison.",
      ),
    ],
    onStarted,
  );
}
