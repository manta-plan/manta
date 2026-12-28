// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { DraftIssues } from "../playbook-config/issues";
import { getPlaybookSteps, type PlaybookStep } from "../playbook-config/steps";
import { RecordHandle } from "../project/lib/record-server/handle";
import { humanize } from "../../utils/jsonSchema";
import type { PlaybookDetail } from "../../utils/playbookTypes";
import { listText } from "../../utils/text";
import type { RunDraft, RunStep } from "./types";

/**
 * The top-level steps that run, in step order: every step but the skipped ones. Which steps a
 * run skips follows from its inputs, and only the backend works that out.
 */
export function getActiveSteps(detail: PlaybookDetail, skippedStepIds: string[]): PlaybookStep[] {
  return getPlaybookSteps(detail).filter((step) => !skippedStepIds.includes(step.id));
}

/** The steps a started run skipped; none while its steps have not loaded. */
export function getSkippedRunStepIds(steps: RunStep[] | null): string[] {
  return (steps ?? []).filter((step) => step.status === "SKIPPED").map((step) => step.name);
}

/**
 * The steps of a started run that have a log of their own, in step order: the ones that run a
 * block. A skipped step never runs, and a nested playbook's blocks log under no step.
 */
export function getRunLogStepNames(steps: RunStep[] | null): string[] {
  return (steps ?? [])
    .filter((step) => step.block !== null && step.status !== "SKIPPED")
    .map((step) => step.name);
}

/**
 * The lines read so far of a step's log, or undefined when its log was never read. Only an own
 * entry counts: a step may be named `constructor`, which every object inherits.
 */
export function getStepLogLines(
  stepLogs: Record<string, string[]>,
  step: string,
): string[] | undefined {
  return Object.hasOwn(stepLogs, step) ? stepLogs[step] : undefined;
}

/**
 * A log with the lines read from `offset` added. When the log has grown past `offset`, another
 * read added lines while this one was under way: only the lines this read has beyond the end of
 * the log are added, and none when the log covers them all. A log that ends before `offset` is
 * returned as it is, as the lines in between are missing.
 */
export function appendLogLines(lines: string[], offset: number, newLines: string[]): string[] {
  const seen = lines.length - offset;

  return seen < 0 || seen >= newLines.length ? lines : [...lines, ...newLines.slice(seen)];
}

/** The revision of the data record a draft runs on. */
export function draftRecord(draft: RunDraft): RecordHandle {
  return new RecordHandle(
    draft.projectId,
    draft.dataRecord.name,
    draft.dataRecord.revision_uuid,
    new Map(),
  );
}

/** What to resolve before the user can go on with `next`; null when there are no issues. */
export function describeDraftIssues(
  { byInput, byStep, other }: DraftIssues,
  next: "creating" | "starting",
): string | null {
  const inputs = [...byInput.keys()].map((field) => field.split(".")[0]);
  const names = [...new Set(inputs), ...byStep.keys()].map(humanize);
  const subjects = other.length === 0 ? names : [...names, "the playbook"];

  return subjects.length === 0
    ? null
    : `Resolve the issues of ${listText(subjects)} before ${next} the run.`;
}

/**
 * Whether `search` is in the draft's playbook, data record or scenario, whatever the case:
 * what the backend looks through for a run, without the UUID a draft does not have.
 */
export function draftMatchesSearch(draft: RunDraft, search: string): boolean {
  const needle = search.trim().toLowerCase();

  return [draft.playbook, draft.dataRecord.name, draft.scenarioLabel].some((text) =>
    text.toLowerCase().includes(needle),
  );
}

/** Why the Runs panel has no rows, or null when it has some. */
export function getRunsPanelEmptyMessage(options: {
  hasRows: boolean;
  isFiltered: boolean;
}): string | null {
  if (options.hasRows) {
    return null;
  }

  return options.isFiltered
    ? "No runs match the current filters."
    : "No runs yet — create one to get started.";
}
