// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { startTour, tourStep } from "../../tours/tour-runner";

export function startAnalyseWorkspaceTour(onStarted?: () => void) {
  startTour(
    "analyse",
    [
      tourStep(
        document.querySelector('[data-tour="analyse-home"]') ? "analyse-home" : null,
        "Analyse",
        "Chart results, compare runs and build dashboards.",
      ),
      tourStep(
        "dashboards-panel",
        "Dashboards",
        "Pages of charts and tables. Pick a result in the top bar, or use Compare with to view a second run alongside it.",
      ),
      tourStep(
        "elements-panel",
        "Elements",
        "Add charts, notes and filters to a dashboard from the element library.",
      ),
      tourStep(
        "elements-panel",
        "Elements",
        "Send questions or ideas with the Feedback button, top right.",
      ),
    ],
    onStarted,
  );
}
