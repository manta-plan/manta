// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { getInitialInputs } from "../playbook-config/inputs";
import { inputsReadBy } from "../playbook-config/overrides";
import { getInitialSettings, getPlaybookSteps, type PlaybookStep } from "../playbook-config/steps";
import { validateStep, type FieldError } from "../playbook-config/validation";
import { isSameJson } from "../../utils/jsonObject";
import { humanize } from "../../utils/jsonSchema";
import type { PlaybookDetail, PlaybookIssue, RunSettings } from "../../utils/playbookTypes";
import type { GetRunResponse, RunDraft, RunStep } from "./types";
import { storeNameOf } from "./utils";

/**
 * The top-level steps that run, in step order: every step but the skipped ones. Which steps a
 * run skips follows from its inputs, and only the backend works that out.
 */
export function getActiveSteps(detail: PlaybookDetail, skippedStepIds: string[]): PlaybookStep[] {
  return getPlaybookSteps(detail).filter((step) => !skippedStepIds.includes(step.id));
}

const stepList = new Intl.ListFormat("en", { type: "conjunction" });

/**
 * Why an input does nothing with the draft's current inputs, by input name: every top-level step
 * that reads it in its `with` or `select` is skipped. An input that any step's `if` reads always
 * counts, as does every input for a step that runs a nested playbook with `inputs: inherit`.
 */
export function getUnusedInputReasons(
  detail: PlaybookDetail,
  skippedStepIds: string[],
): Record<string, string> {
  const readers = new Map<string, string[]>();
  const used = new Set<string>();

  for (const step of detail.doc.steps) {
    inputsReadBy(step.if).forEach((name) => used.add(name));
    const reads =
      "inputs" in step && step.inputs === "inherit"
        ? Object.keys(detail.inputs)
        : inputsReadBy([step.with, step.select]);

    for (const name of reads) {
      if (skippedStepIds.includes(step.id)) {
        readers.set(name, [...(readers.get(name) ?? []), humanize(step.id)]);
      } else {
        used.add(name);
      }
    }
  }

  return Object.fromEntries(
    [...readers]
      .filter(([name]) => !used.has(name) && name in detail.inputs)
      .map(([name, steps]) => [
        name,
        steps.length > 1
          ? `Not used: ${stepList.format(steps)}, the only blocks that read it, are skipped with these inputs.`
          : `Not used: ${steps[0]}, the only block that reads it, is skipped with these inputs.`,
      ]),
  );
}

/** The top-level steps among the step paths a check says are skipped. */
export function toSkippedStepIds(skippedSteps: string[][]): string[] {
  return skippedSteps.filter((path) => path.length === 1).map((path) => path[0]);
}

/**
 * The issues of a plan check that are about the draft: every one but the `config` issues.
 *
 * The check leaves the draft's settings out, so a `config` issue is about the settings the
 * draft leaves to its blocks and the `with` of its steps, which the draft's settings may
 * replace. Start checks the settings.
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

/**
 * Whether `search` is in the draft's playbook, data record or scenario, whatever the case:
 * what the backend looks through for a run, without the UUID a draft does not have.
 */
export function draftMatchesSearch(draft: RunDraft, search: string): boolean {
  const needle = search.trim().toLowerCase();

  return [draft.playbook, draft.dataRecord.name, draft.scenarioLabel ?? ""].some((text) =>
    text.toLowerCase().includes(needle),
  );
}

/**
 * What a draft that copies `run` is created from: its playbook, data record, scenario, inputs
 * and settings. `detail` is the run's playbook as the library has it now, and `scenarioLabel`
 * the label of the run's scenario.
 *
 * Every block step of the playbook has an entry, as a new draft's settings do, and the run's
 * own settings replace them by key. A key that is no top-level step, such as the nested step
 * path `plan/expansion_myopic`, is kept as it is. The data record's revision is the one the
 * run started from: Start replaces it with the scenario's current one when the run has a
 * scenario.
 */
export function draftInputFromRun(
  run: GetRunResponse,
  detail: PlaybookDetail,
  scenarioLabel: string | null,
): Omit<RunDraft, "id" | "createdAt"> {
  const storeUrl = run.data_record.store_url;

  return {
    projectId: run.project_uuid,
    playbook: run.playbook,
    dataRecord: {
      name: storeNameOf(storeUrl) ?? storeUrl,
      revision_uuid: run.data_record.revision_uuid,
    },
    scenarioId: run.scenario,
    scenarioLabel: run.scenario === null ? null : (scenarioLabel ?? run.scenario),
    inputs: structuredClone(run.inputs),
    settings: structuredClone({ ...getInitialSettings(detail), ...run.settings }),
  };
}

/**
 * Whether the inputs or settings of `draft` differ from the defaults of its playbook, so another
 * playbook would lose them. Without `detail`, when the playbook has not loaded or is gone, any
 * input or setting counts.
 */
export function hasPlaybookEdits(draft: RunDraft, detail: PlaybookDetail | undefined): boolean {
  return (
    !isSameJson(draft.inputs, detail === undefined ? {} : getInitialInputs(detail)) ||
    !isSameJson(draft.settings, detail === undefined ? {} : getInitialSettings(detail))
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
