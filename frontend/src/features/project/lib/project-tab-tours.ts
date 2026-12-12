// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { startAnalyseWorkspaceTour } from "../../analyse/lib/analyse-tours";
import type { ProjectTab } from "./project-route";
import {
  startFirstInspectTour,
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

export function startProjectTabTour(tab: ProjectTab, onFirstVisit?: () => void) {
  const start = tab === "inspect" && onFirstVisit ? startFirstInspectTour : PROJECT_TAB_TOURS[tab];
  start(onFirstVisit);
}
