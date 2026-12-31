// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clickOn,
  endTour,
  enterTourPage,
  EXPLORE_NOTE,
  startTour,
  tourStep,
  waitsFor,
} from "../tour-runner";

/** Longer than driver.js takes to move its highlight to a step. */
const HIGHLIGHT_MS = 600;

let resizes: { element: Element; callback: () => void }[];

function resize(element: Element) {
  resizes.filter((item) => item.element === element).forEach(({ callback }) => callback());
}

const byTour = (anchor: string) => document.querySelector<HTMLElement>(`[data-tour="${anchor}"]`)!;
const popover = () => document.querySelector<HTMLElement>(".driver-popover")!;
const title = () => popover().querySelector(".driver-popover-title")!.textContent;
const nextButton = () => popover().querySelector<HTMLElement>(".driver-popover-next-btn")!;
const backButton = () => popover().querySelector<HTMLElement>(".driver-popover-prev-btn")!;
const status = () => popover().querySelector<HTMLElement>('[role="status"]');
const isHighlighted = (anchor: string) =>
  byTour(anchor).classList.contains("driver-active-element");
const settle = () => vi.advanceTimersByTimeAsync(HIGHLIGHT_MS);

function press(key: string, target: Element) {
  target.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true }));
}

async function click(element: HTMLElement) {
  element.click();
  await settle();
}

/** Starts a tour with the real driver.js on its second step, which asks for a click on Graph. */
async function openGraphStep() {
  enterTourPage("build");
  startTour(
    "build",
    [
      tourStep("table", "Table", "Look."),
      waitsFor(
        tourStep("graph-tab", "Graph view", "Click Graph."),
        clickOn('[data-tour="graph-tab"]'),
        "map",
      ),
      tourStep("tree", "Tree", "Look."),
    ],
    undefined,
    1,
  );
  await settle();
}

describe("a step that lets the user explore", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resizes = [];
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
    document.body.innerHTML = `
      <div data-tour="table"></div>
      <div data-tour="map"><button data-tour="graph-tab">Graph</button><button id="node">Node</button></div>
      <div data-tour="tree"></div>`;
  });

  afterEach(() => {
    endTour();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("stays, highlights what the action shows and offers Next", async () => {
    await openGraphStep();
    expect(nextButton().style.display, "nothing to go on from yet").toBe("none");
    expect(status()).toBeNull();

    await click(byTour("graph-tab"));

    expect(title(), "the tour stays on the step").toBe("Graph view");
    expect(popover().textContent, "the step count stays").toContain("2 of 3");
    expect(isHighlighted("map"), "the graph is highlighted, not its tab").toBe(true);
    expect(nextButton().style.display).toBe("block");
    expect(status()?.textContent).toBe(EXPLORE_NOTE);
    expect(status()?.querySelector("span")?.style.visibility).toBe("visible");
  });

  it("moves on when the user clicks Next, however much they did before", async () => {
    await openGraphStep();
    await click(byTour("graph-tab"));
    await click(document.querySelector<HTMLElement>("#node")!);
    await click(byTour("graph-tab"));
    expect(title(), "doing it again changes nothing").toBe("Graph view");

    await click(nextButton());

    expect(title()).toBe("Tree");
    expect(
      resizes.map((item) => item.element),
      "only the new step's target is watched, not the explored area",
    ).toEqual([byTour("tree")]);
  });

  it("asks for the action again when the user goes back and returns", async () => {
    await openGraphStep();
    await click(byTour("graph-tab"));

    await click(backButton());
    expect(title()).toBe("Table");
    await click(nextButton());

    expect(title()).toBe("Graph view");
    expect(isHighlighted("graph-tab")).toBe(true);
    expect(nextButton().style.display).toBe("none");
  });

  it("leaves the focus on the page", async () => {
    await openGraphStep();
    byTour("graph-tab").focus();

    await click(byTour("graph-tab"));

    expect(document.activeElement, "the user goes on where they were").toBe(byTour("graph-tab"));
    expect(popover().inert, "the popover can take the focus again").toBe(false);
  });

  it("moves with the arrow keys from the popover, not from the page", async () => {
    await openGraphStep();
    const node = document.querySelector("#node")!;
    press("ArrowLeft", node);
    await settle();
    expect(title(), "the user works the page to do the action").toBe("Graph view");
    await click(byTour("graph-tab"));

    press("ArrowRight", node);
    press("ArrowLeft", node);
    await settle();
    expect(title(), "the user explores with the keyboard").toBe("Graph view");

    press("ArrowRight", nextButton());
    await settle();
    expect(title()).toBe("Tree");
  });

  it("finds the area again when the page renders it anew", async () => {
    await openGraphStep();
    await click(byTour("graph-tab"));
    const old = byTour("map");
    old.replaceWith(old.cloneNode(true));
    byTour("map").classList.remove("driver-active-element");

    resize(old);
    await settle();

    expect(title()).toBe("Graph view");
    expect(isHighlighted("map"), "the new element").toBe(true);
    expect(resizes.map((item) => item.element)).toEqual([byTour("map")]);
  });

  it("closes while the user explores", async () => {
    await openGraphStep();
    await click(byTour("graph-tab"));

    press("Escape", document.body);
    await settle();

    expect(popover()).toBeNull();
    expect(resizes, "nothing is watched any more").toHaveLength(0);
  });
});
