// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ChartSpaceContext,
  MIN_DRAWER,
  MIN_PLOT,
  PLOT_CHROME,
  bodySpace,
  fittedHeight,
  useChartHeight,
} from "../chart/use-chart-height";
import { InFullscreen } from "../fullscreen/fullscreen-context";

describe("fittedHeight", () => {
  it("keeps the height without space", () => {
    expect(fittedHeight(240, null), "no provider").toBe(240);
    expect(fittedHeight(240, 0), "no room").toBe(240);
    expect(fittedHeight(240, -50), "a body shorter than the caption").toBe(240);
  });

  it("grows every height in proportion to the space", () => {
    expect(fittedHeight(240, 480), "a full-size chart takes the whole space").toBe(480);
    expect(fittedHeight(170, 480), "a smaller chart grows by the same factor").toBe(340);
    expect(fittedHeight(220, 300), "rounded to a whole pixel").toBe(275);
  });

  it("shrinks a full-size chart to the space", () => {
    expect(fittedHeight(240, 200)).toBe(200);
  });

  it("stops at MIN_PLOT and its proportion", () => {
    expect(fittedHeight(240, 100), "a full-size chart").toBe(MIN_PLOT);
    expect(fittedHeight(170, 100), "170 * 160 / 240").toBe(113);
  });
});

describe("bodySpace", () => {
  it("is the scrolling body's height less the caption", () => {
    expect(bodySpace(400, "auto")).toBe(400 - PLOT_CHROME);
  });

  it("is none when the body doesn't scroll, as its height is then its content's", () => {
    expect(bodySpace(400, "visible")).toBeNull();
  });
});

describe("MIN_DRAWER", () => {
  it("holds the drawer's chrome and a MIN_PLOT chart", () => {
    expect(MIN_DRAWER, "border, bar, plot, caption, hint, pb-2").toBeGreaterThanOrEqual(
      1 + 44 + MIN_PLOT + PLOT_CHROME + 20.5 + 8,
    );
  });
});

function Probe({ height }: { height: number }) {
  return createElement("output", null, useChartHeight(height));
}

/** The height `useChartHeight` gives on its first render, on the page (`space` from the provider) or in the dialog. */
function shownHeight(height: number, space: number | null, inDialog: boolean) {
  const html = renderToString(
    createElement(
      InFullscreen.Provider,
      { value: inDialog },
      createElement(ChartSpaceContext.Provider, { value: space }, createElement(Probe, { height })),
    ),
  );
  return Number(/<output>(\d+)<\/output>/.exec(html)?.[1]);
}

describe("useChartHeight", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { innerHeight: 1000 });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps the height on the page before the body is measured", () => {
    expect(shownHeight(240, null, false)).toBe(240);
  });

  it("fits the provider's space on the page", () => {
    expect(shownHeight(240, 480, false), "grown").toBe(480);
    expect(shownHeight(240, 200, false), "shrunk").toBe(200);
    expect(shownHeight(170, 480, false), "in proportion").toBe(340);
  });

  it("fits the dialog's space in full screen, whatever the page's", () => {
    expect(shownHeight(240, 480, true), "1000 * 0.92 - 150 = 770").toBe(770);
    expect(shownHeight(240, null, true)).toBe(770);
  });
});
