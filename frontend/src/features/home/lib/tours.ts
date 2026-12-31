// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { centred, startTour, tourStep } from "../../tours/tour-runner";

export function startHomeTour(onStarted?: () => void) {
  startTour(
    "home",
    [
      centred(
        tourStep(
          "home-main",
          "Your home screen",
          "Here you find all your projects and their details, and create new projects.<br>During the beta you cannot create your own model, so we have turned this off for you.",
        ),
      ),
      tourStep(
        "home-nav",
        "Navigation panel",
        "On the left, you browse between Projects and the Data Catalogue.<br>• <strong>Projects</strong> shows the projects that you have.<br>• <strong>Data Catalogue</strong> gives you access to external data sources and existing models.<br>In the beta, the Data Catalogue lists the datasets of your projects and where they come from. Later you will import your own data and use public and private datasets to build your own models.",
      ),
      tourStep("home-tour", "Tour", "Click this button to restart this tour."),
      tourStep(
        "home-feedback",
        "Feedback",
        "Click this button to give us feedback about the beta.",
      ),
      tourStep(
        "home-rai",
        "Rai, the AI assistant",
        "Ask Rai about Manta and your runs. In this beta, Rai reads and explains, and never changes anything itself. Later, Rai will also help you draft scenarios, set up runs and explain results.",
      ),
      document.querySelector('[data-tour="example-project"]')
        ? tourStep(
            "example-project",
            "Projects",
            "As this is the beta, we have already created a project for you, with a model of Croatia and Slovenia. Open this project to get started.",
          )
        : tourStep("home-nav-projects", "Projects", "Open Projects to see your projects."),
    ],
    onStarted,
  );
}
