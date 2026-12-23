// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { isConstant, resolveSchema } from "../../utils/jsonSchema";
import type { BlockConfigSchema, PlaybookIssue } from "../../utils/playbookTypes";

export type FieldError = {
  /** Slash path inside the step's settings, e.g. "optimize_config/solver_options/solver". */
  path: string;
  message: string;
};

export type DraftIssues = {
  /** The message of the issue with each input that has a field, or with an entry of it, by name. */
  byInput: Map<string, string>;
  /** The issues of each step that has a settings panel, by the step's id. */
  byStep: Map<string, PlaybookIssue[]>;
  /** The issues that neither a field of the inputs form nor a settings panel can show. */
  other: PlaybookIssue[];
};

/** `issues`, split by where the run page shows them: `inputs` have a field, `stepIds` a panel. */
export function splitDraftIssues(
  issues: PlaybookIssue[],
  inputs: string[],
  stepIds: string[],
): DraftIssues {
  const result: DraftIssues = { byInput: new Map(), byStep: new Map(), other: [] };

  for (const issue of issues) {
    const { message, step_path: step, input_path } = issue;
    const [input, ...entry] = input_path ?? [];

    if (step !== null && stepIds.includes(step)) {
      result.byStep.set(step, [...(result.byStep.get(step) ?? []), issue]);
    } else if (
      step === null &&
      input !== undefined &&
      inputs.includes(input) &&
      !result.byInput.has(input)
    ) {
      result.byInput.set(input, entry.length === 0 ? message : `${entry.join(".")}: ${message}`);
    } else {
      result.other.push(issue);
    }
  }

  return result;
}

/**
 * The path of the field that shows the setting at `path`, or null when none does: the path is of
 * a group of settings, of a constant, or of a setting the block does not have. The field of a
 * list shows the issues of its items.
 */
function fieldPath(path: (string | number)[], schema: BlockConfigSchema): string | null {
  const defs = schema.$defs ?? {};
  let properties = schema.properties ?? {};

  for (const [index, part] of path.entries()) {
    const key = String(part);

    if (!Object.hasOwn(properties, key) || isConstant(properties[key])) {
      return null;
    }

    const resolved = resolveSchema(key, properties[key], defs);

    if (resolved.kind !== "object") {
      return path.slice(0, index + 1).join("/");
    }

    properties = resolved.schema.properties ?? {};
  }

  return null;
}

/** The issues of one step, split into those that a field of its settings shows and the rest. */
export function splitStepIssues(
  issues: PlaybookIssue[],
  schema: BlockConfigSchema | null,
): { fields: FieldError[]; other: PlaybookIssue[] } {
  const fields: FieldError[] = [];
  const other: PlaybookIssue[] = [];

  for (const issue of issues) {
    const path = schema === null ? null : fieldPath(issue.setting_path ?? [], schema);

    if (path === null) {
      other.push(issue);
    } else {
      fields.push({ path, message: issue.message });
    }
  }

  return { fields, other };
}
