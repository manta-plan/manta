// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { driver, type Driver, type DriveStep } from "driver.js";

export const TOUR_PAGES = ["home", "project", "build", "run", "inspect", "analyse"] as const;

export type TourPage = (typeof TOUR_PAGES)[number];

let currentPage: TourPage | null = null;
let scheduled: { page: TourPage; frame: number } | null = null;
let running: { page: TourPage; tour: Driver } | null = null;

/** Marks `page` as the one on screen, so tours scheduled for another page do not start. */
export function enterTourPage(page: TourPage) {
  if (scheduled && scheduled.page !== page) endTour();
  currentPage = page;
}

/** Ends the tour of `page` when the user moves to another page, as a tour's targets go with it. */
export function leaveTourPage(page: TourPage) {
  if (currentPage === page) currentPage = null;
  if (running?.page === page) endTour();
}

export function isTourRunning(): boolean {
  return scheduled !== null || running !== null;
}

export function endTour() {
  if (scheduled) window.cancelAnimationFrame(scheduled.frame);
  scheduled = null;
  const tour = running?.tour;
  running = null;
  tour?.destroy();
}

/**
 * Starts the tour of `page` on the next frame, once the page has rendered, ending any other
 * tour first so two never overlap. Skipped when the user has left `page` by then. A tour that
 * paused for the user to act resumes at `firstStep`, so its step count carries on.
 */
export function startTour(
  page: TourPage,
  steps: DriveStep[],
  onStarted?: () => void,
  firstStep = 0,
) {
  endTour();
  const frame = window.requestAnimationFrame(() => {
    scheduled = null;
    if (currentPage !== page) return;
    const tour = driver({
      animate: true,
      overlayColor: "#05070b",
      overlayOpacity: 0.25,
      stagePadding: 6,
      stageRadius: 4,
      showProgress: true,
      progressText: "{{current}} of {{total}}",
      nextBtnText: "Next",
      prevBtnText: "Back",
      doneBtnText: "Done",
      popoverClass: "manta-driver-popover",
      steps,
      onDestroyed: () => {
        if (running?.tour === tour) running = null;
      },
    });
    running = { page, tour };
    tour.drive(firstStep);
    onStarted?.();
  });
  scheduled = { page, frame };
}

export function tourStep(anchor: string | null, title: string, description: string): DriveStep {
  return {
    element: anchor ? `[data-tour="${anchor}"]` : undefined,
    popover: { title, description },
  };
}
