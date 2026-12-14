// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import type { StepSettings } from "../../utils/playbookTypes";
import { isSetByExpression } from "./overrides";

/**
 * Settings of which exactly one must be set, per block.
 *
 * Blocks enforce these in code (a pydantic validator), so neither the catalogue's JSON
 * schema nor the backend's config check knows them: a config that breaks one is
 * accepted and only fails minutes later when the block runs.
 */
export const exactlyOneOf: Record<string, string[][]> = {
  time_partition: [["segments", "n_hours"]],
};

function isSet(value: unknown): boolean {
  return value !== undefined && value !== null;
}

/**
 * The groups that can be checked now, and the settings to check them with.
 *
 * `written`, the `with` of the step, can set a setting through an expression. The value of that
 * setting is the one in `resolved`, which the backend evaluated: it can be null. Without
 * `resolved` the value is not known, so a group with such a setting is left out until the
 * backend has answered.
 */
export function checkableGroups(
  groups: string[][],
  written: StepSettings,
  settings: StepSettings,
  resolved: StepSettings | undefined,
): { groups: string[][]; settings: StepSettings } {
  const followsInput = (key: string) => isSetByExpression(written, [key]);

  if (resolved === undefined) {
    return { groups: groups.filter((group) => !group.some(followsInput)), settings };
  }

  const evaluated = groups
    .flat()
    .filter(followsInput)
    .map((key) => [key, resolved[key]]);

  return { groups, settings: { ...settings, ...Object.fromEntries(evaluated) } };
}

/** The settings that cannot be edited now because another of their group is set. */
export function blockedSettings(groups: string[][], value: StepSettings): Map<string, string> {
  const blocked = new Map<string, string>();

  for (const group of groups) {
    const setKey = group.find((key) => isSet(value[key]));

    if (setKey !== undefined) {
      group.filter((key) => key !== setKey).forEach((key) => blocked.set(key, setKey));
    }
  }

  return blocked;
}

/** One message per group that does not have exactly one setting set, on its first setting. */
export function exactlyOneErrors(
  groups: string[][],
  value: Record<string, unknown>,
): { path: string; message: string }[] {
  return groups
    .filter((group) => group.filter((key) => isSet(value[key])).length !== 1)
    .map((group) => ({
      path: group[0],
      message: `Set exactly one of ${group.join(" or ")}`,
    }));
}
