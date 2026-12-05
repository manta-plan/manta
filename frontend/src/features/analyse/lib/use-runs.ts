// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useMemo } from "react";
import { useProjectStore } from "../../project/store/project-store";
import type { FrozenInfo } from "../data/dashboards";
import { frozenRunLabel } from "./freeze";
import { isLatestRef, refScenario, runName } from "./run-refs";
import { runSource, type Run } from "./run-source";
import { useResultCatalogue } from "./use-result-data";

/** The runs of the project's record, for the pickers. */
export function useRuns(): Run[] {
  const { results } = useResultCatalogue();
  return useMemo(() => runSource.runs(results), [results]);
}

/** How a frozen dashboard names a run reference: the run's name, kept from the freeze if it is gone. */
export function useFrozenLabel(frozen: FrozenInfo): (ref: string) => string {
  const runs = useRuns();
  return (ref) => frozenRunLabel(frozen, runs, ref);
}

/** What a picker shows for a reference: "Latest Base", "Base #12", or "None". */
export function refText(runs: Run[], ref: string | null): string {
  if (ref === null) return "None";
  if (isLatestRef(ref)) {
    const scenario = refScenario(ref);
    const label = runs.find((run) => run.scenario === scenario)?.scenarioLabel ?? scenario;
    return `Latest ${label}`;
  }
  const run = runs.find((item) => item.id === ref);
  return run ? runName(run) : ref;
}

// How often the page asks the store for runs that finished since it loaded.
const RUNS_REFRESH_MS = 15_000;

/**
 * A `latest:` reference moves to a run when it finishes, so the page asks the record for new
 * results while it is open and in view; the references resolve against whatever it finds.
 */
export function useFollowNewRuns() {
  const refreshRevisions = useProjectStore((s) => s.refreshRevisions);
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") {
        refreshRevisions().catch((error: unknown) =>
          console.error("Failed to look for new runs", error),
        );
      }
    };
    const timer = setInterval(refresh, RUNS_REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [refreshRevisions]);
}
