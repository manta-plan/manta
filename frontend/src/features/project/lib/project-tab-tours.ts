// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { startAnalyseWorkspaceTour } from "../../analyse/lib/analyse-tours";
import type { ProjectTab } from "./project-route";
import {
  startBuildWorkspaceTour,
  startInspectWorkspaceTour,
  startRunWorkspaceTour,
} from "./workspace-tours";

const PROJECT_TAB_TOURS: Record<ProjectTab, (onStarted?: () => void) => void> = {
  build: startBuildWorkspaceTour,
  run: startRunWorkspaceTour,
  inspect: startInspectWorkspaceTour,
  analyse: startAnalyseWorkspaceTour,
};

/** Starts `tab`'s tour: the same one on the first visit, which passes `onFirstVisit`, and from the tour button. */
export function startProjectTabTour(tab: ProjectTab, onFirstVisit?: () => void) {
  PROJECT_TAB_TOURS[tab](onFirstVisit);
}
