// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useProjectStore } from "../project/store/project-store";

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
