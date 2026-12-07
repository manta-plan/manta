// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { getPlaybookSteps, type PlaybookStep } from "../playbook-config/steps";
import { validateStep, type FieldError } from "../playbook-config/validation";
import { humanize } from "../../utils/jsonSchema";
import type { PlaybookDetail, PlaybookIssue, RunSettings } from "../../utils/playbookTypes";
import type { RunStep } from "./types";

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

/** Ajv errors of the active steps, by step id. A step without errors has no entry. */
export function getStepErrors(
  detail: PlaybookDetail,
  settings: RunSettings,
  skippedStepIds: string[],
): Map<string, FieldError[]> {
  const byStep = new Map<string, FieldError[]>();

  for (const step of getActiveSteps(detail, skippedStepIds)) {
    const found = validateStep(step, settings[step.id] ?? {});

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
