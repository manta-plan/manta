// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { getPlaybookSteps, type PlaybookStep } from "../playbook-config/steps";
import { validateStep, type FieldError } from "../playbook-config/validation";
import { humanize } from "../../utils/jsonSchema";
import type { PlaybookDetail, PlaybookIssue, RunSettings } from "../../utils/playbookTypes";
import { isRunFinished } from "./status";
import type { RunDebugFile, RunDebugFilesListing, RunStep } from "./types";

/**
 * The top-level steps that run, in step order: every step but the skipped ones. Which steps a
 * run skips follows from its inputs, and only the backend works that out.
 */
export function getActiveSteps(detail: PlaybookDetail, skippedStepIds: string[]): PlaybookStep[] {
  return getPlaybookSteps(detail).filter((step) => !skippedStepIds.includes(step.id));
}

/** The top-level steps among the step paths a check says are skipped. */
export function toSkippedStepIds(skippedSteps: string[][]): string[] {
  return skippedSteps.filter((path) => path.length === 1).map((path) => path[0]);
}

/**
 * The issues of a plan check that are about the draft: every one but the `config` issues.
 *
 * The check leaves the draft's settings out, so a `config` issue is about the playbook's
 * defaults, which the draft's settings may replace. Start checks the settings.
 */
export function toPlanIssues(issues: PlaybookIssue[]): PlaybookIssue[] {
  return issues.filter((issue) => issue.kind !== "config");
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
 * The own entry of `key` in `record`, or undefined when it has none. A step may be named
 * `constructor`, which every object inherits.
 */
export function getOwn<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

export type DebugFilesState =
  | { files: RunDebugFile[]; reason: null }
  | { files: null; reason: string };

/** The debug files of a step that ran in debug to download, or why there are none to download. */
export function getDebugFilesState(
  step: RunStep,
  listing: RunDebugFilesListing | undefined,
): DebugFilesState {
  if (!isRunFinished(step.status)) {
    return { files: null, reason: "Debug files are listed when the step has ended" };
  }
  if (listing === undefined) {
    return { files: null, reason: "Listing the debug files" };
  }
  if (listing.files === null) {
    return { files: null, reason: `Could not list the debug files: ${listing.error}` };
  }
  if (listing.files.length === 0) {
    return { files: null, reason: "This step kept no debug files" };
  }
  return { files: listing.files, reason: null };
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

/**
 * Ajv errors of the active steps, by step id. A step without errors has no entry. `resolved` has
 * the settings of each step as the backend's check resolved them, when it has answered.
 */
export function getStepErrors(
  detail: PlaybookDetail,
  settings: RunSettings,
  skippedStepIds: string[],
  resolved?: RunSettings,
): Map<string, FieldError[]> {
  const byStep = new Map<string, FieldError[]>();

  for (const step of getActiveSteps(detail, skippedStepIds)) {
    const found = validateStep(step, settings[step.id] ?? {}, resolved?.[step.id]);

    if (found.length > 0) {
      byStep.set(step.id, found);
    }
  }

  return byStep;
}

/** What blocks Start, or null when the settings pass the local check. */
export function describeStepErrors(errors: Map<string, FieldError[]>): string | null {
  return errors.size === 0
    ? null
    : `Resolve the settings of ${[...errors.keys()].map(humanize).join(", ")} before starting the run.`;
}

/** `message` with a capital: the backend writes an issue to follow the name of its subject. */
export function toSentence(message: string): string {
  return message.charAt(0).toUpperCase() + message.slice(1);
}

/** The message the backend or the network gave, with a capital; or the fallback when it has none. */
export function toMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message !== "" ? toSentence(error.message) : fallback;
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
