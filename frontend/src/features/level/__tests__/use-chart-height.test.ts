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
  tableHeight,
  useChartHeight,
  useTableHeight,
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

describe("tableHeight", () => {
  it("is the fallback without space", () => {
    expect(tableHeight(null, 260), "the body doesn't scroll, or isn't measured").toBe(260);
    expect(tableHeight(0, 260), "no room").toBe(260);
    expect(tableHeight(-50, 260), "a body shorter than the caption").toBe(260);
  });

  it("is the space less the table's margin, not scaled as a chart is", () => {
    expect(tableHeight(480, 260), "480 - 16").toBe(464);
    expect(tableHeight(480, 999), "the fallback plays no part with space").toBe(464);
  });

  it.each([MIN_PLOT, MIN_PLOT + 1, 176, 177, 300, 775, 2000])(
    "never exceeds a space of %i that holds MIN_PLOT",
    (space) => {
      expect(tableHeight(space, 260)).toBeLessThanOrEqual(space);
    },
  );

  it("stops at MIN_PLOT", () => {
    expect(tableHeight(MIN_PLOT + 16, 260), "the smallest space above the floor").toBe(MIN_PLOT);
    expect(tableHeight(100, 260), "a space below the floor").toBe(MIN_PLOT);
    expect(tableHeight(1, 260)).toBe(MIN_PLOT);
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

function TableProbe({ height }: { height: number }) {
  return createElement("output", null, useTableHeight(height));
}

/** The height a probe's hook gives on its first render, on the page (`space` from the provider) or in the dialog. */
function probedHeight(
  probe: typeof Probe,
  height: number,
  space: number | null,
  inDialog: boolean,
) {
  const html = renderToString(
    createElement(
      InFullscreen.Provider,
      { value: inDialog },
      createElement(ChartSpaceContext.Provider, { value: space }, createElement(probe, { height })),
    ),
  );
  return Number(/<output>(\d+)<\/output>/.exec(html)?.[1]);
}

const shownHeight = (height: number, space: number | null, inDialog: boolean) =>
  probedHeight(Probe, height, space, inDialog);

const shownTableHeight = (fallback: number, space: number | null, inDialog: boolean) =>
  probedHeight(TableProbe, fallback, space, inDialog);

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

describe("useTableHeight", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { innerHeight: 1000 });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps the fallback on the page before the body is measured", () => {
    expect(shownTableHeight(260, null, false)).toBe(260);
  });

  it("takes the provider's space on the page, less the margin", () => {
    expect(shownTableHeight(260, 480, false), "480 - 16, where a chart of 260 would get 520").toBe(
      464,
    );
    expect(shownTableHeight(260, 100, false), "the floor").toBe(MIN_PLOT);
  });

  it("takes the dialog's space in full screen, whatever the page's", () => {
    expect(shownTableHeight(260, 480, true), "1000 * 0.92 - 150 - 16").toBe(754);
    expect(shownTableHeight(260, null, true)).toBe(754);
  });
});
