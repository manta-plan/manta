// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { playbookName } from "../../runs/playbook-name";
import { isRunFinished } from "../../runs/status";
import { shortRunId } from "../../runs/utils";
import type { GetRunResponse } from "../../runs/types";
import type { InspectResult } from "../../project/lib/record-results";

/** One run of a scenario as the pickers list it. */
export interface Run {
  /** The name of the result the run wrote, or the run's uuid while it has none. */
  id: string;
  scenario: string;
  scenarioLabel: string;
  /** What the result is called in the record, or the scenario's label while the run is going. */
  label: string;
  /** 1 for the first run of its scenario, counting up; null for a result no Manta run wrote. */
  number: number | null;
  /** The display name of the playbook the run ran; null for a result no Manta run wrote. */
  playbookName: string | null;
  /** The start of the uuid of the run; null for a result no Manta run wrote. */
  shortId: string | null;
  /** ISO date the run finished, or null when it did not or the source does not know it. */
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

/** What the pickers need to know of the loaded record. */
export interface RunSourceInput {
  /** The record's solved revisions. */
  results: InspectResult[];
  /** The record's scenarios, as `{ name, label }`. */
  scenarios: { name: string; label: string }[];
  /** The name of the record's store in the project. */
  store: string;
  /** The project's runs, from the backend; empty while they load or when they cannot be read. */
  runs: GetRunResponse[];
  /** The library playbooks, to name the playbook each run ran. */
  playbooks: { id: string; name: string }[];
}

const storeNameOf = (storeUrl: string) => storeUrl.split("/").filter(Boolean).pop();

/**
 * The runs of the loaded record, oldest first. A run the backend knows takes its scenario,
 * number and finish time from it, and is found among the record's results by the revision it
 * wrote; one still going is listed with no result yet. A result no run wrote, such as one the
 * record came with, is kept, with no number, so the pickers never lose a result to show a run.
 */
export function runsOf({ results, scenarios, store, runs, playbooks }: RunSourceInput): Run[] {
  const labelOf = (name: string) => scenarios.find((item) => item.name === name)?.label ?? name;
  const ours = runs.filter((run) => storeNameOf(run.data_record.store_url) === store);
  const written = new Map(
    ours.flatMap((run) =>
      run.result_revision_uuid ? [[run.result_revision_uuid, run] as const] : [],
    ),
  );

  const unwritten = results.flatMap((result): Run[] =>
    result.scenario && !written.has(result.revision)
      ? [
          {
            id: result.id,
            scenario: result.scenario,
            scenarioLabel: result.scenarioLabel || result.scenario,
            label: result.label,
            number: null,
            playbookName: null,
            shortId: null,
            finishedAt: null,
            running: false,
          },
        ]
      : [],
  );

  const ofBackend = ours.flatMap((run): Run[] => {
    if (run.scenario === null) return [];
    const result = run.result_revision_uuid
      ? results.find((item) => item.revision === run.result_revision_uuid)
      : undefined;
    const scenarioLabel = labelOf(run.scenario);
    const named = playbookName(playbooks, run.playbook);
    const shortId = shortRunId(run.uuid);
    if (result)
      return [
        {
          id: result.id,
          scenario: run.scenario,
          scenarioLabel,
          label: result.label,
          number: run.number,
          playbookName: named,
          shortId,
          finishedAt: run.end_time,
          running: false,
        },
      ];
    if (isRunFinished(run.status)) return [];
    return [
      {
        id: run.uuid,
        scenario: run.scenario,
        scenarioLabel,
        label: scenarioLabel,
        number: run.number,
        playbookName: named,
        shortId,
        finishedAt: null,
        running: true,
      },
    ];
  });

  return [...unwritten, ...ofBackend];
}
