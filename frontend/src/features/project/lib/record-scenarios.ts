// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { RecordInfo, Revision } from "./record-server/types";

// Which of a record's scenarios the project page can show, and which one it
// shows: its scenarios (Build) and their run results (Inspect), each read from
// its own registration on the server.

const URL_PARAM = "scenario";

export function isRunResult(revision: Revision | undefined): boolean {
  return revision?.kind === "result";
}

export function shownScenarioLabel(record: { info: RecordInfo; scenario: string | null } | null) {
  if (!record) return "Record";
  if (!record.scenario) return "No scenario selected";
  return activeScenarioLabel(record.info, record.scenario) ?? "Source scenario unavailable";
}

export function activeScenarioLabel(info: RecordInfo, name: string | null) {
  const shown = info.revisions.find((item) => item.name === name);
  if (shown?.kind === "scenario") return shown.label;
  if (!shown) return undefined;
  const separator = shown.name.lastIndexOf("/");
  if (separator <= 0 || shown.name.slice(0, separator) !== shown.parent) return undefined;
  return info.revisions.find((item) => item.kind === "scenario" && item.name === shown.parent)
    ?.label;
}

export function runResultsOf(info: RecordInfo, scenario: string): Revision[] {
  return info.revisions.filter((revision) => isRunResult(revision) && revision.parent === scenario);
}

// Every revision the page can show: each scenario, then its run results.
export function showableRevisions(info: RecordInfo): Revision[] {
  return selectableScenarios(info).flatMap((scenario) => [
    scenario,
    ...runResultsOf(info, scenario.name),
  ]);
}

/**
 * A result's label where its scenario is not clear from where it sits, such as a flat list or
 * picker: "Base case: Run #4 (step: Rolling horizon dispatch)". A label that already starts
 * with the scenario's label, as the labels of older results do, is kept as it is.
 */
export function resultLabel({ label, scenarioLabel }: { label: string; scenarioLabel: string }) {
  const prefix = `${scenarioLabel}: `;
  return scenarioLabel && !label.startsWith(prefix) ? prefix + label : label;
}

// A run result's label without its scenario's ("Base case, myopic" under
// "Base case" reads "Myopic").
export function shortLabel(info: RecordInfo, revision: Revision): string {
  const parent = info.revisions.find((item) => item.name === revision.parent);
  if (!isRunResult(revision) || !parent) return revision.label;
  const prefix = `${parent.label}, `;
  if (!revision.label.startsWith(prefix) || revision.label.length === prefix.length)
    return revision.label;
  const rest = revision.label.slice(prefix.length);
  return rest[0].toUpperCase() + rest.slice(1);
}

/** What a block result's label and name say of the run that wrote it. */
export interface BlockResult {
  /** "Run #4". */
  run: string;
  /** The start of the run's uuid, from the end of the result's name; null when it has none. */
  runId: string | null;
  /** The title of the block that wrote the result: "Rolling horizon dispatch". */
  block: string;
}

const BLOCK_RESULT_LABEL = /^(Run #\d+) \(step: (.+)\)$/;
const RUN_ID_SUFFIX = /-([0-9a-f]{8})$/;

/**
 * A result read as the result of one block of a run, or null when its label names no run. The
 * backend labels a block's result "Run #4 (step: Rolling horizon dispatch)" and ends its name
 * with the start of the run's uuid (`base/dispatch-1a2b3c4d`), which tells two runs with the
 * same number apart. An example record's results end with the id of the run that first wrote
 * them, not the id of the example run copied into the project.
 */
export function blockResultOf({
  name,
  label,
}: Pick<Revision, "name" | "label">): BlockResult | null {
  const [, run, block] = BLOCK_RESULT_LABEL.exec(label) ?? [];
  if (!run) return null;
  return { run, runId: RUN_ID_SUFFIX.exec(name)?.[1] ?? null, block };
}

/** The results one run wrote for a scenario: one for each result block of its playbook. */
export interface RunResultGroup {
  key: string;
  /** "Run #4"; null for a result whose label names no run, which is listed on its own. */
  run: string | null;
  /** The start of the run's uuid, from the end of its results' names; null when they have none. */
  runId: string | null;
  /** What the run's results are described as: "Long-term planning, run 1a2b3c4d". */
  description: string;
  /** Each result with what it is called under the run: the title of the block that wrote it. */
  results: { revision: Revision; label: string }[];
}

/**
 * A scenario's run results by the run that wrote them, in the record's order. Results whose
 * names carry no run id go by their run's label alone.
 */
export function runResultGroups(info: RecordInfo, scenario: string): RunResultGroup[] {
  const groups = new Map<string, RunResultGroup>();
  for (const revision of runResultsOf(info, scenario)) {
    const block = blockResultOf(revision);
    const key = block ? `${block.run} ${block.runId ?? ""}` : revision.name;
    const group = groups.get(key) ?? {
      key,
      run: block?.run ?? null,
      runId: block?.runId ?? null,
      description: revision.description,
      results: [],
    };
    group.results.push({ revision, label: block?.block ?? shortLabel(info, revision) });
    groups.set(key, group);
  }
  return [...groups.values()];
}

export function selectableScenarios(info: RecordInfo): Revision[] {
  return info.revisions.filter((revision) => revision.kind === "scenario");
}

export function defaultScenario(info: RecordInfo): string | null {
  return info.defaultScenario;
}

export function revisionId(info: RecordInfo, name: string | null): string {
  const revision = info.revisions.find((item) => item.name === name);
  if (!revision) throw new Error(`The record has no revision ${name} to show.`);
  return revision.id;
}

// The label of the revision a scenario starts from: what its changes are against.
export function parentLabel(info: RecordInfo, name: string | null): string {
  const parent = info.revisions.find((revision) => revision.name === name)?.parent;
  return info.revisions.find((revision) => revision.name === parent)?.label ?? "its parent";
}

// `?scenario=` if it names a revision that can be shown, else `likely` (what the page is expected
// to switch to at once, if it can be shown), else the default.
export function initialScenario(info: RecordInfo, likely: string | null = null): string | null {
  const requested = new URLSearchParams(window.location.search).get(URL_PARAM);
  const showable = showableRevisions(info);
  if (showable.some((revision) => revision.name === requested)) return requested;
  if (likely !== null && showable.some((revision) => revision.name === likely)) return likely;
  return defaultScenario(info);
}

// Keeps `?scenario=` in the address bar, so a reload or a shared link shows
// the same scenario; the default one leaves the URL clean.
export function writeScenarioToUrl(info: RecordInfo, name: string | null): void {
  const url = new URL(window.location.href);
  if (name && name !== defaultScenario(info)) url.searchParams.set(URL_PARAM, name);
  else url.searchParams.delete(URL_PARAM);
  if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
}
