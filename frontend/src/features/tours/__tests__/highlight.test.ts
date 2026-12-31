// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clickOn, endTour, enterTourPage, startTour, tourStep, waitsFor } from "../tour-runner";

/** Longer than driver.js takes to move its highlight to a step. */
const HIGHLIGHT_MS = 600;
const WINDOW = { width: 1440, height: 900 };

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

let resizes: { element: Element; callback: () => void }[];

const byTour = (anchor: string) => document.querySelector<HTMLElement>(`[data-tour="${anchor}"]`)!;
const settle = () => vi.advanceTimersByTimeAsync(HIGHLIGHT_MS);

function place(anchor: string, { left, top, right, bottom }: Box) {
  byTour(anchor).getBoundingClientRect = () => new DOMRect(left, top, right - left, bottom - top);
}

async function resize(anchor: string, box: Box) {
  place(anchor, box);
  resizes.filter((item) => item.element === byTour(anchor)).forEach(({ callback }) => callback());
  await settle();
}

/** The box that the overlay's path leaves open: `M<x>,<y> h<width> a<radius>,… v<height> …`. */
function highlight(): Box {
  const path = document.querySelector(".driver-overlay path")!.getAttribute("d")!;
  const [x, y, width, radius, height] = path
    .match(/Z\s*M([-\d.]+),([-\d.]+) h([-\d.]+) a([\d.]+),\S+ 0 0 1 \S+ v([-\d.]+)/)!
    .slice(1)
    .map(Number);
  return {
    left: x - radius,
    top: y,
    right: x + width + radius,
    bottom: y + height + 2 * radius,
  };
}

async function openTour(anchor: string, box: Box) {
  place(anchor, box);
  enterTourPage("run");
  startTour("run", [tourStep(anchor, "First", "Look."), tourStep("other", "Second", "Look.")]);
  await settle();
}

describe("the highlight of a tour step", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resizes = [];
    vi.stubGlobal("innerWidth", WINDOW.width);
    vi.stubGlobal("innerHeight", WINDOW.height);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        callback: () => void;
        constructor(callback: () => void) {
          this.callback = callback;
        }
        observe(element: Element) {
          resizes.push({ element, callback: this.callback });
        }
        disconnect() {
          resizes = resizes.filter((item) => item.callback !== this.callback);
        }
      },
    );
    document.body.innerHTML = `<div data-tour="target"></div><div data-tour="other"></div>`;
    place("other", { left: 600, top: 400, right: 700, bottom: 440 });
  });

  afterEach(() => {
    endTour();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("leaves a gap around a target with room around it", async () => {
    await openTour("target", { left: 300, top: 96, right: 1400, bottom: 204 });

    expect(highlight()).toEqual({ left: 294, top: 90, right: 1406, bottom: 210 });
  });

  it.each([
    ["left", { left: 0, top: 44, right: 287, bottom: 377 }],
    ["right", { left: 288, top: 217, right: 1440, bottom: 473 }],
    ["bottom", { left: 224, top: 44, right: 1000, bottom: 900 }],
  ])("stays inside a panel at the window's %s edge", async (_edge, box) => {
    await openTour("target", box);

    expect(highlight(), "every side shows, and none covers the panel's neighbours").toEqual({
      left: box.left + 2,
      top: box.top + 2,
      right: box.right - 2,
      bottom: box.bottom - 2,
    });
  });

  it("narrows the gap for a target close to the window's edge", async () => {
    await openTour("target", { left: 500, top: 5, right: 800, bottom: 39 });

    expect(highlight().top, "the outline shows").toBe(2);
    expect(highlight().left, "the gap is the same on every side").toBe(497);
  });

  it("fits each step's own target", async () => {
    await openTour("target", { left: 0, top: 44, right: 287, bottom: 377 });

    document.querySelector<HTMLElement>(".driver-popover-next-btn")!.click();
    await settle();

    expect(highlight()).toEqual({ left: 594, top: 394, right: 706, bottom: 446 });
    expect(
      resizes.map((item) => item.element),
      "the last target is let go",
    ).toEqual([byTour("other")]);
  });

  it("fits and follows the area the user explores", async () => {
    place("target", { left: 300, top: 96, right: 400, bottom: 130 });
    place("other", { left: 288, top: 217, right: 1440, bottom: 473 });
    enterTourPage("run");
    startTour("run", [
      waitsFor(tourStep("target", "First", "Click."), clickOn('[data-tour="target"]'), "other"),
    ]);
    await settle();

    byTour("target").click();
    await settle();

    expect(highlight(), "the outline stays inside the window").toEqual({
      left: 290,
      top: 219,
      right: 1438,
      bottom: 471,
    });

    await resize("other", { left: 300, top: 96, right: 1400, bottom: 204 });

    expect(highlight(), "the gap is back once there is room").toEqual({
      left: 294,
      top: 90,
      right: 1406,
      bottom: 210,
    });
  });

  it("follows a target that grows once its content has loaded", async () => {
    await openTour("target", { left: 300, top: 96, right: 1400, bottom: 167 });

    await resize("target", { left: 300, top: 96, right: 1400, bottom: 204 });

    expect(highlight()).toEqual({ left: 294, top: 90, right: 1406, bottom: 210 });
  });

  it("stays in place when the target goes away", async () => {
    await openTour("target", { left: 300, top: 96, right: 1400, bottom: 204 });

    await resize("target", { left: 0, top: 0, right: 0, bottom: 0 });

    expect(highlight()).toEqual({ left: 294, top: 90, right: 1406, bottom: 210 });
  });

  it("stops following the target when the tour ends", async () => {
    await openTour("target", { left: 300, top: 96, right: 1400, bottom: 204 });
    expect(resizes).toHaveLength(1);

    endTour();

    expect(resizes).toHaveLength(0);
  });
});
