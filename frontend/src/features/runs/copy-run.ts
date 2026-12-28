// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { getRunStartingReason, useRunsStore } from "./store/runs-store";

/** What a copy of a run is made for: to start at once, or to edit first. */
export type RunCopyAction = "rerun" | "duplicate";

/**
 * Copies a run into a draft and, for a re-run, starts that draft. Resolves to the id of what to
 * open: the new run, or the draft when it is a duplicate or its start was refused, where the
 * draft's page says why. Null when the copy failed, when the project changed meanwhile, or for a
 * re-run while another run is starting, which makes no draft.
 */
export async function copyRun(
  runId: string,
  scenarioLabel: string | null,
  action: RunCopyAction,
): Promise<string | null> {
  return action === "duplicate"
    ? useRunsStore.getState().copyRunToDraft(runId, scenarioLabel)
    : rerun(runId, scenarioLabel);
}

/**
 * Copies a run and starts the copy, as the only start under way: `rerun` in the store is set
 * before the first request and cleared at the end. Opening another project clears it as well, so
 * a re-run that was left behind does not clear the one of the project now open.
 *
 * It plans the draft before it starts it, as the draft's page does: which steps the run skips is
 * known only then, and Start checks the settings of every step that is not skipped.
 */
async function rerun(runId: string, scenarioLabel: string | null): Promise<string | null> {
  const store = useRunsStore.getState();

  if (getRunStartingReason(store) !== null) {
    return null;
  }

  const hasProjectChanged = () => useRunsStore.getState().projectVersion !== store.projectVersion;

  useRunsStore.setState({ rerun: { draftId: null } });

  try {
    const draftId = await store.copyRunToDraft(runId, scenarioLabel);

    if (draftId === null || hasProjectChanged()) {
      return null;
    }

    useRunsStore.setState({ rerun: { draftId } });
    await store.planDraft(draftId);

    if (hasProjectChanged()) {
      return null;
    }

    const started = await store.startDraft(draftId);

    return hasProjectChanged() ? null : (started ?? draftId);
  } finally {
    if (!hasProjectChanged()) {
      useRunsStore.setState({ rerun: null });
    }
  }
}
