// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { playbookName } from "../../runs/playbook-name";
import { isRunFinished } from "../../runs/status";
import { shortRunId } from "../../runs/utils";
import type { GetRunResponse } from "../../runs/types";
import type { InspectResult } from "../../project/lib/record-results";
import {
  blockResultOf,
  runResultGroups,
  type RunResultGroup,
} from "../../project/lib/record-scenarios";
import type { RecordInfo } from "../../project/lib/record-server/types";

/** One run of a scenario as the pickers list it. */
export interface Run {
  /** The name of the result the run wrote, or the run's uuid while it has none. */
  id: string;
  scenario: string;
  scenarioLabel: string;
  /** What the result is called in the record, or the scenario's label while the run is going. */
  label: string;
  /** The title of the block that wrote the result; null when its label names none. */
  block: string | null;
  /** The display name of the playbook the run ran; null for a result no Manta run wrote. */
  playbookName: string | null;
  /** The start of the uuid of the run; null for a result no Manta run wrote. */
  shortId: string | null;
  /** ISO time the run was submitted; null for a result no Manta run wrote. */
  submittedAt: string | null;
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
 * The run that wrote a group of a scenario's results, among the backend's runs on the record's
 * store, which ran that scenario or has none recorded: the one whose uuid starts with the id the
 * results' names end with, else the one the backend links to one of the results' revisions. An
 * example run copied into a project has an id of its own, so its results' names carry the id of
 * the run that first wrote them, and only the link finds it. Results whose names carry no id
 * have no run.
 */
export function runOfResults(
  group: Pick<RunResultGroup, "runId"> & { revisions: readonly string[] },
  scenario: string,
  store: string,
  runs: GetRunResponse[],
): GetRunResponse | undefined {
  if (group.runId === null) return undefined;
  const ran = runs.filter(
    (run) =>
      storeNameOf(run.data_record.store_url) === store &&
      (run.scenario === null || run.scenario === scenario),
  );
  return (
    ran.find((run) => shortRunId(run.uuid) === group.runId) ??
    ran.find(
      (run) =>
        run.result_revision_uuid !== null && group.revisions.includes(run.result_revision_uuid),
    )
  );
}

/** The results one run wrote for a scenario, with the backend's run when it knows the run. */
export interface ScenarioRun {
  group: RunResultGroup;
  run: GetRunResponse | undefined;
}

const timeOf = (iso: string | null | undefined) => (iso ? Date.parse(iso) : 0);

/**
 * A scenario's results by the run that wrote them (`runResultGroups`), each with its backend
 * run (`runOfResults`), newest run first. Results the backend knows no run for come last, in
 * the record's order.
 */
export function scenarioRuns(
  info: RecordInfo,
  scenario: string,
  runs: GetRunResponse[],
): ScenarioRun[] {
  return runResultGroups(info, scenario)
    .map((group) => {
      const revisions = group.results.map(({ revision }) => revision.id);
      return { group, run: runOfResults({ ...group, revisions }, scenario, info.id, runs) };
    })
    .toSorted((a, b) => timeOf(b.run?.created_at) - timeOf(a.run?.created_at));
}

/**
 * The runs of the loaded record, oldest first. Every result is listed: one for each result block
 * of a run, in the record's order, with the run's playbook, id and times when the backend
 * knows the run that wrote it (see `runOfResults`). The
 * result stays under its own scenario when the backend gives the run none. A result no run
 * wrote, such as one an older record came with, is listed first, with none of these, so the pickers
 * never lose a result. A run still going is listed with no result yet, and one that ended
 * without a result is left out.
 */
export function runsOf({ results, scenarios, store, runs, playbooks }: RunSourceInput): Run[] {
  const labelOf = (name: string) => scenarios.find((item) => item.name === name)?.label ?? name;
  const ours = runs.filter((run) => storeNameOf(run.data_record.store_url) === store);
  const ofRun = (run: GetRunResponse) => ({
    playbookName: playbookName(playbooks, run.playbook),
    shortId: shortRunId(run.uuid),
    submittedAt: run.created_at,
  });
  const written = new Set<string>();
  const blocks = new Map(
    results.map((result) => [result, blockResultOf({ name: result.id, label: result.label })]),
  );
  const revisionsOf = new Map<string, string[]>();
  for (const result of results) {
    const runId = blocks.get(result)?.runId;
    if (runId) revisionsOf.set(runId, [...(revisionsOf.get(runId) ?? []), result.revision]);
  }

  const finished = results.flatMap((result): Run[] => {
    const block = blocks.get(result) ?? null;
    const run =
      block?.runId && result.scenario
        ? runOfResults(
            {
              runId: block.runId,
              revisions: revisionsOf.get(block.runId)!,
            },
            result.scenario,
            store,
            ours,
          )
        : undefined;
    if (run) written.add(run.uuid);
    const scenario = run?.scenario ?? result.scenario;
    if (scenario === null) return [];
    return [
      {
        id: result.id,
        scenario,
        scenarioLabel: run ? labelOf(scenario) : result.scenarioLabel || scenario,
        label: result.label,
        block: block?.block ?? null,
        ...(run ? ofRun(run) : { playbookName: null, shortId: null, submittedAt: null }),
        finishedAt: run?.end_time ?? null,
        running: false,
      },
    ];
  });

  const going = ours.flatMap((run): Run[] => {
    if (run.scenario === null || written.has(run.uuid) || isRunFinished(run.status)) return [];
    const scenarioLabel = labelOf(run.scenario);
    return [
      {
        id: run.uuid,
        scenario: run.scenario,
        scenarioLabel,
        label: scenarioLabel,
        block: null,
        ...ofRun(run),
        finishedAt: null,
        running: true,
      },
    ];
  });

  return [...finished, ...going].toSorted((a, b) => timeOf(a.submittedAt) - timeOf(b.submittedAt));
}
