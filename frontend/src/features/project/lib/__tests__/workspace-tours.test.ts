// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DriveStep } from "driver.js";

const { startTour } = vi.hoisted(() => ({
  startTour:
    vi.fn<(page: string, steps: DriveStep[], onStarted?: () => void, firstStep?: number) => void>(),
}));

const projectStore = vi.hoisted(() => {
  type Drafts = { changes: unknown[] }[];
  type Revision = { name: string; kind: string };
  type State = {
    draftScenarios: Drafts;
    switchingScenario: string | null;
    record: { scenario: string; info: { revisions: Revision[] } } | null;
  };
  const initial: State = { draftScenarios: [], switchingScenario: null, record: null };
  let state = initial;
  const listeners = new Set<(next: State) => void>();
  const setState = (partial: Partial<State>) => {
    state = { ...state, ...partial };
    listeners.forEach((listener) => listener(state));
  };
  return {
    getState: () => state,
    subscribe: (listener: (next: State) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setState,
    setDrafts: (draftScenarios: Drafts) => setState({ draftScenarios }),
    reset: () => {
      state = initial;
    },
    listenerCount: () => listeners.size,
  };
});

vi.mock("driver.js", () => ({ driver: vi.fn() }));
vi.mock("../../store/project-store", () => ({ useProjectStore: projectStore }));
vi.mock("../../../tours/tour-runner", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../tours/tour-runner")>()),
  startTour,
}));

import { statisticsFor } from "../../../level/chart/statistics";
import { ALL_ENTITIES, type Level } from "../../../level/level";
import { useLevelStore } from "../../../level/level-store";
import { ACTION_SETTLE_MS, CENTRED_POPOVER_CLASS, endTour } from "../../../tours/tour-runner";
import {
  startBuildWorkspaceTour,
  startInspectWorkspaceTour,
  startProjectTour,
  startRunWorkspaceTour,
} from "../workspace-tours";

function titles(steps: DriveStep[]) {
  return steps.map((step) => step.popover?.title);
}

const BUILD_TITLES = [
  "Your model",
  "Select an entity",
  "Graph view",
  "Navigation tree",
  "Charts",
  "Scenarios",
  "New scenario",
  "Name your scenario",
  "Add a change",
  "What the change applies to",
  "Set the change",
  "Change applied",
  "Next: Run",
];

function waits(step: DriveStep) {
  const buttons = step.popover?.showButtons;
  return buttons !== undefined && !buttons.includes("next");
}

/** Opens `step` as driver.js does, on a tour that is still on it. */
function openOnTour(step: DriveStep, index: number) {
  const moveNext = vi.fn();
  const highlight = vi.fn<(step: DriveStep) => void>();
  const tour = {
    isActive: () => true,
    getActiveIndex: () => index,
    getActiveStep: () => step,
    moveNext,
    highlight,
  };
  step.onHighlightStarted?.(undefined, step, { driver: tour, index } as never);
  return { moveNext, highlight };
}

function open(step: DriveStep, index: number) {
  return openOnTour(step, index).moveNext;
}

describe("Project tour", () => {
  beforeEach(() => {
    startTour.mockClear();
    vi.stubGlobal("document", { querySelector: () => null });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("shows the four stages, then continues with the Build tour", () => {
    startProjectTour();

    const [page, steps] = startTour.mock.calls[0];
    expect(page).toBe("build");
    expect(titles(steps)).toEqual(["Four stages", "Start with Build"]);

    steps[1].popover?.onNextClick?.(undefined, steps[1], {} as never);
    expect(titles(startTour.mock.calls[1][1]), "the Build tour starts").toEqual(BUILD_TITLES);
  });
});

describe("Project tour's first message", () => {
  it("shows in the centre of the window, with the stage tabs highlighted", () => {
    startTour.mockClear();
    startProjectTour();
    const [first, second] = startTour.mock.calls[0][1];

    expect(first.popover?.popoverClass).toContain(CENTRED_POPOVER_CLASS);
    expect(first.element).toBe('[data-tour="stage-tabs"]');
    expect(second.popover?.popoverClass, "the next step points at its tab").toBeUndefined();
  });
});

describe("Build tour", () => {
  beforeEach(() => {
    startTour.mockClear();
    projectStore.setDrafts([]);
    vi.stubGlobal("document", { querySelector: () => null });
    vi.stubGlobal("window", { setTimeout: (callback: () => void) => callback() });
  });

  afterEach(() => {
    endTour();
    vi.unstubAllGlobals();
  });

  function buildSteps() {
    startBuildWorkspaceTour();
    const [page, steps] = startTour.mock.calls[0];
    expect(page).toBe("build");
    return steps;
  }

  it("explores the model, then makes a first change in a new scenario", () => {
    expect(titles(buildSteps())).toEqual(BUILD_TITLES);
  });

  it("waits for the user wherever a step asks them to act", () => {
    const waiting = buildSteps().flatMap((step, index) => (waits(step) ? [index + 1] : []));

    expect(waiting, "the steps, counted from 1, whose Next is hidden").toEqual([
      2, 3, 4, 5, 7, 8, 9, 11,
    ]);
  });

  it("points at the table until a generator row is on screen, then at the row's name cell", () => {
    const table = {};
    const cell = {};
    const found: Record<string, object> = { '[data-tour="table"]': table };
    vi.stubGlobal("document", { querySelector: (selector: string) => found[selector] ?? null });
    const target = buildSteps()[1].element as () => Element;

    expect(target(), "no rows yet").toBe(table);

    found['[data-tour="generator-row"] td'] = cell;
    expect(target(), "a row has rendered").toBe(cell);
  });

  it.each([
    ["Select an entity", "table", '[data-tour="table"] tbody tr[tabindex]'],
    ["Graph view", "map", '[data-tour="graph-tab"]:not([aria-disabled])'],
    ["Navigation tree", "record-tree-panel", '[data-tour="tree-generator"]'],
  ])("lets the user explore after the click of “%s”", (title, area, clicked) => {
    class FakeElement {
      closest(selector: string) {
        return selector === clicked ? this : null;
      }
    }
    vi.stubGlobal("Element", FakeElement);
    let click = (_event: { target: unknown }) => {};
    vi.stubGlobal("document", {
      querySelector: () => null,
      addEventListener: (_type: string, listener: typeof click) => (click = listener),
      removeEventListener: () => {},
    });
    const steps = buildSteps();
    const index = BUILD_TITLES.indexOf(title);
    const { moveNext, highlight } = openOnTour(steps[index], index);

    click({ target: new FakeElement() });

    expect(moveNext, "the tour stays on the step").not.toHaveBeenCalled();
    expect(highlight.mock.calls[0]?.[0].element).toBe(`[data-tour="${area}"]`);
  });

  it("shows the map and graph before it looks for the Graph tab in them", () => {
    const tab = {};
    const isOpen = () => useLevelStore.getState().isMapGraphOpen;
    vi.stubGlobal("document", { querySelector: () => (isOpen() ? tab : null) });
    useLevelStore.getState().setMapGraphOpen(false);

    const target = buildSteps()[2].element as () => Element;

    expect(target(), "the user closed them while exploring").toBe(tab);
  });

  it("keeps the map and graph open until the user has clicked Graph", () => {
    vi.stubGlobal("document", {
      querySelector: () => null,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    const { setMapGraphOpen } = useLevelStore.getState();
    open(buildSteps()[2], 2);

    setMapGraphOpen(false);
    expect(useLevelStore.getState().isMapGraphOpen, "the Graph tab stays").toBe(true);

    endTour();
    setMapGraphOpen(false);
    expect(useLevelStore.getState().isMapGraphOpen, "the user can close them again").toBe(false);
  });

  it("asks the tree for the Generator row each time the tree step opens", () => {
    vi.stubGlobal("document", {
      querySelector: () => null,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
    const step = buildSteps()[3];
    open(step, 3);
    const first = useLevelStore.getState().treeTarget;
    open(step, 3);

    expect(first).toEqual({ pageId: "component:Generator" });
    expect(
      useLevelStore.getState().treeTarget,
      "a new request, as the user may have scrolled",
    ).not.toBe(first);
  });

  it("expands a collapsed chart, then lets the user explore it once the statistic shows", () => {
    const picker = { textContent: "Total load" };
    let change = () => {};
    vi.stubGlobal("document", { body: {}, querySelector: () => picker });
    vi.stubGlobal(
      "MutationObserver",
      class {
        constructor(onChange: () => void) {
          change = onChange;
        }
        observe() {}
        disconnect() {}
      },
    );
    useLevelStore.getState().setChartOpen(false);
    const steps = buildSteps();
    const { moveNext, highlight } = openOnTour(steps[4], 4);
    expect(useLevelStore.getState().isChartOpen, "the list is in the open chart").toBe(true);

    picker.textContent = "Starting available generation";
    change();

    expect(moveNext, "the tour stays on the step").not.toHaveBeenCalled();
    expect(highlight.mock.calls[0]?.[0].element).toBe('[data-tour="charts"]');
  });

  it("moves on once the user has created the scenario", () => {
    const steps = buildSteps();
    const moveNext = open(steps[7], 7);

    projectStore.setDrafts([{ changes: [] }]);

    expect(moveNext).toHaveBeenCalledOnce();
    expect(projectStore.listenerCount(), "stops listening").toBe(0);
  });

  it("moves on once the user has added the change, not when a scenario is created", () => {
    projectStore.setDrafts([{ changes: [] }]);
    const steps = buildSteps();
    const moveNext = open(steps[10], 10);

    projectStore.setDrafts([{ changes: [] }, { changes: [] }]);
    expect(moveNext).not.toHaveBeenCalled();

    projectStore.setDrafts([{ changes: [{}] }, { changes: [] }]);
    expect(moveNext).toHaveBeenCalledOnce();
  });
});

function waitingSteps(steps: DriveStep[]) {
  return steps.flatMap((step, index) => (waits(step) ? [index + 1] : []));
}

describe("Run tour", () => {
  beforeEach(() => {
    startTour.mockClear();
    vi.stubGlobal("document", { querySelector: () => null });
  });

  afterEach(() => vi.unstubAllGlobals());

  function runSteps() {
    startRunWorkspaceTour();
    const [page, steps] = startTour.mock.calls[0];
    expect(page).toBe("run");
    return steps;
  }

  it("opens the example project's run and shows what it used and ran", () => {
    const steps = runSteps();

    expect(titles(steps)).toEqual([
      "Run",
      "Runs",
      "Scenario and playbook",
      "Executed flow",
      "Next steps",
    ]);
    expect(steps.map((step) => step.element)).toEqual([
      '[data-tour="run-tab"]',
      '[data-tour="runs-panel"]',
      '[data-tour="run-input"]',
      '[data-tour="run-flow"]',
      undefined,
    ]);
  });

  it("waits for the user to open a run", () => {
    expect(waitingSteps(runSteps()), "the steps, counted from 1, whose Next is hidden").toEqual([
      2,
    ]);
  });

  it("moves on at once when a run is open as the step opens", () => {
    vi.stubGlobal("document", { querySelector: () => ({}) });
    const steps = runSteps();

    const moveNext = open(steps[1], 1);

    expect(moveNext, "Next shows instead, so the user is not moved past it").not.toHaveBeenCalled();
  });

  it("gives the flow time to load, as it follows the playbook", () => {
    expect(runSteps()[3].waitForElement).toBe(ACTION_SETTLE_MS);
  });
});

const CHART_TITLES = [
  "Read the chart",
  "Hide and show technologies",
  "Chart controls",
  "Change what the chart shows",
];

const RESULT = { name: "base-run", kind: "result" };
const SCENARIO = { name: "base", kind: "scenario" };

const BUS: Level = { kind: "bus", bus: "b", location: null };

/** The label a level's list of statistics gives its balance chart. */
function balanceLabel(level: Level): string | undefined {
  return statisticsFor(level, true).find((statistic) => statistic.label.endsWith("balance"))?.label;
}

function showRevision(name: string, switchingScenario: string | null = null) {
  projectStore.setState({
    switchingScenario,
    record: { scenario: name, info: { revisions: [SCENARIO, RESULT] } },
  });
}

describe("Inspect tour", () => {
  beforeEach(() => {
    startTour.mockClear();
    projectStore.reset();
    vi.stubGlobal("document", { querySelector: () => null });
    vi.stubGlobal("window", { setTimeout: (callback: () => void) => callback() });
  });

  afterEach(() => vi.unstubAllGlobals());

  function inspectSteps() {
    startInspectWorkspaceTour();
    const [page, steps] = startTour.mock.calls[0];
    expect(page).toBe("inspect");
    return steps;
  }

  function chartSteps() {
    return inspectSteps().filter((step) => CHART_TITLES.includes(step.popover?.title ?? ""));
  }

  it("selects the prepared run, then shows its results and a result chart", () => {
    expect(titles(inspectSteps())).toEqual([
      "Inspect",
      "Scenarios and runs",
      "Model results",
      "Charts",
      "Pick a statistic",
      ...CHART_TITLES,
      "Next steps",
    ]);
  });

  it("tours the chart right after the balance is picked, without waiting for the user", () => {
    const steps = chartSteps();

    expect(steps.map((step) => step.element)).toEqual([
      '[data-tour="charts"]',
      '[data-tour="charts"]',
      '[data-tour="chart-controls"]',
      '[data-tour="table"]',
    ]);
    expect(waitingSteps(steps), "a chart with nothing to plot cannot block the tour").toEqual([]);
  });

  it("expands a collapsed chart for every step about it", () => {
    vi.stubGlobal(
      "MutationObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    const { setChartOpen } = useLevelStore.getState();
    const steps = inspectSteps();
    const about = [3, 5, 6, 7, 8];

    for (const index of about) {
      setChartOpen(false);
      open(steps[index], index);
      expect(useLevelStore.getState().isChartOpen, steps[index].popover?.title).toBe(true);
    }
  });

  it("keeps the chart in view while it tells how to change it", () => {
    expect(chartSteps().at(-1)?.popover?.side, "over the map, not the chart").toBe("right");
  });

  it("names the chart's controls as the page does", () => {
    const controls = chartSteps()[2].popover?.description;

    for (const label of ["Chart", "Statistics", "Attributes", "Download CSV", "Full screen"])
      expect(controls).toContain(`<strong>${label}</strong>`);
  });

  it("waits for the run to be selected, the list of statistics to open and the chart to be picked", () => {
    expect(waitingSteps(inspectSteps())).toEqual([2, 4, 5]);
  });

  it("points at the chart's controls, then at the open list of statistics", () => {
    const controls = {};
    const list = {};
    const found: Record<string, object> = { '[data-tour="chart-controls"]': controls };
    vi.stubGlobal("document", { querySelector: (selector: string) => found[selector] ?? null });
    const steps = inspectSteps();
    const target = steps[4].element as () => Element;

    expect(steps[3].element).toBe('[data-tour="chart-controls"]');
    expect(target(), "the list has closed").toBe(controls);

    found['[data-tour="statistic-list"]'] = list;
    expect(target(), "the list is open").toBe(list);
  });

  it.each([
    ["Entities or a location", "Electricity balance"],
    ["a bus", "Energy balance"],
    ["the Generator level", "Dispatch"],
  ])(
    "moves on once the list of statistics opens, then once the chart of %s shows",
    (_level, label) => {
      const found: Record<string, object> = {};
      const picker = { textContent: "Capacity by carrier" };
      vi.stubGlobal("document", {
        body: {},
        querySelector: (selector: string) => found[selector] ?? null,
      });
      const changes = new Set<() => void>();
      vi.stubGlobal(
        "MutationObserver",
        class {
          onChange: () => void;
          constructor(onChange: () => void) {
            this.onChange = onChange;
          }
          observe() {
            changes.add(this.onChange);
          }
          disconnect() {
            changes.delete(this.onChange);
          }
        },
      );
      const change = () => [...changes].forEach((onChange) => onChange());
      found['[data-tour="charts"] [aria-label="Choose a statistic"]'] = picker;
      const steps = inspectSteps();

      const afterOpen = open(steps[3], 3);
      change();
      expect(afterOpen, "the list is still closed").not.toHaveBeenCalled();
      found['[data-tour="statistic-list"]'] = {};
      change();
      expect(afterOpen).toHaveBeenCalledOnce();

      const afterPick = open(steps[4], 4);
      change();
      expect(afterPick, "another statistic shows").not.toHaveBeenCalled();
      picker.textContent = label;
      change();
      expect(afterPick, `${label} is the level's balance chart`).toHaveBeenCalledOnce();
    },
  );

  it("names the balance as each level's list of statistics does", () => {
    const description = inspectSteps()[4].popover?.description;

    for (const level of [ALL_ENTITIES, BUS])
      expect(description, `the label on ${level.kind}`).toContain(
        `<strong>${balanceLabel(level)}</strong>`,
      );
  });

  it("moves on once a run's results show, not a scenario's or one still switching", () => {
    showRevision(SCENARIO.name);
    const moveNext = open(inspectSteps()[1], 1);

    showRevision(RESULT.name, RESULT.name);
    expect(moveNext, "the switch to the run is still under way").not.toHaveBeenCalled();

    showRevision(RESULT.name);
    expect(moveNext).toHaveBeenCalledOnce();
    expect(projectStore.listenerCount(), "stops listening").toBe(0);
  });

  it("does not use the word analyse, but for the Analyse tab's name", () => {
    const text = inspectSteps()
      .map((step) => `${step.popover?.title} ${step.popover?.description}`)
      .join(" ")
      .replaceAll("<strong>Analyse</strong> tab", "");

    expect(text).not.toMatch(/analy/i);
  });
});
