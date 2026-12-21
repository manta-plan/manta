// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { isObject } from "../../utils/jsonObject";
import type { StepSettings } from "../../utils/playbookTypes";

const expressionPattern = /\$\{\{((?:'[^']*'|[^'])*?)\}\}/gs;
const quotedPattern = /'(?:[^']|'')*'/g;
const inputPattern = /(?<![\w.]\s*)inputs\s*\.\s*([A-Za-z_]\w*)/g;
const inputList = new Intl.ListFormat("en", { type: "conjunction" });

/** Whether `value` is a string that contains an expression, whole or not, as the backend reads it. */
function isExpression(value: unknown): value is string {
  return typeof value === "string" && value.includes("${{");
}

/** Every expression in `value`, in its items and in its entries, at any depth. */
function expressionsIn(value: unknown): string[] {
  if (isExpression(value)) {
    return [value];
  }

  if (Array.isArray(value)) {
    return value.flatMap(expressionsIn);
  }

  return isObject(value) ? Object.values(value).flatMap(expressionsIn) : [];
}

/** The inputs that one `${{ }}` body reads. Text in quotes is a string of the expression, not a name. */
function inputsOfBody(body: string): string[] {
  return [...body.replace(quotedPattern, "").matchAll(inputPattern)].map(([, name]) => name);
}

function inputsOf(expressions: string[]): string[] {
  const bodies = expressions.flatMap((text) => [...text.matchAll(expressionPattern)]);
  const names = bodies.flatMap(([, body]) => inputsOfBody(body));

  return [...new Set(names)].sort();
}

/** The inputs that the expressions in `value`, at any depth, read, sorted by name. */
export function inputsReadBy(value: unknown): string[] {
  return inputsOf(expressionsIn(value));
}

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

/** Whether `written` sets the setting at `path`, or a setting below it, through an expression. */
export function isSetByExpression(written: StepSettings, path: string[]): boolean {
  return expressionsIn(writtenAt(written, path)).length > 0;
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
 * The note under a field whose value `written` sets: what sets it, and how the user can change
 * it. A run that has `started` keeps its inputs, so its note only says which inputs set it.
 */
export function describeOverride(written: unknown, started = false): string {
  const inputs = inputsOf(expressionsIn(written));

  if (inputs.length === 0) {
    return "The playbook sets this value, so a run cannot change it.";
  }

  const [noun, verb] = inputs.length > 1 ? ["inputs", "set"] : ["input", "sets"];
  const names = inputList.format(inputs);

  return started
    ? `Set by the ${noun} ${names} of this run.`
    : `The ${noun} ${names} ${verb} this value. Change the ${noun} to change it.`;
}
