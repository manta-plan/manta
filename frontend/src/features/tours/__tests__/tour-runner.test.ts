// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { Config, DriveStep, PopoverDOM } from "driver.js";

interface FakeTour {
  config: Config;
  activeIndex: number | undefined;
  drive: Mock<() => void>;
  destroy: Mock<() => void>;
  moveNext: Mock<() => void>;
  isActive: () => boolean;
  getActiveIndex: () => number | undefined;
}

const tours: FakeTour[] = [];

vi.mock("driver.js", () => ({
  driver: (config: Config) => {
    const tour: FakeTour = {
      config,
      activeIndex: undefined,
      drive: vi.fn(),
      destroy: vi.fn(() => {
        tour.activeIndex = undefined;
        config.onDestroyed?.(undefined, {}, {} as never);
      }),
      moveNext: vi.fn(),
      isActive: () => tour.activeIndex !== undefined,
      getActiveIndex: () => tour.activeIndex,
    };
    tours.push(tour);
    return tour;
  },
}));

const STEPS = [{ element: "#a", popover: { title: "A" } }];

/** Opens step `index` of `tour` as driver.js does: its own hook, else the tour's. */
function highlight(tour: FakeTour, index: number) {
  tour.activeIndex = index;
  const step = tour.config.steps![index];
  const hook = step.onHighlightStarted ?? tour.config.onHighlightStarted;
  hook?.(undefined, step, { driver: tour, index } as never);
}

function renderPopover(step: DriveStep) {
  const popover = { nextButton: { style: { display: "none" } } } as unknown as PopoverDOM;
  step.popover?.onPopoverRender?.(popover, {} as never);
  return popover.nextButton.style.display;
}

function fakeAction() {
  const action = { done: () => {}, stop: vi.fn() };
  const subscribe = (done: () => void) => {
    action.done = done;
    return action.stop;
  };
  return { action, subscribe };
}

describe("tour runner", () => {
  let frames: Map<number, FrameRequestCallback>;
  let timeouts: (() => void)[];
  let keyListeners: Set<(event: KeyboardEvent) => void>;

  function runFrames() {
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach((callback) => callback(0));
  }

  function runTimeouts() {
    const pending = [...timeouts];
    timeouts.length = 0;
    pending.forEach((callback) => callback());
  }

  async function loadRunner() {
    vi.resetModules();
    return import("../tour-runner");
  }

  beforeEach(() => {
    tours.length = 0;
    frames = new Map();
    timeouts = [];
    keyListeners = new Set();
    let nextFrame = 1;
    vi.stubGlobal("window", {
      requestAnimationFrame: (callback: FrameRequestCallback) => {
        frames.set(nextFrame, callback);
        return nextFrame++;
      },
      cancelAnimationFrame: (frame: number) => frames.delete(frame),
      setTimeout: (callback: () => void) => timeouts.push(callback),
      addEventListener: (_type: string, listener: (event: KeyboardEvent) => void) =>
        keyListeners.add(listener),
      removeEventListener: (_type: string, listener: (event: KeyboardEvent) => void) =>
        keyListeners.delete(listener),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  it("starts a page's tour once the page has rendered", async () => {
    const runner = await loadRunner();
    runner.enterTourPage("build");

    runner.startTour("build", STEPS);
    expect(tours, "waits for the next frame").toHaveLength(0);
    expect(runner.isTourRunning()).toBe(true);

    runFrames();
    expect(tours).toHaveLength(1);
    expect(tours[0].drive).toHaveBeenCalledOnce();
    expect(tours[0].config.steps).toMatchObject(STEPS);
  });

  it("resumes a paused tour at the step it stopped before", async () => {
    const runner = await loadRunner();
    runner.enterTourPage("run");

    runner.startTour("run", STEPS, undefined, 2);
    runFrames();

    expect(tours[0].drive, "the step count carries on").toHaveBeenCalledWith(2);
  });

  it("is no longer running once the user dismisses it", async () => {
    const runner = await loadRunner();
    runner.enterTourPage("run");
    runner.startTour("run", STEPS);
    runFrames();

    tours[0].destroy();

    expect(runner.isTourRunning()).toBe(false);
  });

  it("ends the running tour before starting another, so they never overlap", async () => {
    const runner = await loadRunner();
    runner.enterTourPage("analyse");
    runner.startTour("analyse", STEPS);
    runFrames();

    runner.startTour("analyse", STEPS);
    runFrames();

    expect(tours[0].destroy).toHaveBeenCalledOnce();
    expect(tours[1].drive).toHaveBeenCalledOnce();
  });

  it("ends a page's tour when the user leaves the page", async () => {
    const runner = await loadRunner();
    runner.enterTourPage("inspect");
    runner.startTour("inspect", STEPS);
    runFrames();

    runner.leaveTourPage("inspect");
    runner.enterTourPage("analyse");

    expect(tours[0].destroy).toHaveBeenCalledOnce();
    expect(runner.isTourRunning()).toBe(false);
  });

  it("keeps a tour when another page is left", async () => {
    const runner = await loadRunner();
    runner.enterTourPage("build");
    runner.startTour("build", STEPS);
    runFrames();

    runner.leaveTourPage("run");

    expect(tours[0].destroy).not.toHaveBeenCalled();
    expect(runner.isTourRunning()).toBe(true);
  });

  it("drops a tour the user navigated away from before it started", async () => {
    const runner = await loadRunner();
    runner.enterTourPage("run");
    const onStarted = vi.fn();
    runner.startTour("run", STEPS, onStarted);

    runner.leaveTourPage("run");
    runner.enterTourPage("build");
    runFrames();

    expect(onStarted).not.toHaveBeenCalled();
    expect(tours, "the run tour's targets are gone").toHaveLength(0);
    expect(runner.isTourRunning()).toBe(false);
  });

  it("starts a tour whose page was left and entered again before it started", async () => {
    const runner = await loadRunner();
    runner.enterTourPage("home");
    runner.startTour("home", STEPS);

    runner.leaveTourPage("home");
    runner.enterTourPage("home");
    runFrames();

    expect(tours, "React's strict mode remounts the page this way").toHaveLength(1);
  });

  it("centres a step's popover and keeps its target highlighted", async () => {
    const runner = await loadRunner();
    const step = runner.tourStep("stage-tabs", "Four stages", "Each project has four stages.");

    const centredStep = runner.centred(step);

    expect(centredStep.element, "the text still maps onto the tabs").toBe(step.element);
    expect(centredStep.popover).toMatchObject({ ...step.popover });
    expect(
      centredStep.popover?.popoverClass?.split(" "),
      "a step's class replaces the tour's, so it repeats it",
    ).toEqual(["manta-driver-popover", runner.CENTRED_POPOVER_CLASS]);
  });

  it("prepares a step as it opens, and stops the wait of the step before", async () => {
    const runner = await loadRunner();
    runner.enterTourPage("inspect");
    const { action, subscribe } = fakeAction();
    const prepare = vi.fn();
    const ownHook = vi.fn();
    runner.startTour("inspect", [
      runner.waitsFor(runner.tourStep("chart-controls", "Charts", "Pick one."), subscribe),
      runner.preparedBy(
        { ...runner.tourStep("charts", "Read", "Point at it."), onHighlightStarted: ownHook },
        prepare,
      ),
    ]);
    runFrames();
    highlight(tours[0], 0);
    expect(prepare, "not before its step").not.toHaveBeenCalled();

    highlight(tours[0], 1);

    expect(prepare).toHaveBeenCalledOnce();
    expect(ownHook, "the step's own hook still runs").toHaveBeenCalledOnce();
    expect(
      action.stop,
      "its hook replaces the tour's, which stops the wait",
    ).toHaveBeenCalledOnce();
  });

  describe("a step that waits for the user", () => {
    async function startWaiting(subscribe: (done: () => void) => () => void) {
      const runner = await loadRunner();
      runner.enterTourPage("build");
      const steps = [
        runner.waitsFor(runner.tourStep("table", "Select", "Click a row."), subscribe),
        runner.tourStep("graph-tab", "Graph", "Click Graph."),
      ];
      runner.startTour("build", steps);
      runFrames();
      return { runner, tour: tours[0] };
    }

    it("hides Next and moves on once the user has acted", async () => {
      const { action, subscribe } = fakeAction();
      const { tour } = await startWaiting(subscribe);
      highlight(tour, 0);
      const step = tour.config.steps![0];

      expect(step.popover?.showButtons, "only Back and close").toEqual(["previous", "close"]);
      expect(renderPopover(step), "Next stays hidden").toBe("none");

      action.done();
      expect(action.stop, "stops listening at once").toHaveBeenCalledOnce();
      expect(tour.moveNext, "lets the click render first").not.toHaveBeenCalled();
      runTimeouts();
      expect(tour.moveNext).toHaveBeenCalledOnce();
    });

    it("shows Next instead when the action is done already as the step opens", async () => {
      const stop = vi.fn();
      const { tour } = await startWaiting((done) => {
        done();
        return stop;
      });

      highlight(tour, 0);
      runTimeouts();

      expect(renderPopover(tour.config.steps![0]), "Next shows").toBe("block");
      expect(tour.moveNext, "the user reads the step first").not.toHaveBeenCalled();
      expect(stop).toHaveBeenCalledOnce();
    });

    it("gives the next step time for its target to render", async () => {
      const { subscribe } = fakeAction();
      const { runner, tour } = await startWaiting(subscribe);

      expect(tour.config.steps![0].waitForElement).toBeUndefined();
      expect(tour.config.steps![1].waitForElement).toBe(runner.ACTION_SETTLE_MS);
    });

    it("stops listening when the user moves to another step", async () => {
      const { action, subscribe } = fakeAction();
      const { tour } = await startWaiting(subscribe);
      highlight(tour, 0);

      highlight(tour, 1);
      action.done();
      runTimeouts();

      expect(action.stop).toHaveBeenCalledOnce();
      expect(tour.moveNext, "a late action does not skip the step on screen").not.toBeCalled();
    });

    it("stops listening when the user leaves the page", async () => {
      const { action, subscribe } = fakeAction();
      const { runner, tour } = await startWaiting(subscribe);
      highlight(tour, 0);

      runner.leaveTourPage("build");

      expect(action.stop).toHaveBeenCalledOnce();
      expect(keyListeners.size, "the arrow key guard goes with the tour").toBe(0);
    });

    it("stops listening when the user closes the tour", async () => {
      const { action, subscribe } = fakeAction();
      const { tour } = await startWaiting(subscribe);
      highlight(tour, 0);

      tour.destroy();
      action.done();
      runTimeouts();

      expect(action.stop).toHaveBeenCalledOnce();
      expect(tour.moveNext).not.toHaveBeenCalled();
    });
  });

  it("keeps the arrow keys in a text field from moving the tour", async () => {
    class FakeElement {
      isContentEditable = false;
      tag: string;
      constructor(tag: string) {
        this.tag = tag;
      }
      matches(selector: string) {
        return selector.split(", ").includes(this.tag);
      }
    }
    vi.stubGlobal("HTMLElement", FakeElement);
    const runner = await loadRunner();
    runner.enterTourPage("build");
    runner.startTour("build", STEPS);
    runFrames();
    const [guard] = keyListeners;
    const press = (key: string, target: unknown) => {
      const event = { key, target, stopPropagation: vi.fn() };
      guard(event as unknown as KeyboardEvent);
      return event.stopPropagation;
    };

    expect(press("ArrowLeft", new FakeElement("input")), "the caret moves").toHaveBeenCalled();
    expect(press("ArrowRight", new FakeElement("button")), "the tour moves").not.toBeCalled();
    expect(press("a", new FakeElement("input"))).not.toHaveBeenCalled();
  });

  it("waits for a click on or inside the target", async () => {
    class FakeElement {
      inside: boolean;
      constructor(inside: boolean) {
        this.inside = inside;
      }
      closest() {
        return this.inside ? this : null;
      }
    }
    vi.stubGlobal("Element", FakeElement);
    const listeners = new Set<(event: MouseEvent) => void>();
    vi.stubGlobal("document", {
      addEventListener: (_type: string, listener: (event: MouseEvent) => void) =>
        listeners.add(listener),
      removeEventListener: (_type: string, listener: (event: MouseEvent) => void) =>
        listeners.delete(listener),
    });
    const runner = await loadRunner();
    const done = vi.fn();
    const stop = runner.clickOn("#graph")(done);
    const click = (target: unknown) =>
      listeners.forEach((listener) => listener({ target } as unknown as MouseEvent));

    click(new FakeElement(false));
    expect(done, "a click elsewhere").not.toHaveBeenCalled();
    click(new FakeElement(true));
    expect(done).toHaveBeenCalledOnce();

    stop();
    expect(listeners.size).toBe(0);
  });

  it("waits for a condition, checked now and on every change to the page", async () => {
    let onChange = () => {};
    const disconnect = vi.fn();
    vi.stubGlobal(
      "MutationObserver",
      class {
        constructor(callback: () => void) {
          onChange = callback;
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    vi.stubGlobal("document", { body: {} });
    const runner = await loadRunner();
    let holds = true;

    const doneAtOnce = vi.fn();
    runner.whenTrue(() => holds)(doneAtOnce);
    expect(doneAtOnce, "already true").toHaveBeenCalledOnce();

    holds = false;
    const done = vi.fn();
    const stop = runner.whenTrue(() => holds)(done);
    onChange();
    expect(done).not.toHaveBeenCalled();
    holds = true;
    onChange();
    expect(done).toHaveBeenCalledOnce();

    stop();
    expect(disconnect).toHaveBeenCalledOnce();
  });
});
