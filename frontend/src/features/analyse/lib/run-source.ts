// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { InspectResult } from "../../project/lib/record-results";

/** One run of a scenario as the pickers list it. Its `id` is the id of the result it produced. */
export interface Run {
  id: string;
  scenario: string;
  scenarioLabel: string;
  /** 1 for the first run of its scenario, counting up. */
  number: number;
  /** ISO date the run finished, or null when the source does not know it. */
  finishedAt: string | null;
  running: boolean;
}

/**
 * The runs a tab or element sets for itself; left out, it uses the level above. A reference is
 * `latest:<scenario>` or a run's id, and a comparison of `null` is no comparison.
 */
export interface RunRefs {
  result?: string;
  comparison?: string | null;
}

/**
 * Where the pickers learn about runs. The backend's runs endpoint (`GET /v1/runs`) lists
 * Manta runs with a status and a creation time, but neither the scenario a run solved nor
 * the result it wrote, so the only source today derives runs from the record's solved revisions.
 */
export interface RunSource {
  runs(results: InspectResult[]): Run[];
}

/** Each solved revision is one finished run, numbered in the record's order, which is oldest first. */
export const derivedRunSource: RunSource = {
  runs(results) {
    const counts = new Map<string, number>();
    return results.flatMap((result) => {
      if (!result.scenario) return [];
      const number = (counts.get(result.scenario) ?? 0) + 1;
      counts.set(result.scenario, number);
      return [
        {
          id: result.id,
          scenario: result.scenario,
          scenarioLabel: result.scenarioLabel || result.scenario,
          number,
          finishedAt: null,
          running: false,
        },
      ];
    });
  },
};

export const runSource: RunSource = derivedRunSource;
