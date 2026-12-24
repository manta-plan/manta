// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { graphic } from "echarts";
import { ZOOM_HANDLE_HEIGHT, ZOOM_HANDLE_ICON, formatValue, timeZoom } from "../use-element-chart";

const colors = {
  text: "#a0b6ca",
  axisLine: "#2c4763",
  splitLine: "#16253a",
  tooltipBackground: "#0b1522",
  strongText: "#e6eef6",
};

describe("formatValue", () => {
  it("rounds to one decimal and groups thousands", () => {
    expect(formatValue(1234.56)).toBe("1,234.6");
    expect(formatValue(3)).toBe("3");
    expect(formatValue(-0.04)).toBe("-0");
  });

  it.each([
    0,
    -0,
    0.04,
    0.05,
    0.5,
    -0.5,
    1,
    -1,
    1.95,
    999.95,
    1234.56,
    -1234.56,
    1e6,
    123456789.987,
    1e21,
    Number.MAX_VALUE,
    NaN,
    Infinity,
    -Infinity,
  ])("prints %s as toLocaleString does with one decimal", (value) => {
    expect(formatValue(value), "the shared formatter prints what toLocaleString printed").toBe(
      value.toLocaleString(undefined, { maximumFractionDigits: 1 }),
    );
  });
});

describe("timeZoom", () => {
  it("has no slider for short series", () => {
    expect(timeZoom(colors, 48)).toEqual({ gridBottom: 8 });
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
