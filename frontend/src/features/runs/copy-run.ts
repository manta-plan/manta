// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useRunsStore } from "./store/runs-store";

/** What a copy of a run is made for: to start at once, or to edit first. */
export type RunCopyAction = "rerun" | "duplicate";

/**
 * Copies a run into a draft and, for a re-run, starts that draft. Resolves to the id of what to
 * open: the new run, or the draft when it is a duplicate or its start was refused, where the
 * draft's page says why. Null when the copy failed or the project changed meanwhile.
 *
 * A re-run plans the draft before it starts it, as the draft's page does: which steps the run
 * skips is known only then, and Start checks the settings of every step that is not skipped.
 */
export async function copyRun(
  runId: string,
  scenarioLabel: string | null,
  action: RunCopyAction,
): Promise<string | null> {
  const store = useRunsStore.getState();
  const project = store.projectId;
  const draftId = await store.copyRunToDraft(runId, scenarioLabel);

  if (draftId === null || action === "duplicate") {
    return draftId;
  }

  await store.planDraft(draftId);
  const started = await store.startDraft(draftId);

  return useRunsStore.getState().projectId === project ? (started ?? draftId) : null;
}
