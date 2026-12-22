// SPDX-FileCopyrightText: Manta contributors
//
// SPDX-License-Identifier: Apache-2.0

import { isObject } from "../../utils/jsonObject";
import { isConstant, resolveSchema } from "../../utils/jsonSchema";
import type {
  Defs,
  JsonSchemaProperty,
  PlaybookDetail,
  RunSettings,
  StepSettings,
} from "../../utils/playbookTypes";
import { withoutFixed } from "./overrides";
import { getPlaybookSteps } from "./steps";

type Properties = Record<string, JsonSchemaProperty>;

function prune(value: StepSettings, properties: Properties, defs: Defs): StepSettings {
  const result: StepSettings = {};

  for (const [key, entry] of Object.entries(value)) {
    const property = properties[key];

    // Blocks declare `additionalProperties: false`: never send an undeclared key.
    if (property === undefined || isConstant(property)) {
      continue;
    }

    const { kind, schema } = resolveSchema(key, property, defs);

    result[key] =
      kind === "object" && isObject(entry) ? prune(entry, schema.properties ?? {}, defs) : entry;
  }

  return result;
}

/**
 * The settings to send: every step key kept, but only settings its block declares and a user
 * may set. A setting that the `with` of the step sets is left out.
 */
export function buildSettings(playbook: PlaybookDetail, settings: RunSettings): RunSettings {
  const steps = getPlaybookSteps(playbook);
  const result: RunSettings = {};

  for (const [stepId, value] of Object.entries(settings)) {
    const step = steps.find((item) => item.id === stepId);

    if (step === undefined || step.configSchema === null) {
      // A key that is no block step passes through as it is, so the backend reports it.
      result[stepId] = value;
      continue;
    }

    const schema = step.configSchema;

    const properties = schema.properties ?? {};
    const defs = schema.$defs ?? {};

    result[stepId] = withoutFixed(step.with, prune(value, properties, defs));
  }

  return result;
}
