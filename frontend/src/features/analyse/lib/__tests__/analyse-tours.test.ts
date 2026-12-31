// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DriveStep } from "driver.js";

const { startTour } = vi.hoisted(() => ({
  startTour: vi.fn<(page: string, steps: DriveStep[], onStarted?: () => void) => void>(),
}));

const projectStore = vi.hoisted(() => {
  type Dashboard = { id: string; tabs: { items: unknown[] }[] };
  type State = {
    dashboards: Dashboard[];
    selectedDashboardId: string | null;
    isEditingLayout: boolean;
    setElementsPanelOpen: (isOpen: boolean) => void;
  };
  const setElementsPanelOpen = vi.fn<(isOpen: boolean) => void>();
  const initial: State = {
    dashboards: [],
    selectedDashboardId: null,
    isEditingLayout: false,
    setElementsPanelOpen,
  };
  let state = initial;
  const listeners = new Set<(next: State) => void>();
  return {
    getState: () => state,
    subscribe: (listener: (next: State) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setState: (partial: Partial<State>) => {
      state = { ...state, ...partial };
      listeners.forEach((listener) => listener(state));
    },
    reset: () => {
      state = initial;
      setElementsPanelOpen.mockClear();
    },
    setElementsPanelOpen,
  };
});

vi.mock("driver.js", () => ({ driver: vi.fn() }));
vi.mock("../../../project/store/project-store", () => ({ useProjectStore: projectStore }));
vi.mock("../../../tours/tour-runner", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../tours/tour-runner")>()),
  startTour,
}));

import { BUILT_IN_DASHBOARDS } from "../../data/dashboards";
import { startAnalyseWorkspaceTour } from "../analyse-tours";

const TITLES = [
  "Analyse",
  "Dashboards",
  "New dashboard",
  "Add an element",
  "Done",
  "Built-in dashboard",
  "Results",
  "Lock",
  "Compare with",
  "Freeze",
  "Dashboard elements",
  "Tabs",
];

function waits(step: DriveStep) {
  const buttons = step.popover?.showButtons;
  return buttons !== undefined && !buttons.includes("next");
}

/** Opens `step` as driver.js does, on a tour that is still on it. */
function open(step: DriveStep, index: number) {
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
  return Object.assign(moveNext, { highlight });
}

const dashboard = (id: string, items = 0) => ({ id, tabs: [{ items: Array(items).fill({}) }] });

describe("Analyse tour", () => {
  beforeEach(() => {
    startTour.mockClear();
    projectStore.reset();
    vi.stubGlobal("window", { setTimeout: (callback: () => void) => callback() });
  });

  afterEach(() => vi.unstubAllGlobals());

  function steps() {
    startAnalyseWorkspaceTour();
    const [page, analyseSteps] = startTour.mock.calls[0];
    expect(page).toBe("analyse");
    return analyseSteps;
  }

  it("builds a dashboard of the user's own, then explores the built-in one", () => {
    expect(steps().map((step) => step.popover?.title)).toEqual(TITLES);
  });

  it("waits for the user wherever a step asks them to act", () => {
    const waiting = steps().flatMap((step, index) => (waits(step) ? [index + 1] : []));

    expect(waiting, "the steps, counted from 1, whose Next is hidden").toEqual([3, 4, 5, 6]);
  });

  it("moves on once the user creates a dashboard, not when the dashboards load", () => {
    const moveNext = open(steps()[2], 2);

    projectStore.setState({ dashboards: [dashboard("loaded")], selectedDashboardId: "loaded" });
    expect(moveNext, "a loaded dashboard opened from the address").not.toHaveBeenCalled();

    projectStore.setState({
      dashboards: [dashboard("new"), dashboard("loaded")],
      selectedDashboardId: "new",
      isEditingLayout: true,
    });
    expect(moveNext).toHaveBeenCalledOnce();
  });

  it("opens the element library, and shows the dashboard once an element is added", () => {
    projectStore.setState({
      dashboards: [dashboard("new")],
      selectedDashboardId: "new",
      isEditingLayout: true,
    });
    const moveNext = open(steps()[3], 3);
    expect(projectStore.setElementsPanelOpen).toHaveBeenCalledWith(true);

    projectStore.setState({ dashboards: [dashboard("new", 1)] });
    expect(moveNext, "the user may add more elements").not.toHaveBeenCalled();
    expect(moveNext.highlight.mock.calls[0]?.[0].element).toBe('[data-tour="dashboard-main"]');
  });

  it("moves on once the user is done editing, and once Energy system is open", () => {
    projectStore.setState({ selectedDashboardId: "new", isEditingLayout: true });
    const analyseSteps = steps();

    const afterDone = open(analyseSteps[4], 4);
    projectStore.setState({ isEditingLayout: false });
    expect(afterDone).toHaveBeenCalledOnce();

    const afterOpen = open(analyseSteps[5], 5);
    projectStore.setState({ selectedDashboardId: BUILT_IN_DASHBOARDS[0].id });
    expect(afterOpen).toHaveBeenCalledOnce();
  });

  it("points at the first element with data, not at a filter or a note", () => {
    const { element, popover } = steps()[10];

    expect(element).toBe('[data-item-id]:has(button[aria-label^="Show data for"])');
    for (const label of ["How it’s built", "Show data", "Save to My elements"])
      expect(popover?.description, "the button's label").toContain(`<strong>${label}</strong>`);
  });

  it("points at the lock of the dashboard's result", () => {
    expect(steps()[7].element).toBe('[data-tour="results-selector"] button[data-field="result"]');
  });
});
