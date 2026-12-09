// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DriveStep } from "driver.js";

const { startTour } = vi.hoisted(() => ({
  startTour:
    vi.fn<(page: string, steps: DriveStep[], onStarted?: () => void, firstStep?: number) => void>(),
}));

vi.mock("driver.js", () => ({ driver: vi.fn() }));
vi.mock("../../tours/tour-runner", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../tours/tour-runner")>()),
  startTour,
}));

import { cancelDraftTour, continueDraftTour, startRunWorkspaceTour } from "./workspace-tours";

const RUN_TITLES = ["Run", "Create a Run", "Configure your analysis", "Run and logs"];

function titles(steps: DriveStep[]) {
  return steps.map((step) => step.popover?.title);
}

function stubOpenDraft(isOpen: boolean) {
  vi.stubGlobal("document", { querySelector: () => (isOpen ? {} : null) });
}

function chooseAPlaybook(create: DriveStep) {
  const destroy = vi.fn();
  create.popover?.onNextClick?.(undefined, create, { driver: { destroy } } as never);
  return destroy;
}

describe("Run tour", () => {
  beforeEach(() => {
    startTour.mockClear();
    cancelDraftTour();
  });

  afterEach(() => vi.unstubAllGlobals());

  it("runs straight through its four steps when a draft is open", () => {
    stubOpenDraft(true);

    startRunWorkspaceTour();

    const [page, steps] = startTour.mock.calls[0];
    expect(page).toBe("run");
    expect(titles(steps), "the script's four steps, in order").toEqual(RUN_TITLES);
    expect(steps[1].popover?.onNextClick, "nothing to wait for").toBeUndefined();
  });

  it("counts all four steps with no draft open, and pauses for the user to choose a playbook", () => {
    stubOpenDraft(false);

    startRunWorkspaceTour();

    const [, steps] = startTour.mock.calls[0];
    expect(titles(steps), "the count reads 1 of 4, not 1 of 2").toEqual(RUN_TITLES);
    expect(steps[1].popover?.nextBtnText).toBe("Choose playbook");
    expect(chooseAPlaybook(steps[1]), "the popover gets out of the user's way").toHaveBeenCalled();
  });

  it("resumes at the third step once the draft opens", () => {
    stubOpenDraft(false);
    startRunWorkspaceTour();
    chooseAPlaybook(startTour.mock.calls[0][1][1]);

    continueDraftTour();

    const [page, steps, , firstStep] = startTour.mock.calls[1];
    expect(page).toBe("run");
    expect(titles(steps)).toEqual(RUN_TITLES);
    expect(firstStep, "3 of 4, not a second tour from 1").toBe(2);
    expect(steps[1].popover?.onNextClick, "Back to Create a Run does not pause again").toBe(
      undefined,
    );
  });

  it("does not resume a tour the user closed", () => {
    stubOpenDraft(false);
    startRunWorkspaceTour();

    continueDraftTour();

    expect(startTour, "opening a draft later starts nothing").toHaveBeenCalledOnce();
  });

  it("resumes only once", () => {
    stubOpenDraft(false);
    startRunWorkspaceTour();
    chooseAPlaybook(startTour.mock.calls[0][1][1]);

    continueDraftTour();
    continueDraftTour();

    expect(startTour).toHaveBeenCalledTimes(2);
  });
});
