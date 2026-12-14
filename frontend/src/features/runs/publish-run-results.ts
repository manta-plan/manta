// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { ApiError } from "../../api/manta";
import { useProjectStore } from "../project/store/project-store";
import { publishRunResults } from "./api";
import { normalizeRunStatus } from "./status";

const MAX_ATTEMPTS = 3;
const RETRY_GAP_MS = 30_000;

interface Attempts {
  count: number;
  lastAt: number;
  settled: boolean;
  inFlight: boolean;
}

const attempts = new Map<string, Attempts>();
const waiting = new Map<string, () => void>();

function isRejection(error: unknown) {
  return error instanceof ApiError && error.status >= 400 && error.status < 500;
}

function refreshWhenLoaded(projectId: string) {
  const state = useProjectStore.getState();

  if (state.record?.handle.project === projectId) {
    void state.refreshRevisions();
    return;
  }

  if (state.record !== null || waiting.has(projectId)) return;

  const unsubscribe = useProjectStore.subscribe((next) => {
    if (next.record?.handle.project !== projectId) return;
    stopWaiting(projectId);
    void next.refreshRevisions();
  });
  waiting.set(projectId, unsubscribe);
}

function stopWaiting(projectId: string) {
  waiting.get(projectId)?.();
  waiting.delete(projectId);
}

function due(entry: Attempts | undefined, now: number) {
  if (!entry) return true;
  if (entry.settled || entry.inFlight || entry.count >= MAX_ATTEMPTS) return false;
  return now - entry.lastAt >= RETRY_GAP_MS;
}

async function publish(projectId: string, runId: string) {
  const entry = attempts.get(runId) ?? { count: 0, lastAt: 0, settled: false, inFlight: false };
  entry.count += 1;
  entry.lastAt = Date.now();
  entry.inFlight = true;
  attempts.set(runId, entry);

  try {
    const { results } = await publishRunResults(projectId, runId);
    entry.settled = true;

    if (results.length > 0) {
      refreshWhenLoaded(projectId);
    }
  } catch (error) {
    entry.settled = isRejection(error);
    console.error(`Failed to publish the results of run ${runId}`, error);
  } finally {
    entry.inFlight = false;
  }
}

/**
 * Asks the backend to list the results of each COMPLETED run as references of the project's
 * store, then has the open record of that project look for them so Inspect and Analyse show
 * them. A snapshot run has none to add, so it changes nothing.
 *
 * The runs are offered again at every poll, so a run is asked for once it succeeds, never
 * again after a 4xx answer (the request would be refused the same way), and after a network
 * error or a 5xx at most three times per page load, at least 30 seconds apart. When the
 * project's record is not loaded yet, the refresh waits for it.
 */
export function publishCompletedRuns(projectId: string, runs: { id: string; status: string }[]) {
  const now = Date.now();

  for (const run of runs) {
    if (normalizeRunStatus(run.status) === "COMPLETED" && due(attempts.get(run.id), now)) {
      void publish(projectId, run.id);
    }
  }
}

/** Forgets which runs were published and any waiting refresh, for the tests. */
export function resetPublishedRuns() {
  attempts.clear();
  for (const projectId of [...waiting.keys()]) stopWaiting(projectId);
}
