// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { startTour, tourStep } from "../../tours/tour-runner";

export function startHomeTour(onStarted?: () => void) {
  startTour(
    "home",
    [
      tourStep(
        "home-nav",
        "Welcome to Manta",
        "This is your home screen. From here you can open your Projects and browse the Data Catalogue.",
      ),
      tourStep(
        "home-nav",
        "Welcome to Manta",
        'Manta is a work in progress. See <a href="https://manta-plan.org/" target="_blank" rel="noreferrer">our website</a> for plans and the roadmap.',
      ),
      document.querySelector('[data-tour="example-project"]')
        ? tourStep("example-project", "Projects", "Click the example project to get started.")
        : tourStep("home-nav-projects", "Projects", "Open Projects to see your projects."),
    ],
    onStarted,
  );
}
