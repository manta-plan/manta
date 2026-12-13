// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { Config } from "driver.js";

interface FakeTour {
  config: Config;
  drive: Mock<() => void>;
  destroy: Mock<() => void>;
}

const tours: FakeTour[] = [];

vi.mock("driver.js", () => ({
  driver: (config: Config) => {
    const tour: FakeTour = {
      config,
      drive: vi.fn(),
      destroy: vi.fn(() => config.onDestroyed?.(undefined, {}, {} as never)),
    };
    tours.push(tour);
    return tour;
  },
}));

const STEPS = [{ element: "#a", popover: { title: "A" } }];

describe("tour runner", () => {
  let frames: Map<number, FrameRequestCallback>;

  function runFrames() {
    const pending = [...frames.values()];
    frames.clear();
    pending.forEach((callback) => callback(0));
  }

  async function loadRunner() {
    vi.resetModules();
    return import("../tour-runner");
  }

  beforeEach(() => {
    tours.length = 0;
    frames = new Map();
    let nextFrame = 1;
    vi.stubGlobal("window", {
      requestAnimationFrame: (callback: FrameRequestCallback) => {
        frames.set(nextFrame, callback);
        return nextFrame++;
      },
      cancelAnimationFrame: (frame: number) => frames.delete(frame),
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
    expect(tours[0].config.steps).toBe(STEPS);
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
});
