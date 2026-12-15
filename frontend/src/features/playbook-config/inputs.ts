// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type {
  InputSpec,
  PlaybookDetail,
  PlaybookIssue,
  RunInputs,
} from "../../utils/playbookTypes";

/**
 * The inputs a new run starts from: the default of each input that has one.
 *
 * A run sends them, although the backend would fill them in, so its record states what it ran
 * with when the playbook's defaults change later.
 */
export function getInitialInputs(detail: PlaybookDetail): RunInputs {
  const inputs: RunInputs = {};

  for (const [name, spec] of Object.entries(detail.inputs)) {
    if (spec.default !== null) {
      inputs[name] = spec.default;
    }
  }

  return inputs;
}

/**
 * Why `value` does not fit a number or integer input, in the backend's words; else null: it lies
 * outside the bounds, or is not whole where the input takes an integer.
 */
export function boundProblem(spec: InputSpec, value: unknown): string | null {
  if ((spec.type !== "number" && spec.type !== "integer") || typeof value !== "number") {
    return null;
  }
  if (spec.type === "integer" && !Number.isInteger(value)) {
    return `${value} is not an integer`;
  }
  if (spec.minimum !== null && value < spec.minimum) {
    return `${value} is less than the minimum ${spec.minimum}`;
  }
  if (spec.maximum !== null && value > spec.maximum) {
    return `${value} is greater than the maximum ${spec.maximum}`;
  }
  return null;
}

export type InputIssues = {
  /** The message of each issue about one input the playbook declares, by the input's name. */
  byInput: Record<string, string>;
  /** The issues that no field of the form can show. */
  other: PlaybookIssue[];
};

/** `issues`, split into those a field of the inputs form shows and the rest. */
export function splitInputIssues(
  issues: PlaybookIssue[],
  specs: Record<string, InputSpec>,
): InputIssues {
  const result: InputIssues = { byInput: {}, other: [] };

  for (const issue of issues) {
    const [name, ...deeper] = issue.input_path ?? [];
    const hasField =
      issue.kind === "inputs" && name !== undefined && deeper.length === 0 && name in specs;

    if (!hasField) {
      result.other.push(issue);
    } else if (!(name in result.byInput)) {
      result.byInput[name] = issue.message;
    }
  }

  return result;
}
