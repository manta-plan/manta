// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useProjectStore } from "../project/store/project-store";
import { type NewRunSelection, useRunsStore } from "./store/runs-store";

/**
 * Opens the New Run panel with a fresh form, optionally with a scenario and a playbook
 * picked. The filter panel shares the left edge, so it closes.
 */
export function useOpenNewRun() {
  const prepareNewRun = useRunsStore((s) => s.prepareNewRun);
  const openNewRunDrawer = useProjectStore((s) => s.openNewRunDrawer);
  const closeRunFilterDrawer = useProjectStore((s) => s.closeRunFilterDrawer);

  return (selection?: NewRunSelection) => {
    prepareNewRun(selection);
    closeRunFilterDrawer();
    openNewRunDrawer();
  };
}
