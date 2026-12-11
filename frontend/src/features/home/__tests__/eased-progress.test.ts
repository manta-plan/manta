// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { easedProgress } from "../lib/eased-progress";

describe("easedProgress", () => {
  it("starts at zero and only rises", () => {
    expect(easedProgress(0)).toBe(0);
    expect(easedProgress(10)).toBeGreaterThan(easedProgress(5));
  });

  it("never reaches 100 however long the wait", () => {
    expect(easedProgress(100_000), "only completion may finish the bar").toBeLessThan(100);
  });

  it("slows down", () => {
    expect(easedProgress(20) - easedProgress(10), "later ticks add less").toBeLessThan(
      easedProgress(10) - easedProgress(0),
    );
  });
});
