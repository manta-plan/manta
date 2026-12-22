// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { isObject } from "../../utils/jsonObject";
import type { ExpressionInputs, StepSettings } from "../../utils/playbookTypes";

const inputList = new Intl.ListFormat("en", { type: "conjunction" });

/**
 * The value that `written`, the `with` of a step, sets at `path`, or the value on the way to it
 * that is not a mapping; undefined when it does not set it. A run cannot change such a value.
 *
 * The backend merges the settings of a run into `with` mapping by mapping, so a value that is
 * not a mapping stands for every setting below it.
 */
export function writtenAt(written: unknown, path: string[]): unknown {
  const [head, ...rest] = path;

  return head === undefined || !isObject(written) ? written : writtenAt(written[head], rest);
}

/** The entries of `expressions` for the setting at `path`, the settings below it and those above. */
function expressionsAt(expressions: ExpressionInputs, path: string[]): string[][] {
  const at = path.join(".");

  return Object.entries(expressions)
    .filter(
      ([setting]) => setting === at || setting.startsWith(`${at}.`) || at.startsWith(`${setting}.`),
    )
    .map(([, inputs]) => inputs);
}

/** Whether the playbook sets the setting at `path`, or a setting below it, through an expression. */
export function isSetByExpression(expressions: ExpressionInputs, path: string[]): boolean {
  return expressionsAt(expressions, path).length > 0;
}

/** `expressions` without those of the settings that `written` does not set. */
export function expressionsIn(
  written: StepSettings,
  expressions: ExpressionInputs,
): ExpressionInputs {
  return Object.fromEntries(
    Object.entries(expressions).filter(
      ([setting]) => writtenAt(written, setting.split(".")) !== undefined,
    ),
  );
}

/** `settings` without the values that `written` sets, which a run cannot change. */
export function withoutFixed(written: StepSettings, settings: StepSettings): StepSettings {
  const result: StepSettings = {};

  for (const [key, value] of Object.entries(settings)) {
    const fixed = written[key];

    if (fixed === undefined) {
      result[key] = value;
    } else if (isObject(fixed) && isObject(value)) {
      result[key] = withoutFixed(fixed, value);
    }
  }

  return result;
}

/**
 * The settings that a step receives: `settings` of a run merged into `written`, mapping by
 * mapping. A value that `written` sets stays as written.
 */
export function applySettings(written: StepSettings, settings: StepSettings): StepSettings {
  const merged: StepSettings = { ...settings, ...written };

  for (const [key, fixed] of Object.entries(written)) {
    const value = settings[key];

    if (isObject(fixed) && isObject(value)) {
      merged[key] = applySettings(fixed, value);
    }
  }

  return merged;
}

/** Stored values shown with another spelling, such as a solver's own name. */
const VALUE_LABELS = new Map([["highs", "HiGHS"]]);

/**
 * `value` as a field shows it: a string by its display name (`highs` as `HiGHS`) or as it is,
 * and any other value as JSON. Only for display: the stored value is what is sent.
 */
export function formatValue(value: unknown): string {
  if (typeof value === "string") return VALUE_LABELS.get(value) ?? value;
  return JSON.stringify(value);
}

/**
 * The note under the field of the setting at `path`, which the playbook sets: what sets it, and
 * how the user can change it.
 */
export function describeOverride(expressions: ExpressionInputs, path: string[]): string {
  const inputs = [...new Set(expressionsAt(expressions, path).flat())].sort();

  if (inputs.length === 0) {
    return "The playbook sets this value, so a run cannot change it.";
  }

  const [noun, verb] = inputs.length > 1 ? ["inputs", "set"] : ["input", "sets"];

  return `The ${noun} ${inputList.format(inputs)} ${verb} this value. Change the ${noun} to change it.`;
}
