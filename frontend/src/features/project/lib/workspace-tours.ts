// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { DriveStep } from "driver.js";
import { flushSync } from "react-dom";
import {
  ACTION_SETTLE_MS,
  centred,
  clickOn,
  preparedBy,
  startTour,
  tourStep,
  waitsFor,
  whenTrue,
  type TourAction,
} from "../../tours/tour-runner";
import { ELECTRICITY_BALANCE, ENERGY_BALANCE } from "../../level/chart/statistics";
import { componentPageId } from "../../level/component-page";
import { useLevelStore } from "../../level/level-store";
import { type ProjectState } from "../store/project-store";
import { isRunResult } from "./record-scenarios";
import { storeGrows, storeHolds } from "./store-tour-actions";

export function startProjectTour(onBuildStarted?: () => void) {
  startTour("build", [
    centred(
      tourStep(
        "stage-tabs",
        "Four stages",
        "Each project has four stages:<br>• <strong>Build</strong> is where you build your model, change it and create scenarios.<br>• <strong>Run</strong> is where you configure your analysis workflow and run it.<br>• <strong>Inspect</strong> is where you drill down into specific model results.<br>• <strong>Analyse</strong> is where you look at your complete model results and compare the results of several scenarios.<br><br>Each stage has its own tour.",
      ),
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

const STARTING_AVAILABLE_GENERATION = "Starting available generation";

function isShowingStatistic(...labels: string[]): boolean {
  const picker = document.querySelector('[data-tour="charts"] [aria-label="Choose a statistic"]');
  return labels.includes(picker?.textContent?.trim() ?? "");
}

/**
 * The first generator's name cell, or the whole table while the rows have not rendered. A row
 * spans every column, however far off screen, so highlighting it would scroll the page sideways.
 */
function firstGeneratorRow(): Element {
  return (
    document.querySelector('[data-tour="generator-row"] td') ??
    document.querySelector('[data-tour="table"]') ??
    document.body
  );
}

/**
 * The Graph tab, showing the map and graph first if the user has closed them. The target does so
 * itself, as driver.js looks for it before it opens the step.
 */
function graphTab(): Element {
  flushSync(() => useLevelStore.getState().setMapGraphOpen(true));
  return document.querySelector('[data-tour="graph-tab"]') ?? document.body;
}

/** The user clicks the Graph tab. Until then the map and graph stay open, as the tab is in them. */
const opensGraph: TourAction = (done) => {
  const stopClick = clickOn('[data-tour="graph-tab"]:not([aria-disabled])')(done);
  const stopOpen = useLevelStore.subscribe(({ isMapGraphOpen, setMapGraphOpen }) => {
    if (!isMapGraphOpen) setMapGraphOpen(true);
  });
  return () => {
    stopClick();
    stopOpen();
  };
};

function isShown(anchor: string): boolean {
  return document.querySelector(`[data-tour="${anchor}"]`) !== null;
}

const draftCount = (state: ProjectState) => state.draftScenarios.length;

const changeCount = (state: ProjectState) =>
  state.draftScenarios.reduce((sum, draft) => sum + draft.changes.length, 0);

/**
 * The Build tour: the user explores the model, then makes a first change in a new scenario.
 * Steps that ask the user to act wait for it, and let them explore what it shows.
 */
export function startBuildWorkspaceTour(onStarted?: () => void) {
  startTour(
    "build",
    [
      tourStep(
        "inspect-main-section",
        "Your model",
        "This main screen shows your model as a whole, with all its entities and their properties. Navigate the model by clicking entities in the table, or explore it on the map.",
      ),
      waitsFor(
        {
          ...tourStep(
            "table",
            "Select an entity",
            "Click the first generator in the table. This opens its attributes and moves the map to its location.",
          ),
          element: firstGeneratorRow,
        },
        clickOn('[data-tour="table"] tbody tr[tabindex]'),
        "table",
      ),
      waitsFor(
        {
          ...tourStep(
            "graph-tab",
            "Graph view",
            "Click <strong>Graph</strong> to see the location node of this generator, the other entities placed on that node, and how they relate to each other.",
          ),
          element: graphTab,
        },
        opensGraph,
        "map",
      ),
      waitsFor(
        preparedBy(
          tourStep(
            "record-tree-panel",
            "Navigation tree",
            "Use the tree to select groups of entities. Click <strong>Generator</strong> to get a filtered list of all generation assets in the model.<br>The breadcrumb at the top of the page always shows where you are. Click any part of it to go back up a level.",
          ),
          () => useLevelStore.getState().revealInTree(componentPageId("Generator")),
        ),
        clickOn('[data-tour="tree-generator"]'),
        "record-tree-panel",
      ),
      waitsFor(
        withChartOpen(
          tourStep(
            "charts",
            "Charts",
            `The chart view shows statistics for your selection. Open Statistics and pick <strong>${STARTING_AVAILABLE_GENERATION}</strong> to see the available generation of all generators in the model. If it is not in the list, click <strong>Generator</strong> in the tree first.`,
          ),
        ),
        whenTrue(() => isShowingStatistic(STARTING_AVAILABLE_GENERATION)),
        "charts",
      ),
      tourStep(
        "scenarios-panel",
        "Scenarios",
        'This tab also lets you change the model. A scenario is a set of changes that you want to explore on top of your existing model. Your model as it is is the "Base case".',
      ),
      waitsFor(
        tourStep(
          "scenarios-panel",
          "New scenario",
          "Click <strong>+</strong> to create a new scenario that changes the base case.",
        ),
        whenTrue(() => isShown("scenario-dialog")),
      ),
      waitsFor(
        sideStep(
          tourStep(
            "scenario-dialog",
            "Name your scenario",
            "Give the scenario a name and click <strong>Create</strong>.",
          ),
        ),
        storeGrows(draftCount),
      ),
      waitsFor(
        tourStep(
          "shown-draft",
          "Add a change",
          "Point at your new scenario and click its <strong>+</strong>, Add a change.",
        ),
        whenTrue(() => isShown("change-applies-to")),
      ),
      sideStep(
        tourStep(
          "change-applies-to",
          "What the change applies to",
          "Select <strong>Generator</strong>, <strong>Any carrier</strong> and <strong>Any location</strong>. The change then applies to every entity that is a generator.",
        ),
      ),
      waitsFor(
        sideStep(
          tourStep(
            "change-dialog",
            "Set the change",
            "Select the attribute <code>p_nom_max</code>, the operation <strong>Multiply</strong> and the value 1.3, then click <strong>Add change</strong>. This raises the maximum capacity of all candidate generating assets by 30%.",
          ),
        ),
        storeGrows(changeCount),
      ),
      tourStep(
        "new-draft-change",
        "Change applied",
        "Your change now shows under the scenario. You can also click single entities in the table and change their attributes there.",
      ),
      tourStep(
        null,
        "Next: Run",
        "Keep changing the model as you like. The next step is to run the model: go to the <strong>Run</strong> tab.",
      ),
    ],
    onStarted,
  );
}

/**
 * Puts the popover to the right of its target: beside a dialog's fields, not over the ones that
 * come next, or over the map, not over the chart under the table.
 */
function sideStep(step: DriveStep): DriveStep {
  return {
    ...step,
    popover: { ...step.popover, side: "right", align: "start" },
  };
}

/** The Run tour, on a run that the example project already holds. */
export function startRunWorkspaceTour(onStarted?: () => void) {
  startTour(
    "run",
    [
      tourStep(
        "run-tab",
        "Run",
        "In the Run tab, you configure your analysis workflow and execute it.",
      ),
      waitsFor(
        tourStep(
          "runs-panel",
          "Runs",
          "We have already created runs for you to explore. Your own runs will be shown here too. You can create one by clicking <strong>+</strong>.<br>Click one of the runs to open it.",
        ),
        whenTrue(() => isShown("run-input")),
      ),
      tourStep(
        "run-input",
        "Scenario and playbook",
        "This is the scenario and the playbook that this run used: in this case, capacity expansion and dispatch. A playbook is a preset analysis workflow that you can configure.",
      ),
      {
        ...tourStep(
          "run-flow",
          "Executed flow",
          "The flow shows the blocks of the playbook. Click any block to get more information about it.",
        ),
        waitForElement: ACTION_SETTLE_MS,
      },
      tourStep(
        null,
        "Next steps",
        "You can now create your own run, or go directly to <strong>Inspect</strong> with the existing runs.",
      ),
    ],
    onStarted,
  );
}

/** The Generator level, which the tab switch keeps, has its own chart "Dispatch", which the step takes too. */
const GENERATOR_DISPATCH = "Dispatch";

/** Whether the chart shows the balance under the name its level gives it, or the Generator level's "Dispatch". */
function isShowingBalance(): boolean {
  return isShowingStatistic(ELECTRICITY_BALANCE, ENERGY_BALANCE, GENERATOR_DISPATCH);
}

/** `step`, expanding the chart first if the user has collapsed it. */
function withChartOpen(step: DriveStep): DriveStep {
  return preparedBy(step, () => useLevelStore.getState().setChartOpen(true));
}

/** What the user can click in and around the chart, once it shows the balance. */
function chartSteps(): DriveStep[] {
  return [
    withChartOpen(
      tourStep(
        "charts",
        "Read the chart",
        "Point at the chart to read the values at that time. Power that is supplied is above zero, power that is drawn is below zero.",
      ),
    ),
    withChartOpen(
      tourStep(
        "charts",
        "Hide and show technologies",
        "When the chart shows several technologies, their names are listed above it. Click a name to hide that technology, and click it again to show it.",
      ),
    ),
    withChartOpen(
      tourStep(
        "chart-controls",
        "Chart controls",
        "• <strong>Chart</strong> collapses the chart and opens it again.<br>• <strong>Statistics</strong> has ready-made charts, <strong>Attributes</strong> shows one attribute over time.<br>• <strong>Download CSV</strong> saves the values of the chart.<br>• <strong>Full screen</strong> makes the chart larger.",
      ),
    ),
    sideStep(
      withChartOpen(
        tourStep(
          "table",
          "Change what the chart shows",
          "The chart follows your selection. Click a row in the table, a location on the map or a group in the tree, and the chart changes with it. Click a time series in the table to plot it.",
        ),
      ),
    ),
  ];
}

/** The open list of statistics, or the chart's controls once the list has closed. */
function statisticList(): Element {
  return (
    document.querySelector('[data-tour="statistic-list"]') ??
    document.querySelector('[data-tour="chart-controls"]') ??
    document.body
  );
}

function isShowingRunResult(state: ProjectState): boolean {
  const record = state.record;
  return (
    state.switchingScenario === null &&
    isRunResult(record?.info.revisions.find((revision) => revision.name === record?.scenario))
  );
}

/** The Inspect tour, both on the first visit and from the tour button. */
export function startInspectWorkspaceTour(onStarted?: () => void) {
  startTour(
    "inspect",
    [
      tourStep(
        "inspect-tab",
        "Inspect",
        "In the Inspect tab, you drill down into your model and the results that a run produced, and look at specific model behaviour in detail. It looks and behaves just like the Build tab, except that you cannot change the model here. Make changes in the Build tab.",
      ),
      waitsFor(
        tourStep(
          "scenarios-panel",
          "Scenarios and runs",
          "Each scenario lists the results of its finished runs. Select one of the results that we prepared for you.",
        ),
        storeHolds(isShowingRunResult),
      ),
      tourStep(
        "inspect-main-section",
        "Model results",
        "The tables and map now include the results of the model, inputs and outputs next to each other.",
      ),
      waitsFor(
        withChartOpen(
          tourStep(
            "chart-controls",
            "Charts",
            "Result charts are now available for your model. Select <strong>Statistics</strong> and open the drop-down menu next to it.",
          ),
        ),
        whenTrue(() => isShown("statistic-list") || isShowingBalance()),
      ),
      waitsFor(
        sideStep({
          ...tourStep(
            "statistic-list",
            "Pick a statistic",
            `Pick <strong>${ELECTRICITY_BALANCE}</strong> (<strong>${ENERGY_BALANCE}</strong> on a bus) to see what each technology supplied and drew over time.`,
          ),
          element: statisticList,
        }),
        whenTrue(isShowingBalance),
      ),
      ...chartSteps(),
      tourStep(
        null,
        "Next steps",
        "Explore the results in this tab as you like, or move on to the <strong>Analyse</strong> tab to get an overview of your model results.",
      ),
    ],
    onStarted,
  );
}
