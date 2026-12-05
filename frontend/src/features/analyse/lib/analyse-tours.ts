// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { startAfterRender } from "../../project/lib/workspace-tours";

/** Moves the app to `path` (wouter follows history.pushState). */
function goTo(path: string) {
  if (window.location.pathname !== path) window.history.pushState(null, "", path);
}

/** Resolves once `selector` is on the page (a page that loads data first), or after `timeoutMs` regardless. */
function waitFor(selector: string, timeoutMs = 15000): Promise<void> {
  return new Promise((resolve) => {
    const started = performance.now();
    const check = () =>
      document.querySelector(selector) || performance.now() - started > timeoutMs
        ? resolve()
        : window.setTimeout(check, 100);
    check();
  });
}

// Dashboards and their widgets, as the home page describes them. The
// dashboard steps need one open, so the tour opens System Overview for them
// and comes back home at the end.
export function startAnalyseWorkspaceTour() {
  const base =
    window.location.pathname.match(/^\/project\/[^/]+\/analyse/)?.[0] ?? window.location.pathname;
  const dashboardPath = `${base}/system-overview`;
  const openDashboard = (next: () => void) => {
    goTo(dashboardPath);
    void waitFor('[data-tour="result-toolbar"]').then(next);
  };
  const openHome = (next: () => void) => {
    goTo(base);
    void waitFor('[data-tour="analyse-home"]').then(next);
  };
  startAfterRender([
    {
      element: '[data-tour="dashboards-panel"]',
      popover: {
        title: "Dashboards",
        description:
          "Pages of tabs of widgets that chart the data: built-in ones first, then your own. + makes a new dashboard, ready to edit. Next opens System Overview.",
        side: "right",
        align: "start",
        onNextClick: (_element, _step, { driver }) => openDashboard(() => driver.moveNext()),
      },
    },
    {
      element: '[data-tour="result-toolbar"]',
      popover: {
        title: "Result and comparison",
        description:
          "Every dashboard shows the result picked here. Compare with puts a second result beside it, on the same scale, and each widget can switch to the difference.",
        side: "bottom",
        align: "end",
        onPrevClick: (_element, _step, { driver }) => openHome(() => driver.movePrevious()),
      },
    },
    {
      element: '[data-tour="view-filters"]',
      popover: {
        title: "Filters",
        description:
          "Narrow a dashboard to one investment period, some buses or some carriers. They apply to every widget that can use them, and are saved with the dashboard.",
        side: "bottom",
        align: "end",
      },
    },
    {
      element: '[data-tour="edit-layout"]',
      popover: {
        title: "Edit layout",
        description:
          "Add, resize and remove widgets on a 12-column grid, and add or rename tabs. Changing a built-in dashboard makes your own copy of it.",
        side: "bottom",
        align: "end",
      },
    },
    {
      element: '[data-tour="widgets-panel"]',
      popover: {
        title: "Widgets",
        description:
          "Build a new widget, add a note or a filter, or pick one from the library or from My widgets. A click adds it to the open tab. The bookmark in a widget’s header saves it to My widgets.",
        side: "right",
        align: "start",
        onNextClick: (_element, _step, { driver }) => openHome(() => driver.moveNext()),
      },
    },
    {
      element: '[data-tour="analyse-home"]',
      popover: {
        title: "Back here",
        description:
          "This page: the results there are to analyse, a way into data and dashboards, and your own dashboards. Return to it with the Analyse tab.",
        side: "left",
        align: "center",
        onPrevClick: (_element, _step, { driver }) => openDashboard(() => driver.movePrevious()),
      },
    },
  ]);
}
