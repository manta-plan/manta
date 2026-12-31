// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { driver, type Driver, type DriveStep, type PopoverDOM } from "driver.js";
import { flushSync } from "react-dom";

export const TOUR_PAGES = ["home", "project", "build", "run", "inspect", "analyse"] as const;

export type TourPage = (typeof TOUR_PAGES)[number];

/**
 * Something the user does that a tour step waits for. Called when the step opens, it calls
 * `done` once the user has done it, and returns what stops listening. Calling `done` before
 * returning says the action is done already.
 */
export type TourAction = (done: () => void) => () => void;

/** How long the step after a waiting one waits for its target, which the action often renders. */
export const ACTION_SETTLE_MS = 2000;

const POPOVER_CLASS = "manta-driver-popover";
/** On a centred step's popover: `centred` sets it, `index.css` places it. */
export const CENTRED_POPOVER_CLASS = "manta-driver-popover-centred";
const EXPLORE_NOTE_CLASS = "manta-driver-popover-note";
export const EXPLORE_NOTE = "Explore as long as you like. Click Next to continue.";

let currentPage: TourPage | null = null;
let scheduled: { page: TourPage; frame: number } | null = null;
let running: { page: TourPage; tour: Driver } | null = null;
let stopWaiting: (() => void) | null = null;
let targetSize: ResizeObserver | null = null;
const waitingSteps = new WeakSet<DriveStep>();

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
  stopWaitingForAction();
  const tour = running?.tour;
  running = null;
  tour?.destroy();
}

function stopWaitingForAction() {
  const stop = stopWaiting;
  stopWaiting = null;
  stop?.();
}

function isTextField(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.matches("input, textarea, select"))
  );
}

/** Whether a key press went to something on the page, not to the tour's popover or to nothing at all. */
function isOnPage(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target !== document.body &&
    target.closest(`.${POPOVER_CLASS}`) === null
  );
}

/**
 * Keeps the arrow keys from moving the tour while they move the caret in a field or, on a step
 * that has the user act or explore, while they work the page: the tree or a list, say.
 */
function keepArrowKeysOnPage(event: KeyboardEvent) {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  if (isTextField(event.target) || (stopWaiting !== null && isOnPage(event.target)))
    event.stopPropagation();
}

/** The gap between a target and its highlight, where the window has room for it. */
const HIGHLIGHT_PADDING = 6;
/** How far inside the window the highlight stays, so its outline shows on every side. */
const HIGHLIGHT_INSET = 2;

/**
 * Pads the highlight of `element` as far as the window has room. A panel at the window's edge gets
 * its outline just inside itself, rather than over its neighbours and cut off by the window.
 */
function fitHighlight(tour: Driver, element: Element) {
  const { left, top, right, bottom } = element.getBoundingClientRect();
  const room = Math.min(left, top, window.innerWidth - right, window.innerHeight - bottom);
  const stagePadding = Math.min(HIGHLIGHT_PADDING, Math.max(room, 0) - HIGHLIGHT_INSET);
  tour.setConfig({ ...tour.getConfig(), stagePadding });
}

/** `step`, with its highlight fitted once its own hook, or else the tour's, has run. */
function fitted(step: DriveStep): DriveStep {
  return {
    ...step,
    onHighlightStarted: (element, active, opts) => {
      stopFollowingTarget();
      (step.onHighlightStarted ?? stopWaitingForAction)(element, active, opts);
      if (element) fitHighlight(opts.driver, element);
    },
  };
}

/**
 * Moves the highlight and the popover along when the target changes size, as driver.js does so
 * only when the window does. A target that is gone or hidden has no size, and leaves them in place,
 * unless `onGone` says what to do once it has left the page.
 */
function followTarget(tour: Driver, element: Element, onGone?: () => void) {
  stopFollowingTarget();
  targetSize = new ResizeObserver(() => {
    if (onGone && !element.isConnected) {
      onGone();
      return;
    }
    if (element.getBoundingClientRect().width === 0) return;
    fitHighlight(tour, element);
    tour.refresh();
  });
  targetSize.observe(element);
}

function stopFollowingTarget() {
  targetSize?.disconnect();
  targetSize = null;
}

/** Gives a step that follows a waiting one time for its target to render. */
function settleAfterWaits(steps: DriveStep[]): DriveStep[] {
  return steps.map((step, index) =>
    index > 0 && waitingSteps.has(steps[index - 1]) && step.waitForElement === undefined
      ? { ...step, waitForElement: ACTION_SETTLE_MS }
      : step,
  );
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
      overlayColor: "rgb(5 7 11 / 35%)",
      overlayOpacity: 1,
      stagePadding: HIGHLIGHT_PADDING,
      stageRadius: 4,
      showProgress: true,
      progressText: "{{current}} of {{total}}",
      nextBtnText: "Next",
      prevBtnText: "Back",
      doneBtnText: "Done",
      popoverClass: POPOVER_CLASS,
      steps: settleAfterWaits(steps).map(fitted),
      onHighlighted: (element) => element && followTarget(tour, element),
      onDestroyed: () => {
        stopWaitingForAction();
        window.removeEventListener("keyup", keepArrowKeysOnPage, true);
        if (running?.tour === tour) running = null;
        stopFollowingTarget();
      },
    });
    running = { page, tour };
    window.addEventListener("keyup", keepArrowKeysOnPage, true);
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

/**
 * `step` with a wider popover in the centre of the window; its target stays highlighted. The
 * class centres it, as driver.js itself only centres a step without a target.
 */
export function centred(step: DriveStep): DriveStep {
  return {
    ...step,
    popover: {
      ...step.popover,
      popoverClass: `${POPOVER_CLASS} ${CENTRED_POPOVER_CLASS}`,
    },
  };
}

/**
 * `step`, calling `prepare` as it opens, to bring its target on screen. What `prepare` changes
 * renders at once, as driver.js then measures the target to place the popover. A step's own hook
 * replaces the tour's, so this also stops the wait of the step before, as the tour's does.
 */
export function preparedBy(step: DriveStep, prepare: () => void): DriveStep {
  return {
    ...step,
    onHighlightStarted: (element, active, opts) => {
      stopWaitingForAction();
      flushSync(prepare);
      step.onHighlightStarted?.(element, active, opts);
    },
  };
}

/** Leaves the focus on the page as the popover opens, as driver.js moves it to the popover's first button. */
function keepFocusOnPage({ wrapper }: PopoverDOM) {
  wrapper.inert = true;
  queueMicrotask(() => {
    wrapper.inert = false;
  });
}

/**
 * Adds the line that says the user can go on, and returns what shows it. The line has its space
 * from the start, so the popover does not move, and screen readers announce it as it shows.
 */
function addExploreNote({ footer }: PopoverDOM): () => void {
  const note = document.createElement("p");
  note.className = EXPLORE_NOTE_CLASS;
  note.setAttribute("role", "status");
  const text = document.createElement("span");
  text.textContent = EXPLORE_NOTE;
  text.style.visibility = "hidden";
  note.append(text);
  footer.before(note);
  return () => {
    text.style.visibility = "visible";
  };
}

/**
 * Keeps `tour` on its step for the user to explore the element with the `data-tour` anchor
 * `area`: highlights it and shows Next. The highlight follows the area's size, and finds the area
 * again when the page renders it anew.
 */
function exploreArea(tour: Driver, area: string) {
  const step = tour.getActiveStep();
  if (!step) return;
  let showNote = () => {};
  tour.highlight(
    fitted({
      ...step,
      element: `[data-tour="${area}"]`,
      popover: {
        ...step.popover,
        showButtons: ["next", "previous", "close"],
        onPopoverRender: (popover) => {
          keepFocusOnPage(popover);
          showNote = addExploreNote(popover);
        },
      },
      onHighlightStarted: stopWaitingForAction,
      onHighlighted: (element) => {
        showNote();
        if (element) followTarget(tour, element, () => exploreArea(tour, area));
        stopWaiting = stopFollowingTarget;
      },
    }),
  );
}

/**
 * `step`, continuing only once the user has done `action`: its Next button is hidden until then.
 *
 * Without `area`, the tour moves on by itself when the action happens. That is for an action that
 * opens or closes what the next step is about: a dialog, a list, a run.
 *
 * With `area`, the `data-tour` anchor of what the action shows, the tour stays: it highlights the
 * area and shows Next, so the user explores it and moves on when they ask to. That is for an
 * action whose outcome no later step explains.
 *
 * When the action is done already as the step opens (the user came Back to it, say), Next shows at
 * once. The step after it waits up to `ACTION_SETTLE_MS` for its target. Leaving the step, ending
 * the tour or leaving the page stops listening.
 *
 * ```ts
 * waitsFor(tourStep("graph-tab", "Graph", "Click Graph."), clickOn('[data-tour="graph-tab"]'), "map")
 * ```
 */
export function waitsFor(step: DriveStep, action: TourAction, area?: string): DriveStep {
  let isDoneOnOpen = false;
  const waiting: DriveStep = {
    ...step,
    popover: {
      ...step.popover,
      showButtons: ["previous", "close"],
      onPopoverRender: (popover, opts) => {
        if (isDoneOnOpen) popover.nextButton.style.display = "block";
        step.popover?.onPopoverRender?.(popover, opts);
      },
    },
    onHighlightStarted: (element, active, opts) => {
      stopWaitingForAction();
      step.onHighlightStarted?.(element, active, opts);
      const { driver: tour, index } = opts;
      let isOpening = true;
      let isDone = false;
      isDoneOnOpen = false;
      const stop = action(() => {
        if (isDone) return;
        isDone = true;
        if (isOpening) {
          isDoneOnOpen = true;
          return;
        }
        stopWaitingForAction();
        // After the click or change that did it has rendered, so the next target is there.
        window.setTimeout(() => {
          if (!tour.isActive() || tour.getActiveIndex() !== index) return;
          if (area === undefined) tour.moveNext();
          else exploreArea(tour, area);
        }, 0);
      });
      isOpening = false;
      if (isDone) stop();
      else stopWaiting = stop;
    },
  };
  waitingSteps.add(waiting);
  return waiting;
}

/** The user clicks an element matching `selector`, or something inside one. */
export function clickOn(selector: string): TourAction {
  return (done) => {
    const onClick = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest(selector)) done();
    };
    // Capture, as some targets stop the click from bubbling.
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  };
}

/** `check` holds: tested as the step opens and on every change to the page. */
export function whenTrue(check: () => boolean): TourAction {
  return (done) => {
    if (check()) {
      done();
      return () => {};
    }
    const observer = new MutationObserver(() => {
      if (check()) done();
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
    return () => observer.disconnect();
  };
}
