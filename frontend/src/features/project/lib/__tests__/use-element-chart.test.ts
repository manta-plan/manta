// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { graphic } from "echarts";
import {
  ZOOM_HANDLE_HEIGHT,
  ZOOM_HANDLE_ICON,
  formatValue,
  timeWindow,
  timeZoom,
} from "../use-element-chart";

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

describe("timeWindow", () => {
  const times = Array.from({ length: 101 }, (_, i) => i);

  it.each([5, 48, 49, 168])(
    "keeps three intervals visible without drifting for %i snapshots",
    (count) => {
      const hourly = Array.from({ length: count }, (_, i) => Date.UTC(2050, 0, 1, i));
      let range = { start: 0, end: 100 };
      for (let i = 0; i < 10; i++) range = timeWindow(range.start, range.end, "in", hourly);
      expect(range.end - range.start).toBeCloseTo(300 / (count - 1));
      expect(range.start + range.end).toBeCloseTo(100);
      expect(timeWindow(range.start, range.end, "in", hourly)).toEqual(range);
      const controls = timeZoom(colors, hourly).dataZoom;
      expect(controls).toHaveLength(count > 48 ? 2 : 1);
      for (const control of Object.values(controls!))
        expect(control.minSpan).toBeCloseTo(range.end - range.start);
    },
  );

  it("zooms onto snapshots when the center falls between two distant weeks", () => {
    const weeks = [0, 6].flatMap((month) =>
      Array.from({ length: 168 }, (_, hour) => Date.UTC(2050, month, 1, hour)),
    );
    let range = { start: 0, end: 100 };
    for (let i = 0; i < 10; i++) {
      range = timeWindow(range.start, range.end, "in", weeks);
      const positions = weeks.map(
        (time) => (100 * (time - weeks[0])) / (weeks[weeks.length - 1] - weeks[0]),
      );
      expect(positions.filter((x) => x >= range.start && x <= range.end).length).toBeGreaterThan(1);
    }
  });

  it("zooms around the current center and restores the entire span", () => {
    expect(timeWindow(20, 60, "in", times)).toEqual({ start: 30, end: 50 });
    expect(timeWindow(30, 50, "out", times)).toEqual({ start: 20, end: 60 });
    expect(timeWindow(15, 20, "reset", times)).toEqual({ start: 0, end: 100 });
  });
  it("widens near either edge without going outside the series", () => {
    expect(timeWindow(0, 15, "out", times)).toEqual({ start: 0, end: 30 });
    expect(timeWindow(75, 100, "out", times)).toEqual({ start: 50, end: 100 });
    expect(timeWindow(10, 90, "out", times)).toEqual({ start: 0, end: 100 });
  });
});

describe("timeZoom", () => {
  it.each([[1], [1, 2, 3, 4], [2, 2, 2, 2, 2], Array(49).fill(2)].map((times) => ({ times })))(
    "keeps the full range when zoom is unavailable ($times)",
    ({ times }) => {
      expect(timeWindow(20, 70, "in", times)).toEqual({ start: 0, end: 100 });
      expect(timeWindow(20, 70, "out", times)).toEqual({ start: 0, end: 100 });
      expect(timeZoom(colors, times)).toEqual({ gridBottom: 8 });
    },
  );

  it("keeps points outside the window on short series without a slider", () => {
    expect(
      timeZoom(
        colors,
        Array.from({ length: 48 }, (_, i) => i),
      ),
    ).toEqual({
      gridBottom: 8,
      dataZoom: [
        expect.objectContaining({ type: "inside", zoomOnMouseWheel: "ctrl", filterMode: "none" }),
      ],
    });
  });

  it("gives long series a slider with large handles and a hover state", () => {
    const { dataZoom, gridBottom } = timeZoom(
      colors,
      Array.from({ length: 49 }, (_, i) => i),
    );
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
