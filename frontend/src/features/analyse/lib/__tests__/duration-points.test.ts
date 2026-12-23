// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { CURVE_ENDS, CURVE_STEP, durationPoints } from "../duration-points";

describe("the points of a duration curve", () => {
  it.each([
    ["no value", [null], []],
    ["one value", [5, null], [[0, 5]]],
    [
      "numbers, not texts, and the gaps left out",
      [9, null, -1, 10],
      [
        [0, 10],
        [50, 9],
        [100, -1],
      ],
    ],
  ])("sorts %s", (_name, values, points) => {
    expect(durationPoints(values)).toEqual(points);
  });

  it("keeps both ends whole and thins the middle, each value at its own share", () => {
    const last = 8735;
    const points = durationPoints(Array.from({ length: last + 1 }, (_, index) => index));
    const ranks = points.map(([, value]) => last - value);

    expect(points.length).toBeLessThan(2 * CURVE_ENDS + last / CURVE_STEP);
    expect(ranks.slice(0, CURVE_ENDS)).toEqual(Array.from({ length: CURVE_ENDS }, (_, i) => i));
    expect(ranks.slice(-CURVE_ENDS)[0], "the lowest values").toBe(last - CURVE_ENDS + 1);
    expect(ranks.at(-1)).toBe(last);
    expect(Math.max(...ranks.slice(1).map((rank, i) => rank - ranks[i]))).toBe(CURVE_STEP);
    for (const [share, value] of points) expect(share).toBeCloseTo((100 * (last - value)) / last);
  });

  it("keeps both sides of a sudden drop", () => {
    const values = Array.from({ length: 1000 }, (_, index) => (index < 505 ? 3000 : 50));
    const points = durationPoints(values);

    expect(points).toContainEqual([(100 * 504) / 999, 3000]);
    expect(points).toContainEqual([(100 * 505) / 999, 50]);
  });
});
