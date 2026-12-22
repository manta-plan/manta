// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { graphic } from "echarts";
import { ZOOM_HANDLE_HEIGHT, ZOOM_HANDLE_ICON, timeWindow, timeZoom } from "./use-element-chart";

const colors = {
  text: "#a0b6ca",
  axisLine: "#2c4763",
  splitLine: "#16253a",
  tooltipBackground: "#0b1522",
  strongText: "#e6eef6",
};

describe("timeWindow", () => {
  it("zooms around the current center and restores the entire span", () => {
    expect(timeWindow(20, 60, "in")).toEqual({ start: 30, end: 50 });
    expect(timeWindow(30, 50, "out")).toEqual({ start: 20, end: 60 });
    expect(timeWindow(15, 20, "reset")).toEqual({ start: 0, end: 100 });
  });
  it("widens near either edge without going outside the series", () => {
    expect(timeWindow(0, 15, "out")).toEqual({ start: 0, end: 30 });
    expect(timeWindow(75, 100, "out")).toEqual({ start: 50, end: 100 });
    expect(timeWindow(10, 90, "out")).toEqual({ start: 0, end: 100 });
  });
});

describe("timeZoom", () => {
  it("has no slider for short series", () => {
    expect(timeZoom(colors, 1)).toEqual({ gridBottom: 8 });
    expect(timeZoom(colors, 48)).toMatchObject({
      gridBottom: 8,
      dataZoom: [{ type: "inside", zoomOnMouseWheel: "ctrl" }],
    });
  });

  it("gives long series a slider with large handles and a hover state", () => {
    const { dataZoom, gridBottom } = timeZoom(colors, 49);
    const slider = (dataZoom as Record<string, unknown>[])[1];
    expect(slider).toMatchObject({
      type: "slider",
      handleIcon: ZOOM_HANDLE_ICON,
      handleSize: ZOOM_HANDLE_HEIGHT,
      emphasis: { handleStyle: { color: "#5699ff" } },
    });
    // The plot leaves room for the taller slider.
    expect(gridBottom).toBeGreaterThanOrEqual(ZOOM_HANDLE_HEIGHT + 6);
  });

  it("grabs a handle in a 28x40 box, wider than the drawn grip", () => {
    // echarts fits the icon to the handle's height, keeping its aspect, and
    // hit-tests a handle by its bounding box (rectHover).
    const square = { x: 0, y: 0, width: ZOOM_HANDLE_HEIGHT, height: ZOOM_HANDLE_HEIGHT };
    const box = graphic
      .makePath(ZOOM_HANDLE_ICON.slice("path://".length), {}, square, "center")
      .getBoundingRect();
    expect(box.height).toBeCloseTo(40);
    expect(box.width).toBeCloseTo(28);
  });
});
