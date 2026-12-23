// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { GRID_POINTS, quantile, violinsOf } from "../violin";

describe("quantile", () => {
  it("interpolates between neighbours", () => {
    expect(quantile([0, 10], 0.5)).toBe(5);
    expect(quantile([1, 2, 3, 4], 0.25)).toBeCloseTo(1.75);
  });
});

describe("violinsOf", () => {
  const cheap = Array.from({ length: 50 }, (_, index) => 10 + (index % 5));
  const dear = Array.from({ length: 50 }, (_, index) => 80 + (index % 5));

  it("draws one violin per name with the widest reaching 1", () => {
    const chart = violinsOf([
      { name: "a", values: cheap },
      { name: "b", values: dear },
    ]);
    expect(chart.violins.map((violin) => violin.name)).toEqual(["a", "b"]);
    expect(Math.max(...chart.violins.flatMap((violin) => violin.density))).toBeCloseTo(1);
    expect(chart.grid).toHaveLength(GRID_POINTS);
  });

  it("puts the density of each violin where its values are", () => {
    const { grid, violins } = violinsOf([
      { name: "a", values: cheap },
      { name: "b", values: dear },
    ]);
    const peakAt = (density: number[]) => grid[density.indexOf(Math.max(...density))];
    expect(peakAt(violins[0].density)).toBeLessThan(30);
    expect(peakAt(violins[1].density)).toBeGreaterThan(60);
  });

  it("reports the median and the middle half", () => {
    const [violin] = violinsOf([{ name: "a", values: [1, 2, 3, 4, 5] }]).violins;
    expect([violin.lowerQuartile, violin.median, violin.upperQuartile]).toEqual([2, 3, 4]);
  });

  it("stops at a cap and counts the values above it", () => {
    const spikes = [...Array.from({ length: 199 }, () => 20), 3000];
    const chart = violinsOf([{ name: "a", values: spikes }]);
    expect(chart.cap, "a single spike does not stretch the axis").toBeLessThan(3000);
    expect(chart.above).toBe(1);
  });

  it("averages over every value of every violin", () => {
    expect(
      violinsOf([
        { name: "a", values: [10, 20] },
        { name: "b", values: [30, null] },
      ]).mean,
    ).toBe(20);
  });

  it("still draws a body when every value is the same", () => {
    const [violin] = violinsOf([{ name: "a", values: [7, 7, 7] }]).violins;
    expect(violin.density.every((value) => Number.isFinite(value))).toBe(true);
  });

  it("is empty without values", () => {
    expect(violinsOf([{ name: "a", values: [null] }]).violins).toEqual([]);
  });

  it("samples a nonzero interval when every price is the same", () => {
    const { grid, cap } = violinsOf([{ name: "flat", values: [50, 50, 50] }]);
    expect(grid[1], "grid steps apart").toBeGreaterThan(grid[0]);
    expect(cap, "the axis has an extent").toBeGreaterThan(grid[0]);
  });
});
