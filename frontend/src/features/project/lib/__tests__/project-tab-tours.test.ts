// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DriveStep } from "driver.js";

const { startTour } = vi.hoisted(() => ({
  startTour: vi.fn<(page: string, steps: DriveStep[], onStarted?: () => void) => void>(),
}));

vi.mock("driver.js", () => ({ driver: vi.fn() }));
vi.mock("../../store/project-store", () => ({ useProjectStore: {} }));
vi.mock("../../../tours/tour-runner", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../tours/tour-runner")>()),
  startTour,
}));

import { startProjectTabTour } from "../project-tab-tours";

describe("startProjectTabTour", () => {
  beforeEach(() => startTour.mockClear());

  it("shows the same Inspect tour on the first visit as from the tour button", () => {
    const markSeen = vi.fn();

    startProjectTabTour("inspect", markSeen);
    startProjectTabTour("inspect");

    const [firstVisit, button] = startTour.mock.calls;
    expect(firstVisit[0]).toBe("inspect");
    expect(firstVisit[1].map((step) => step.popover?.title)).toEqual(
      button[1].map((step) => step.popover?.title),
    );
    expect(firstVisit[2], "the first visit is marked seen once the tour starts").toBe(markSeen);
    expect(button[2], "the tour button marks nothing").toBeUndefined();
  });
});
