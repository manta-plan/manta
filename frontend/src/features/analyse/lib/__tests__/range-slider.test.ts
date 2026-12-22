// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import {
  fractionOf,
  moveHandle,
  nearestHandle,
  valueAfterKey,
  valueAtFraction,
} from "../range-slider";

const bounds = { min: 1, max: 366, step: 1, pageStep: 30 };

describe("valueAtFraction", () => {
  it("maps the ends of the track to the ends of the range", () => {
    expect(valueAtFraction(0, 1, 366)).toBe(1);
    expect(valueAtFraction(1, 1, 366)).toBe(366);
  });

  it("snaps to the step and stays inside the range", () => {
    expect(valueAtFraction(0.5, 0, 100, 10)).toBe(50);
    expect(valueAtFraction(0.52, 0, 100, 10)).toBe(50);
    expect(valueAtFraction(-3, 1, 366)).toBe(1);
    expect(valueAtFraction(7, 1, 366)).toBe(366);
  });
});

describe("fractionOf", () => {
  it("places a value along the track", () => {
    expect(fractionOf(1, 1, 366)).toBe(0);
    expect(fractionOf(366, 1, 366)).toBe(1);
    expect(fractionOf(183.5, 1, 366)).toBeCloseTo(0.5);
  });

  it("puts a track with no length at its start", () => {
    expect(fractionOf(5, 5, 5)).toBe(0);
  });
});

describe("nearestHandle", () => {
  it("picks the nearer handle", () => {
    expect(nearestHandle([10, 50], 20)).toBe(0);
    expect(nearestHandle([10, 50], 40)).toBe(1);
  });

  it("picks the last handle past the range and the first before it", () => {
    expect(nearestHandle([10, 50], 90)).toBe(1);
    expect(nearestHandle([10, 50], 1)).toBe(0);
  });
});

describe("moveHandle", () => {
  it("moves one handle and leaves the other", () => {
    expect(moveHandle([10, 50], 0, 20)).toEqual([20, 50]);
    expect(moveHandle([10, 50], 1, 80)).toEqual([10, 80]);
  });

  it("stops a handle where it meets the other", () => {
    expect(moveHandle([10, 50], 0, 70)).toEqual([50, 50]);
    expect(moveHandle([10, 50], 1, 3)).toEqual([10, 10]);
  });
});

describe("valueAfterKey", () => {
  it("steps with the arrow keys", () => {
    expect(valueAfterKey("ArrowRight", 10, bounds)).toBe(11);
    expect(valueAfterKey("ArrowUp", 10, bounds)).toBe(11);
    expect(valueAfterKey("ArrowLeft", 10, bounds)).toBe(9);
    expect(valueAfterKey("ArrowDown", 10, bounds)).toBe(9);
  });

  it("takes a larger step with Page Up and Page Down", () => {
    expect(valueAfterKey("PageUp", 10, bounds)).toBe(40);
    expect(valueAfterKey("PageDown", 100, bounds)).toBe(70);
  });

  it("goes to the ends with Home and End", () => {
    expect(valueAfterKey("Home", 10, bounds)).toBe(1);
    expect(valueAfterKey("End", 10, bounds)).toBe(366);
  });

  it("stays inside the range", () => {
    expect(valueAfterKey("ArrowLeft", 1, bounds)).toBe(1);
    expect(valueAfterKey("PageUp", 360, bounds)).toBe(366);
  });

  it("leaves other keys alone", () => {
    expect(valueAfterKey("Tab", 10, bounds)).toBeNull();
    expect(valueAfterKey("a", 10, bounds)).toBeNull();
  });
});
