// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DriveStep } from "driver.js";

const { startTour } = vi.hoisted(() => ({
  startTour: vi.fn<(page: string, steps: DriveStep[], onStarted?: () => void) => void>(),
}));

vi.mock("driver.js", () => ({ driver: vi.fn() }));
vi.mock("../../../tours/tour-runner", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../tours/tour-runner")>()),
  startTour,
}));

import { CENTRED_POPOVER_CLASS } from "../../../tours/tour-runner";
import { startHomeTour } from "../tours";

function stubExampleProject(isListed: boolean) {
  vi.stubGlobal("document", { querySelector: () => (isListed ? {} : null) });
}

function homeSteps() {
  startHomeTour();
  const [page, steps] = startTour.mock.calls[0];
  expect(page).toBe("home");
  return steps;
}

describe("Home tour", () => {
  beforeEach(() => startTour.mockClear());

  afterEach(() => vi.unstubAllGlobals());

  it("walks through the home screen, the header buttons, then the example project", () => {
    stubExampleProject(true);

    const steps = homeSteps();

    expect(steps.map((step) => [step.element, step.popover?.title])).toEqual([
      ['[data-tour="home-main"]', "Your home screen"],
      ['[data-tour="home-nav"]', "Navigation panel"],
      ['[data-tour="home-tour"]', "Tour"],
      ['[data-tour="home-feedback"]', "Feedback"],
      ['[data-tour="home-rai"]', "Rai, the AI assistant"],
      ['[data-tour="example-project"]', "Projects"],
    ]);
  });

  it("opens in the centre of the window, then points at each part", () => {
    stubExampleProject(true);

    const [first, ...others] = homeSteps().map((step) => step.popover?.popoverClass);

    expect(first, "the first message is centred").toContain(CENTRED_POPOVER_CLASS);
    expect(others.every((popoverClass) => popoverClass === undefined)).toBe(true);
  });

  it("ends at Projects in the navigation when there is no example project", () => {
    stubExampleProject(false);

    const steps = homeSteps();

    expect(steps, "still six steps").toHaveLength(6);
    expect(steps[5].element).toBe('[data-tour="home-nav-projects"]');
  });
});
