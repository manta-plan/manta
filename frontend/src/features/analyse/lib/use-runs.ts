// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useMemo } from "react";
import useSWR from "swr";
import { useParams } from "wouter";
import { listAllRuns } from "../../runs/api";
import { useLibraryPlaybooks } from "../../runs/playbook-name";
import { recordResults, type InspectResult } from "../../project/lib/record-results";
import { useProjectStore } from "../../project/store/project-store";
import type { FrozenInfo } from "../data/dashboards";
import { frozenRunLabel } from "./freeze";
import { isLatestRef, refScenario, resultName, runName } from "./run-refs";
import { runsOf, type Run } from "./run-source";

// How often the page asks the backend for runs that started or finished since it loaded.
const RUNS_REFRESH_MS = 15_000;

/** The cache key of all runs of a project. */
export function projectRunsKey(projectId: string) {
  return ["analyse-runs", projectId] as const;
}

/** The project's runs from the backend; none while they load, or when they cannot be read. */
export function useBackendRuns() {
  const { projectId } = useParams<{ projectId: string }>();
  const { data } = useSWR(projectRunsKey(projectId), () => listAllRuns(projectId), {
    refreshInterval: RUNS_REFRESH_MS,
    onError: (error: unknown) => console.error("Failed to read the project's runs", error),
  });
  return data;
}

/** The runs of the project's record, for the pickers. */
export function useRuns(): Run[] {
  const runs = useBackendRuns();
  const info = useProjectStore((s) => s.record?.info ?? null);
  const playbooks = useLibraryPlaybooks();
  return useMemo(
    () =>
      runsOf({
        results: info ? recordResults(info) : [],
        scenarios: (info?.revisions ?? []).filter((revision) => revision.kind === "scenario"),
        store: info?.id ?? "",
        runs: runs ?? [],
        playbooks,
      }),
    [runs, info, playbooks],
  );
}

/** How the page names a result of the record: see `resultName`. */
export function useResultName(): (
  result: Pick<InspectResult, "id" | "label" | "scenarioLabel">,
) => string {
  const runs = useRuns();
  return (result) => resultName(runs, result);
}

/** How a frozen dashboard names a run reference: the run's name, kept from the freeze if it is gone. */
export function useFrozenLabel(frozen: FrozenInfo): (ref: string) => string {
  const runs = useRuns();
  return (ref) => frozenRunLabel(frozen, runs, ref);
}

/**
 * What a picker shows for a reference: "Latest Base", "Base, Nov 27, 10:00 (Long-term
 * planning, 1a2b3c4d)", or "None".
 */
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
