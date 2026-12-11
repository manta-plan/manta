// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { useProjectStore } from "../project/store/project-store";

interface RunScenario {
  scenario: string | null;
  number: number | null;
}

/**
 * The scenario a run started from, and its place among that scenario's runs: "High cost #3".
 * Null for a run whose store has no such scenario, so no scenario is named by a guess.
 */
export function runScenarioText(
  scenarios: { name: string; label: string }[],
  { scenario, number }: RunScenario,
): string | null {
  if (scenario === null) return null;
  const label = scenarios.find((item) => item.name === scenario)?.label ?? scenario;
  return number === null ? label : `${label} #${number}`;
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
