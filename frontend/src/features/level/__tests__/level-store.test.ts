// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, describe, expect, it } from "vitest";
import { SPLIT_HEIGHT_MAX, SPLIT_HEIGHT_MIN, useLevelStore } from "../level-store";

afterEach(() => {
  useLevelStore.getState().setSplitHeight(null);
});

describe("splitHeight", () => {
  it("is automatic until the user drags", () => {
    expect(useLevelStore.getState().splitHeight, "the split starts automatic").toBeNull();
  });

  it("goes back to automatic on null", () => {
    // Given a dragged height
    useLevelStore.getState().setSplitHeight(500);
    expect(useLevelStore.getState().splitHeight).toBe(500);
    // When it is reset
    useLevelStore.getState().setSplitHeight(null);
    // Then it is automatic again
    expect(useLevelStore.getState().splitHeight, "null resets to automatic").toBeNull();
  });

  it("clamps a number to the drag limits and rounds it", () => {
    const { setSplitHeight } = useLevelStore.getState();
    setSplitHeight(10);
    expect(useLevelStore.getState().splitHeight, "below the minimum").toBe(SPLIT_HEIGHT_MIN);
    setSplitHeight(5000);
    expect(useLevelStore.getState().splitHeight, "above the maximum").toBe(SPLIT_HEIGHT_MAX);
    setSplitHeight(431.6);
    expect(useLevelStore.getState().splitHeight, "inside the limits, rounded").toBe(432);
    expect([SPLIT_HEIGHT_MIN, SPLIT_HEIGHT_MAX], "the limits are 200 and 900").toEqual([200, 900]);
  });
});
