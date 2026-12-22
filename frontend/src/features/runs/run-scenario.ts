// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useProjectStore } from "../project/store/project-store";
import { blockResultOf, isRunResult } from "../project/lib/record-scenarios";
import type { RecordInfo } from "../project/lib/record-server/types";
import type { RunListItem } from "./types";
import { shortRunId, storeNameOf } from "./utils";

export function inspectResultName(
  info: Pick<RecordInfo, "id" | "revisions">,
  run: Pick<RunListItem, "id" | "status" | "storeUrl" | "scenario" | "resultRevision">,
): string | undefined {
  if (run.status !== "COMPLETED" || storeNameOf(run.storeUrl) !== info.id) return;
  const results = info.revisions.filter(
    (revision) =>
      isRunResult(revision) &&
      (run.scenario === null || revision.parent === run.scenario) &&
      (run.resultRevision === null || revision.id === run.resultRevision),
  );
  const shortId = shortRunId(run.id);
  const own = results.findLast((revision) => blockResultOf(revision)?.runId === shortId);
  if (own) return own.name;
  if (run.resultRevision !== null && results.length === 1) return results[0].name;
}

interface RunScenario {
  scenario: string | null;
}

/**
 * The scenario a run started from, by its label: "High cost". Null for a run whose store has
 * no such scenario, so no scenario is named by a guess.
 */
export function runScenarioText(
  scenarios: { name: string; label: string }[],
  { scenario }: RunScenario,
): string | null {
  if (scenario === null) return null;
  return scenarios.find((item) => item.name === scenario)?.label ?? scenario;
}

/** `runScenarioText` over the scenarios of the loaded record. */
export function useRunScenarioText(): (run: RunScenario) => string | null {
  const revisions = useProjectStore((s) => s.record?.info.revisions);
  return (run) =>
    runScenarioText(
      (revisions ?? []).filter((revision) => revision.kind === "scenario"),
      run,
    );
}
